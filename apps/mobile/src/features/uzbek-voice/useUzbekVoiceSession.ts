import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { MessageId } from "@t3tools/contracts/baseSchemas";
import { AudioModule, createAudioPlayer, RecordingPresets } from "expo-audio";
import { File } from "expo-file-system";
import * as Haptics from "expo-haptics";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useGT, useMessages } from "gt-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";

import {
  acquireAudioSession,
  activateAudioSession,
  disposeAudioPlayer,
  releaseAudioSession,
} from "../../lib/audioSession";
import { createVoiceRecorder } from "../../native/voiceRecorder";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadDetails } from "../../state/threads";
import {
  checkUzbekVoiceGateway,
  cleanupSpeechFile,
  prepareUzbekSpeechChunks,
  statusMessageForPhase,
  synthesizeUzbekSentence,
  transcribeUzbekAudioFile,
  UZBEK_VOICE_HINT,
  type SynthesizedSpeechClip,
  type UzbekVoicePhase,
  type UzbekVoiceSpeaker,
} from "./uzbekVoiceApi";

const KEEP_AWAKE_TAG = "uzbek-live-voice";
const METER_POLL_MS = 60;
const INITIAL_NOISE_FLOOR_DB = -44;
const MIN_NOISE_FLOOR_DB = -58;
const MAX_NOISE_FLOOR_DB = -22;
const SPEECH_START_MARGIN_DB = 9;
const SPEECH_STOP_MARGIN_DB = 5.5;
const SPEECH_PEAK_DROP_DB = 18;
const SPEECH_ONSET_MS = 160;
const SILENCE_END_MS = 1050;
const MIN_SPEECH_MS = 300;
const MAX_UTTERANCE_MS = 45_000;
const POST_SPEAK_COOLDOWN_MS = 240;

// Hardware AEC (.voiceChat) barge-in thresholds while TTS is playing.
const BARGE_ARM_DELAY_MS = 380;
const BARGE_MIN_DB = -26;
const BARGE_MARGIN_DB = 11;
const BARGE_ONSET_MS = 240;

const { ios: IOS_REC_OPTS, android: ANDROID_REC_OPTS } = RecordingPresets.HIGH_QUALITY;
const RECORDING_OPTIONS = {
  extension: RecordingPresets.HIGH_QUALITY.extension,
  sampleRate: RecordingPresets.HIGH_QUALITY.sampleRate,
  numberOfChannels: RecordingPresets.HIGH_QUALITY.numberOfChannels,
  bitRate: RecordingPresets.HIGH_QUALITY.bitRate,
  isMeteringEnabled: true,
  ...(Platform.OS === "ios" ? IOS_REC_OPTS : ANDROID_REC_OPTS),
};

function dbfsToLevel(db: number | undefined): number {
  if (typeof db !== "number" || !Number.isFinite(db)) return 0;
  const normalized = (db + 58) / 48;
  return Math.max(0, Math.min(1, Math.pow(Math.max(0, normalized), 0.78)));
}

function deleteUriQuietly(uri: string | null | undefined): void {
  if (!uri) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {}
}

function collectCompletedAssistantIds(detailRef: ScopedThreadRef | null): Set<string> {
  const ids = new Set<string>();
  if (!detailRef) return ids;
  const rows = appAtomRegistry.get(environmentThreadDetails.quietVisibleTurnItemsAtom(detailRef));
  for (const row of rows) {
    if (row.item.type === "assistant_message" && row.item.status === "completed") {
      ids.add(String(row.item.id));
    }
  }
  return ids;
}

function findLatestUnspokenAssistantReply(
  detailRef: ScopedThreadRef | null,
  spokenIds: ReadonlySet<string>,
): { id: string; text: string } | null {
  if (!detailRef) return null;
  const rows = appAtomRegistry.get(environmentThreadDetails.quietVisibleTurnItemsAtom(detailRef));
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (!row) continue;
    const item = row.item;
    if (item.type !== "assistant_message" || item.status !== "completed") continue;
    const id = String(item.id);
    if (spokenIds.has(id)) return null;
    const text =
      appAtomRegistry.get(environmentThreadDetails.assistantMessageTextAtom(detailRef, item.id)) ??
      "";
    const trimmed = text.trim();
    if (trimmed.length > 0) {
      return { id, text: trimmed };
    }
    const fullRows = appAtomRegistry.get(environmentThreadDetails.visibleTurnItemsAtom(detailRef));
    const match = fullRows.find(
      (entry) => entry.item.type === "assistant_message" && String(entry.item.id) === id,
    );
    if (match && match.item.type === "assistant_message" && match.item.text.trim().length > 0) {
      return { id, text: match.item.text.trim() };
    }
    return null;
  }
  return null;
}

export interface UzbekVoiceController {
  readonly active: boolean;
  readonly minimized: boolean;
  readonly phase: UzbekVoicePhase;
  readonly statusText: string;
  readonly speaker: UzbekVoiceSpeaker;
  readonly micOff: boolean;
  readonly paused: boolean;
  readonly problem: string | null;
  readonly levelRef: { readonly current: number };
  readonly open: () => void;
  readonly close: () => void;
  readonly setMinimized: (minimized: boolean) => void;
  readonly toggleMic: () => void;
  readonly togglePause: () => void;
  readonly toggleSpeaker: () => void;
  readonly interruptSpeaking: () => void;
  readonly finishListeningNow: () => void;
}

export function useUzbekVoiceSession(input: {
  readonly detailRef: ScopedThreadRef | null;
  readonly activeThreadBusy: boolean;
  readonly pendingRequestId: string | null;
  readonly onSendCommand: (text: string) => Promise<MessageId | null>;
}): UzbekVoiceController {
  const gt = useGT();
  const m = useMessages();
  const { detailRef, activeThreadBusy, pendingRequestId, onSendCommand } = input;

  const [active, setActive] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [phase, setPhase] = useState<UzbekVoicePhase>("idle");
  const [speaker, setSpeaker] = useState<UzbekVoiceSpeaker>("m1");
  const [micOff, setMicOff] = useState(false);
  const [paused, setPaused] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const levelRef = useRef(0);
  const activeRef = useRef(false);
  const phaseRef = useRef<UzbekVoicePhase>("idle");
  const speakerRef = useRef<UzbekVoiceSpeaker>("m1");
  const micOffRef = useRef(false);
  const pausedRef = useRef(false);
  const busyRef = useRef(activeThreadBusy);
  const detailRefLatest = useRef(detailRef);
  const onSendCommandRef = useRef(onSendCommand);

  // oxlint-disable-next-line react/refs -- Async audio callbacks read live thread busy state without restarting active sessions.
  busyRef.current = activeThreadBusy;
  // oxlint-disable-next-line react/refs -- Async audio callbacks read latest thread detail ref without restarting active sessions.
  detailRefLatest.current = detailRef;
  // oxlint-disable-next-line react/refs -- Async audio callbacks invoke latest send handler without restarting active sessions.
  onSendCommandRef.current = onSendCommand;

  const sessionGenRef = useRef(0);
  const speakGenRef = useRef(0);
  const recorderRef = useRef<ReturnType<typeof createVoiceRecorder> | null>(null);
  const meterTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioTokenRef = useRef<ReturnType<typeof acquireAudioSession> | null>(null);
  const activePlayerRef = useRef<ReturnType<typeof createAudioPlayer> | null>(null);
  const playAbortRef = useRef<AbortController | null>(null);
  const sttAbortRef = useRef<AbortController | null>(null);
  const cooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const spokenIdsRef = useRef<Set<string>>(new Set());
  const announcedPendingIdRef = useRef<string | null>(null);
  const hearingStartedAtRef = useRef(0);
  const awaitingReplyRef = useRef(false);

  const updatePhase = useCallback((next: UzbekVoicePhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const releaseCurrentAudioSession = useCallback(async () => {
    const token = audioTokenRef.current;
    audioTokenRef.current = null;
    if (token) {
      await releaseAudioSession(token).catch(() => {});
    }
  }, []);

  const stopRecorder = useCallback(
    async (keepFile: boolean, releaseSession = true): Promise<string | null> => {
      if (meterTimerRef.current !== null) {
        clearInterval(meterTimerRef.current);
        meterTimerRef.current = null;
      }
      if (phaseRef.current !== "speaking") {
        levelRef.current = 0;
      }
      const recorder = recorderRef.current;
      recorderRef.current = null;
      let uri: string | null = null;
      if (recorder) {
        try {
          const status = recorder.getStatus();
          uri = status.url ?? recorder.uri ?? null;
          if (status.isRecording) {
            await recorder.stop();
          }
          uri = recorder.uri ?? uri;
        } catch {}
        try {
          recorder.release?.();
        } catch {}
      }
      if (releaseSession) {
        await releaseCurrentAudioSession();
      }
      if (!keepFile) {
        deleteUriQuietly(uri);
        return null;
      }
      return uri;
    },
    [releaseCurrentAudioSession],
  );

  const stopPlaybackOnly = useCallback(() => {
    speakGenRef.current += 1;
    if (cooldownTimerRef.current !== null) {
      clearTimeout(cooldownTimerRef.current);
      cooldownTimerRef.current = null;
    }
    if (playAbortRef.current) {
      playAbortRef.current.abort();
      playAbortRef.current = null;
    }
    const player = activePlayerRef.current;
    activePlayerRef.current = null;
    if (player) {
      disposeAudioPlayer(player);
    }
    levelRef.current = 0;
  }, []);

  const stopPlayback = useCallback(async () => {
    stopPlaybackOnly();
    await releaseCurrentAudioSession();
  }, [releaseCurrentAudioSession, stopPlaybackOnly]);

  const startListeningRef = useRef<() => Promise<void>>(async () => {});
  const handleUtteranceUriRef = useRef<(uri: string) => Promise<void>>(async () => {});

  const attachRecorderLoop = useCallback(
    (
      recorder: ReturnType<typeof createVoiceRecorder>,
      myGen: number,
      mode: "listening" | "barge-in",
    ) => {
      let loudSince = 0;
      let silenceSince = 0;
      let isHearing = false;
      let inBargeIn = mode === "barge-in";
      let noiseFloorDb = INITIAL_NOISE_FLOOR_DB;
      let noiseCalibrated = false;
      let bargeFloorDb = -40;
      let bargeCalibrated = false;
      let speechPeakDb = -20;
      const startedAt = Date.now();
      const bargeArmedAt = startedAt + BARGE_ARM_DELAY_MS;
      hearingStartedAtRef.current = 0;

      meterTimerRef.current = setInterval(() => {
        if (
          !activeRef.current ||
          sessionGenRef.current !== myGen ||
          recorderRef.current !== recorder
        ) {
          return;
        }
        let status: ReturnType<typeof recorder.getStatus>;
        try {
          status = recorder.getStatus();
        } catch {
          return;
        }
        if (!status.isRecording) return;

        const db =
          typeof status.metering === "number" && Number.isFinite(status.metering)
            ? status.metering
            : -60;
        const now = Date.now();

        // While TTS is speaking, monitor hardware-AEC mic for sustained user speech to barge in.
        if (inBargeIn) {
          if (phaseRef.current !== "speaking") {
            return;
          }
          if (!bargeCalibrated) {
            bargeFloorDb = Math.max(MIN_NOISE_FLOOR_DB, Math.min(-26, db));
            bargeCalibrated = true;
            return;
          }
          // Track residual speaker echo floor gently before speech onset.
          if (loudSince === 0) {
            const alpha = db < bargeFloorDb ? 0.2 : 0.08;
            bargeFloorDb = Math.max(
              MIN_NOISE_FLOOR_DB,
              Math.min(-26, bargeFloorDb * (1 - alpha) + db * alpha),
            );
          }
          if (now < bargeArmedAt) return;

          const bargeThresholdDb = Math.max(BARGE_MIN_DB, bargeFloorDb + BARGE_MARGIN_DB);
          if (db >= bargeThresholdDb) {
            if (loudSince === 0) loudSince = now;
            if (now - loudSince >= BARGE_ONSET_MS) {
              // Seamless barge-in: stop TTS and continue recording this same utterance!
              inBargeIn = false;
              isHearing = true;
              noiseFloorDb = bargeFloorDb;
              noiseCalibrated = true;
              speechPeakDb = db;
              hearingStartedAtRef.current = loudSince;
              silenceSince = 0;
              awaitingReplyRef.current = false;
              stopPlaybackOnly();
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
              updatePhase("hearing");
            }
          } else {
            loudSince = 0;
          }
          return;
        }

        // Calibrate room noise floor immediately on first samples, then track gently.
        if (!noiseCalibrated) {
          noiseFloorDb = Math.max(MIN_NOISE_FLOOR_DB, Math.min(MAX_NOISE_FLOOR_DB, db));
          noiseCalibrated = true;
        } else if (!isHearing) {
          const alpha = db < noiseFloorDb ? 0.22 : db < noiseFloorDb + 5 ? 0.08 : 0.015;
          noiseFloorDb = Math.max(
            MIN_NOISE_FLOOR_DB,
            Math.min(MAX_NOISE_FLOOR_DB, noiseFloorDb * (1 - alpha) + db * alpha),
          );
        }

        const startThresholdDb = Math.max(
          -36,
          Math.min(-14, noiseFloorDb + SPEECH_START_MARGIN_DB),
        );

        const relativeDb = Math.max(0, db - noiseFloorDb);
        const instant = Math.max(
          dbfsToLevel(db) * 0.35,
          Math.min(1, Math.pow(relativeDb / 28, 0.78)),
        );
        levelRef.current =
          instant > levelRef.current
            ? levelRef.current * 0.35 + instant * 0.65
            : levelRef.current * 0.72 + instant * 0.28;

        if (!isHearing) {
          if (db >= startThresholdDb) {
            if (loudSince === 0) loudSince = now;
            if (now - loudSince >= SPEECH_ONSET_MS) {
              isHearing = true;
              speechPeakDb = db;
              hearingStartedAtRef.current = loudSince;
              silenceSince = 0;
              updatePhase("hearing");
            }
          } else {
            loudSince = 0;
            if (now - startedAt > 20_000) {
              void startListeningRef.current();
            }
          }
        } else {
          if (db > speechPeakDb) {
            speechPeakDb = db;
          }
          const stopThresholdDb = Math.min(
            startThresholdDb - 1.5,
            Math.max(noiseFloorDb + SPEECH_STOP_MARGIN_DB, speechPeakDb - SPEECH_PEAK_DROP_DB),
          );
          if (db <= stopThresholdDb) {
            if (silenceSince === 0) silenceSince = now;
            const speechDuration = silenceSince - hearingStartedAtRef.current;
            if (now - silenceSince >= SILENCE_END_MS) {
              if (speechDuration >= MIN_SPEECH_MS) {
                void stopRecorder(true).then((uri) => {
                  if (uri) void handleUtteranceUriRef.current(uri);
                  else void startListeningRef.current();
                });
              } else {
                void startListeningRef.current();
              }
            }
          } else {
            silenceSince = 0;
            if (now - hearingStartedAtRef.current >= MAX_UTTERANCE_MS) {
              void stopRecorder(true).then((uri) => {
                if (uri) void handleUtteranceUriRef.current(uri);
                else void startListeningRef.current();
              });
            }
          }
        }
      }, METER_POLL_MS);
    },
    [stopPlaybackOnly, stopRecorder, updatePhase],
  );

  const startListening = useCallback(async () => {
    if (!activeRef.current || pausedRef.current || micOffRef.current) return;
    if (phaseRef.current === "speaking" || phaseRef.current === "transcribing") return;
    if (AppState.currentState !== "active") return;

    const myGen = sessionGenRef.current;
    await stopRecorder(false);
    if (
      !activeRef.current ||
      sessionGenRef.current !== myGen ||
      pausedRef.current ||
      micOffRef.current
    ) {
      return;
    }

    const token = acquireAudioSession("recording");
    audioTokenRef.current = token;
    const activated = await activateAudioSession(token, {
      allowBluetoothRecording: true,
      backgroundPlayback: false,
      voiceChatMode: true,
    });
    if (!activated || !activeRef.current || sessionGenRef.current !== myGen) {
      await releaseCurrentAudioSession();
      return;
    }

    try {
      const recorder = createVoiceRecorder(RECORDING_OPTIONS);
      await recorder.prepareToRecordAsync();
      if (
        !activeRef.current ||
        sessionGenRef.current !== myGen ||
        pausedRef.current ||
        micOffRef.current
      ) {
        recorder.release?.();
        await releaseCurrentAudioSession();
        return;
      }
      recorder.record();
      recorderRef.current = recorder;
      updatePhase(awaitingReplyRef.current && busyRef.current ? "thinking" : "listening");
      setProblem(null);
      attachRecorderLoop(recorder, myGen, "listening");
    } catch (err) {
      await stopRecorder(false);
      if (activeRef.current && sessionGenRef.current === myGen) {
        setProblem(err instanceof Error ? err.message : gt`Mikrofonni ishga tushirib bo‘lmadi.`);
      }
    }
  }, [attachRecorderLoop, gt, releaseCurrentAudioSession, stopRecorder, updatePhase]);

  const handleUtteranceUri = useCallback(
    async (uri: string) => {
      const myGen = sessionGenRef.current;
      updatePhase("transcribing");
      levelRef.current = 0;

      const controller = new AbortController();
      sttAbortRef.current = controller;

      try {
        const text = await transcribeUzbekAudioFile(uri, controller.signal);
        deleteUriQuietly(uri);
        if (!activeRef.current || sessionGenRef.current !== myGen) return;

        if (!text || text.length < 2) {
          updatePhase(awaitingReplyRef.current && busyRef.current ? "thinking" : "listening");
          void startListeningRef.current();
          return;
        }

        spokenIdsRef.current = collectCompletedAssistantIds(detailRefLatest.current);
        awaitingReplyRef.current = true;
        updatePhase("thinking");
        setProblem(null);

        const prompt = `${text}\n\n${UZBEK_VOICE_HINT}`;
        const sentId = await onSendCommandRef.current(prompt);
        if (!activeRef.current || sessionGenRef.current !== myGen) return;

        if (!sentId) {
          awaitingReplyRef.current = false;
          setProblem(gt`Xabarni chatga yuborib bo‘lmadi.`);
          void startListeningRef.current();
        }
      } catch {
        deleteUriQuietly(uri);
        if (!activeRef.current || sessionGenRef.current !== myGen) return;
        if (controller.signal.aborted) return;
        setProblem(gt`Mac mini ovoz serveriga ulanib bo‘lmadi. Tailscale yoqilganini tekshiring.`);
        updatePhase("listening");
        cooldownTimerRef.current = setTimeout(() => {
          void startListeningRef.current();
        }, 1200);
      } finally {
        if (sttAbortRef.current === controller) {
          sttAbortRef.current = null;
        }
      }
    },
    [gt, updatePhase],
  );

  // oxlint-disable-next-line react/refs -- Breaks circular async callback dependency between listening and transcription.
  startListeningRef.current = startListening;
  // oxlint-disable-next-line react/refs -- Breaks circular async callback dependency between recording stop and STT upload.
  handleUtteranceUriRef.current = handleUtteranceUri;

  const playClip = useCallback((clip: SynthesizedSpeechClip, mySpeakGen: number): Promise<void> => {
    return new Promise((resolve) => {
      if (!activeRef.current || speakGenRef.current !== mySpeakGen) {
        cleanupSpeechFile(clip.file);
        resolve();
        return;
      }
      const player = createAudioPlayer(clip.uri, { updateInterval: 40 });
      activePlayerRef.current = player;
      let finished = false;

      const finish = () => {
        if (finished) return;
        finished = true;
        if (phaseRef.current === "speaking") {
          levelRef.current = 0;
        }
        if (activePlayerRef.current === player) {
          activePlayerRef.current = null;
        }
        disposeAudioPlayer(player);
        cleanupSpeechFile(clip.file);
        resolve();
      };

      const envTimer = setInterval(() => {
        if (finished || speakGenRef.current !== mySpeakGen) {
          clearInterval(envTimer);
          return;
        }
        if (player.playing && clip.envelope.length > 0) {
          const idx = Math.floor((player.currentTime * 1000) / 40);
          levelRef.current = clip.envelope[idx] ?? 0;
        }
      }, 40);

      player.addListener("playbackStatusUpdate", (status) => {
        if (status.didJustFinish || status.error) {
          clearInterval(envTimer);
          finish();
        }
      });

      try {
        player.play();
      } catch {
        clearInterval(envTimer);
        finish();
      }
    });
  }, []);

  const speakMarkdown = useCallback(
    async (markdown: string) => {
      if (!activeRef.current) return;
      await stopRecorder(false);
      await stopPlayback();

      const myGen = sessionGenRef.current;
      const mySpeakGen = speakGenRef.current;
      const abortController = new AbortController();
      playAbortRef.current = abortController;

      updatePhase("speaking");
      setProblem(null);

      try {
        const chunks = await prepareUzbekSpeechChunks(markdown, abortController.signal);
        if (
          !activeRef.current ||
          sessionGenRef.current !== myGen ||
          speakGenRef.current !== mySpeakGen
        ) {
          return;
        }
        if (chunks.length === 0) {
          updatePhase("listening");
          void startListeningRef.current();
          return;
        }

        const enableBargeIn =
          Platform.OS === "ios" &&
          !micOffRef.current &&
          !pausedRef.current &&
          AppState.currentState === "active";

        const token = acquireAudioSession(enableBargeIn ? "recording" : "playback");
        audioTokenRef.current = token;
        const activated = await activateAudioSession(token, {
          allowBluetoothRecording: true,
          backgroundPlayback: true,
          voiceChatMode: enableBargeIn,
        });
        if (!activated || !activeRef.current || speakGenRef.current !== mySpeakGen) {
          await releaseCurrentAudioSession();
          return;
        }

        // Start full-duplex hardware-AEC barge-in monitor so user speech interrupts immediately.
        if (enableBargeIn) {
          try {
            const monitorRecorder = createVoiceRecorder(RECORDING_OPTIONS);
            await monitorRecorder.prepareToRecordAsync();
            if (activeRef.current && speakGenRef.current === mySpeakGen) {
              monitorRecorder.record();
              recorderRef.current = monitorRecorder;
              attachRecorderLoop(monitorRecorder, myGen, "barge-in");
            } else {
              monitorRecorder.release?.();
            }
          } catch {
            // If barge-in recorder fails to start, continue normal playback cleanly.
          }
        }

        let nextPromise: Promise<SynthesizedSpeechClip> | null = synthesizeUzbekSentence(
          chunks[0]!,
          speakerRef.current,
          abortController.signal,
        );

        for (let i = 0; i < chunks.length; i++) {
          if (!activeRef.current || speakGenRef.current !== mySpeakGen) break;
          const clip = await nextPromise;
          if (!clip) break;

          if (i + 1 < chunks.length && activeRef.current && speakGenRef.current === mySpeakGen) {
            nextPromise = synthesizeUzbekSentence(
              chunks[i + 1]!,
              speakerRef.current,
              abortController.signal,
            );
          } else {
            nextPromise = null;
          }

          if (!activeRef.current || speakGenRef.current !== mySpeakGen) {
            cleanupSpeechFile(clip.file);
            break;
          }

          await playClip(clip, mySpeakGen);
        }

        if (nextPromise) {
          void nextPromise.then((clip) => cleanupSpeechFile(clip.file)).catch(() => {});
        }
      } catch (err) {
        if (
          !abortController.signal.aborted &&
          activeRef.current &&
          sessionGenRef.current === myGen
        ) {
          setProblem(err instanceof Error ? err.message : gt`Ovozli javobni o‘qib bo‘lmadi.`);
        }
      } finally {
        if (playAbortRef.current === abortController) {
          playAbortRef.current = null;
        }
        // Only tear down the barge-in recorder if we finished normally (not barged in!).
        if (
          activeRef.current &&
          sessionGenRef.current === myGen &&
          speakGenRef.current === mySpeakGen
        ) {
          await stopRecorder(false, true);
          awaitingReplyRef.current = false;
          updatePhase(pausedRef.current || micOffRef.current ? "idle" : "listening");
          if (!pausedRef.current && !micOffRef.current) {
            cooldownTimerRef.current = setTimeout(() => {
              void startListeningRef.current();
            }, POST_SPEAK_COOLDOWN_MS);
          }
        }
      }
    },
    [
      attachRecorderLoop,
      gt,
      playClip,
      releaseCurrentAudioSession,
      stopPlayback,
      stopRecorder,
      updatePhase,
    ],
  );

  // Watch for newly completed assistant replies while voice chat is active.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to thread projection store to speak completed replies automatically
  useEffect(() => {
    if (!active || !detailRef) return;

    const checkForNewReply = () => {
      if (!activeRef.current || pausedRef.current) return;
      const reply = findLatestUnspokenAssistantReply(detailRef, spokenIdsRef.current);
      if (reply) {
        spokenIdsRef.current.add(reply.id);
        void speakMarkdown(reply.text);
      }
    };

    const unsubscribe = appAtomRegistry.subscribe(
      environmentThreadDetails.quietVisibleTurnItemsAtom(detailRef),
      checkForNewReply,
    );
    return () => unsubscribe();
  }, [active, detailRef, speakMarkdown]);

  // Announce when the agent pauses for user approval or a question.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- triggers spoken alert when an interactive approval/question arrives
  useEffect(() => {
    if (!active || !pendingRequestId) return;
    if (announcedPendingIdRef.current === pendingRequestId) return;
    announcedPendingIdRef.current = pendingRequestId;
    void speakMarkdown("Agent sizdan javob kutyapti. Ekranga qarang.");
  }, [active, pendingRequestId, speakMarkdown]);

  // Keep thinking indicator in sync with thread busy state.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs thinking phase when agent finishes without speaking or starts working
  useEffect(() => {
    if (!active) return;
    if (activeThreadBusy && phaseRef.current === "listening") {
      updatePhase("thinking");
    } else if (!activeThreadBusy && phaseRef.current === "thinking") {
      const reply = findLatestUnspokenAssistantReply(detailRefLatest.current, spokenIdsRef.current);
      if (reply) {
        spokenIdsRef.current.add(reply.id);
        void speakMarkdown(reply.text);
      } else {
        awaitingReplyRef.current = false;
        updatePhase("listening");
        if (!pausedRef.current && !micOffRef.current && !recorderRef.current) {
          void startListeningRef.current();
        }
      }
    }
  }, [active, activeThreadBusy, speakMarkdown, updatePhase]);

  // Pause microphone cleanly if app goes to background.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases recording session when iOS backgrounds the app
  useEffect(() => {
    if (!active) return;
    const sub = AppState.addEventListener("change", (state) => {
      if (!activeRef.current) return;
      if (state !== "active") {
        if (phaseRef.current === "listening" || phaseRef.current === "hearing") {
          void stopRecorder(false);
        }
      } else if (!pausedRef.current && !micOffRef.current && phaseRef.current !== "speaking") {
        void startListeningRef.current();
      }
    });
    return () => sub.remove();
  }, [active, stopRecorder]);

  const close = useCallback(() => {
    sessionGenRef.current += 1;
    activeRef.current = false;
    pausedRef.current = false;
    micOffRef.current = false;
    awaitingReplyRef.current = false;
    if (sttAbortRef.current) {
      sttAbortRef.current.abort();
      sttAbortRef.current = null;
    }
    void stopRecorder(false, false);
    void stopPlayback();
    void deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    setActive(false);
    setMinimized(false);
    setMicOff(false);
    setPaused(false);
    setProblem(null);
    updatePhase("idle");
  }, [stopPlayback, stopRecorder, updatePhase]);

  // Clean up everything on unmount.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ensures audio and keep-awake are released if thread screen unmounts
  useEffect(() => {
    return () => {
      if (activeRef.current) close();
    };
  }, [close]);

  const open = useCallback(() => {
    if (activeRef.current) {
      setMinimized(false);
      return;
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    sessionGenRef.current += 1;
    const myGen = sessionGenRef.current;

    spokenIdsRef.current = collectCompletedAssistantIds(detailRefLatest.current);
    announcedPendingIdRef.current = null;
    awaitingReplyRef.current = false;
    activeRef.current = true;
    pausedRef.current = false;
    micOffRef.current = false;

    setActive(true);
    setMinimized(false);
    setMicOff(false);
    setPaused(false);
    setProblem(null);
    updatePhase("listening");

    void activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});

    void (async () => {
      const perm = await AudioModule.requestRecordingPermissionsAsync();
      if (!activeRef.current || sessionGenRef.current !== myGen) return;
      if (!perm.granted) {
        setProblem(gt`Mikrofon ruxsati berilmagan. iPhone Settings’dan T3 Code uchun yoqing.`);
        micOffRef.current = true;
        setMicOff(true);
        return;
      }
      try {
        const health = await checkUzbekVoiceGateway();
        if (!activeRef.current || sessionGenRef.current !== myGen) return;
        if (!health.ok) {
          setProblem(gt`Mac mini ovoz xizmati to‘liq ishlamayapti.`);
        }
      } catch {
        if (!activeRef.current || sessionGenRef.current !== myGen) return;
        setProblem(gt`Mac mini ovoz serveri topilmadi. Tailscale yoqilganini tekshiring.`);
      }
      await startListeningRef.current();
    })();
  }, [gt, updatePhase]);

  const toggleMic = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
    const next = !micOffRef.current;
    micOffRef.current = next;
    setMicOff(next);
    if (next) {
      void stopRecorder(false, phaseRef.current !== "speaking");
      if (phaseRef.current === "hearing" || phaseRef.current === "listening") {
        updatePhase("idle");
      }
    } else if (!pausedRef.current && phaseRef.current !== "speaking") {
      void startListeningRef.current();
    }
  }, [stopRecorder, updatePhase]);

  const togglePause = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
    const next = !pausedRef.current;
    pausedRef.current = next;
    setPaused(next);
    if (next) {
      void stopRecorder(false, false);
      void stopPlayback();
      updatePhase("idle");
    } else if (!micOffRef.current) {
      void startListeningRef.current();
    }
  }, [stopPlayback, stopRecorder, updatePhase]);

  const toggleSpeaker = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
    const next: UzbekVoiceSpeaker = speakerRef.current === "m1" ? "f1" : "m1";
    speakerRef.current = next;
    setSpeaker(next);
  }, []);

  const interruptSpeaking = useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    void stopRecorder(false, false);
    void stopPlayback().then(() => {
      if (!activeRef.current) return;
      awaitingReplyRef.current = false;
      updatePhase(pausedRef.current || micOffRef.current ? "idle" : "listening");
      if (!pausedRef.current && !micOffRef.current) {
        void startListeningRef.current();
      }
    });
  }, [stopPlayback, stopRecorder, updatePhase]);

  const finishListeningNow = useCallback(() => {
    if (!activeRef.current) return;
    if (phaseRef.current === "speaking") {
      interruptSpeaking();
      return;
    }
    if (phaseRef.current === "hearing" && recorderRef.current) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      void stopRecorder(true).then((uri) => {
        if (uri) void handleUtteranceUriRef.current(uri);
        else void startListeningRef.current();
      });
    }
  }, [interruptSpeaking, stopRecorder]);

  return {
    active,
    minimized,
    phase,
    statusText: m(statusMessageForPhase(phase, micOff, paused)),
    speaker,
    micOff,
    paused,
    problem,
    levelRef,
    open,
    close,
    setMinimized,
    toggleMic,
    togglePause,
    toggleSpeaker,
    interruptSpeaking,
    finishListeningNow,
  };
}
