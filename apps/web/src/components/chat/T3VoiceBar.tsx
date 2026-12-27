import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT } from "gt-react";
import {
  AudioLinesIcon,
  HeadphonesIcon,
  Maximize2Icon,
  MicIcon,
  MicOffIcon,
  PauseIcon,
  PlayIcon,
  SquareIcon,
  VolumeXIcon,
} from "lucide-react";
import { memo, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { cn } from "~/lib/utils";
import { useThreadProjection } from "~/state/entities";
import {
  extractStreamableChunk,
  t3VoiceBridge,
  type T3VoicePhase,
  type T3VoiceSpeaker,
} from "~/voice/t3VoiceBridge";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ComposerBanner } from "./ComposerBanner";
import { stripVoicePromptHint, T3VoiceOverlay, type T3VoiceCaptionTurn } from "./T3VoiceOverlay";
import { VoiceWaveform } from "./VoiceInputPill";

function usePhaseLabel(
  state: T3VoicePhase,
  active: boolean,
  paused: boolean,
  micOff: boolean,
  ready: boolean,
): string {
  const gt = useGT();
  if (active && paused) return gt`To‘xtatib turilibdi`;
  switch (state) {
    case "listening":
      return micOff ? gt`Mikrofon o‘chiq` : gt`Tinglayapman, gapiring`;
    case "hearing":
      return gt`Eshityapman…`;
    case "transcribing":
      return gt`Matnga aylantiryapman…`;
    case "thinking":
      return gt`Agent ishlayapti…`;
    case "speaking":
      return gt`Javob beryapti`;
    default:
      return ready ? gt`Tayyor` : gt`Yuklanmoqda…`;
  }
}

/** Footer icon button beside dictation: starts or ends live hands-free voice chat. */
export const T3VoiceToggleButton = memo(function T3VoiceToggleButton(props: {
  readonly disabled?: boolean;
}) {
  const voice = useSyncExternalStore(t3VoiceBridge.subscribe, t3VoiceBridge.getSnapshot);
  const gt = useGT();
  const label = !voice.connected
    ? gt`Ovozli suhbat (T3 Voice fon ilovasi o‘chiq)`
    : voice.active
      ? gt`Ovozli suhbatni tugatish (⌥S)`
      : gt`Ovozli suhbatni boshlash (⌥S)`;

  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="icon-sm"
          variant={voice.active ? (voice.micOff ? "ghost-destructive" : "secondary") : "ghost"}
          aria-label={label}
          aria-pressed={voice.active}
          disabled={props.disabled || !voice.connected || !voice.ready}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => t3VoiceBridge.command("toggle")}
          className="relative shrink-0"
        />
      }
      label={
        <>
          <div>{label}</div>
          {voice.connected ? (
            <div className="text-muted-foreground">
              {voice.airpods ? (
                <T>AirPods oyoqchasi yoki ⌥M: mikrofon · ⌥P: pauza</T>
              ) : (
                <T>⌥M: mikrofon · ⌥P: pauza</T>
              )}
            </div>
          ) : (
            <div className="text-muted-foreground">
              <T>~/Applications/T3 Voice.app ni oching</T>
            </div>
          )}
        </>
      }
    >
      <AudioLinesIcon className="size-4" />
      {voice.active ? (
        <span
          aria-hidden
          className={cn(
            "absolute top-1 right-1 size-1.5 rounded-full",
            voice.micOff ? "bg-destructive" : voice.paused ? "bg-warning" : "bg-success",
          )}
        />
      ) : null}
    </SharedTooltipTrigger>
  );
});

/** Attached above the composer while live voice chat or Read Aloud is active. */
export const T3VoiceBar = memo(function T3VoiceBar(props: {
  readonly enabled: boolean;
  readonly routeThreadRef: ScopedThreadRef | null;
  readonly activeThreadId: string | null;
  readonly activeThreadTitle: string | null;
  readonly isRunning: boolean;
  readonly hasPendingRequests: boolean;
  readonly onSendVoiceMessage?: ((text: string) => Promise<void>) | undefined;
}) {
  const voice = useSyncExternalStore(t3VoiceBridge.subscribe, t3VoiceBridge.getSnapshot);
  const gt = useGT();
  const [level, setLevel] = useState(0);

  // Only subscribe to live streaming message deltas while voice chat is active.
  const liveThread = useThreadProjection(
    props.enabled && voice.active ? props.routeThreadRef : null,
  );

  const baselineIdsRef = useRef<Set<string>>(new Set());
  const spokenOffsetRef = useRef<Map<string, number>>(new Map());
  const cancelledIdsRef = useRef<Set<string>>(new Set());
  const baselineCapturedForRef = useRef<string | null>(null);
  const notifiedWaitingRef = useRef(false);

  // Keep native daemon informed of the exact active thread open in T3 Code.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs active thread identity to local voice daemon
  useEffect(() => {
    if (!props.enabled || !voice.connected) return;
    t3VoiceBridge.setTarget(props.activeThreadId, props.activeThreadTitle);
  }, [props.enabled, voice.connected, props.activeThreadId, props.activeThreadTitle]);

  // Sync running/thinking state to daemon so status and idle timeout stay accurate.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs thread run state to local voice daemon
  useEffect(() => {
    if (!props.enabled || !voice.connected) return;
    t3VoiceBridge.setThinking(voice.active && props.isRunning);
  }, [props.enabled, voice.connected, voice.active, props.isRunning]);

  // Notify user aloud once when an approval or question card appears during voice chat.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- announces pending approval/question once over TTS
  useEffect(() => {
    if (!props.enabled || !voice.active) {
      notifiedWaitingRef.current = false;
      return;
    }
    if (props.hasPendingRequests && !notifiedWaitingRef.current) {
      notifiedWaitingRef.current = true;
      t3VoiceBridge.notifyWaiting();
    } else if (!props.hasPendingRequests) {
      notifiedWaitingRef.current = false;
    }
  }, [props.enabled, voice.active, props.hasPendingRequests]);

  // Subscribe to microphone amplitude only while active.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors live mic amplitude from native daemon
  useEffect(() => {
    if (!props.enabled || !voice.active) return;
    return t3VoiceBridge.subscribeLevel(setLevel);
  }, [props.enabled, voice.active]);

  // Send recognized speech directly through T3 Code's native RPC.
  const handleTranscript = useEffectEvent(
    (event: {
      readonly threadId: string | null;
      readonly text: string;
      readonly hint: string;
      readonly needsHint: boolean;
    }) => {
      if (!props.enabled || !props.onSendVoiceMessage) return;
      if (event.threadId && props.activeThreadId && event.threadId !== props.activeThreadId) return;
      const payload = event.needsHint && event.hint ? `${event.text}${event.hint}` : event.text;
      void props.onSendVoiceMessage(payload);
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to speech transcript events from local daemon
  useEffect(() => {
    if (!props.enabled || !props.onSendVoiceMessage) return;
    return t3VoiceBridge.subscribeTranscript(handleTranscript);
  }, [props.enabled, props.onSendVoiceMessage]);

  // Barge-in: stop streaming further chunks of the currently speaking assistant message.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- marks interrupted assistant replies on barge-in
  useEffect(() => {
    if (!props.enabled || !voice.active) return;
    return t3VoiceBridge.subscribeBargeIn(() => {
      const messages = liveThread?.projection.messages;
      if (!messages) return;
      for (const message of messages) {
        if (message.role === "assistant") {
          cancelledIdsRef.current.add(message.id);
        }
      }
    });
  }, [props.enabled, voice.active, liveThread]);

  // Stream newly arriving assistant text incrementally sentence-by-sentence to TTS.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- feeds newly streamed assistant sentences to local TTS
  useEffect(() => {
    const threadKey = props.activeThreadId ?? null;

    if (!props.enabled || !voice.active) {
      baselineCapturedForRef.current = null;
      baselineIdsRef.current.clear();
      spokenOffsetRef.current.clear();
      cancelledIdsRef.current.clear();
      return;
    }

    // Wait until the thread projection has loaded before snapshotting existing messages,
    // so historical assistant replies are never read aloud.
    if (!liveThread || threadKey === null) return;
    const messages = liveThread.projection.messages;

    if (baselineCapturedForRef.current !== threadKey) {
      baselineCapturedForRef.current = threadKey;
      baselineIdsRef.current = new Set(
        messages.filter((m) => m.role === "assistant").map((m) => m.id),
      );
      spokenOffsetRef.current.clear();
      cancelledIdsRef.current.clear();
      return;
    }

    for (const message of messages) {
      if (message.role !== "assistant") continue;
      if (baselineIdsRef.current.has(message.id)) continue;
      if (cancelledIdsRef.current.has(message.id)) continue;

      const text = message.text ?? "";
      if (!text.trim()) continue;
      const offset = spokenOffsetRef.current.get(message.id) ?? 0;
      const extracted = extractStreamableChunk(text, offset, Boolean(message.streaming));
      if (!extracted) continue;
      spokenOffsetRef.current.set(message.id, extracted.nextOffset);
      if (extracted.chunk.trim()) {
        t3VoiceBridge.speak(message.id, extracted.chunk);
      }
    }
  }, [props.enabled, voice.active, props.activeThreadId, liveThread]);

  const phaseText = usePhaseLabel(
    voice.state,
    voice.active,
    voice.paused,
    voice.micOff,
    voice.ready,
  );
  const readingAlone = !voice.active && voice.readingId !== null;
  const showOverlay = props.enabled && voice.connected && voice.active && !voice.overlayMinimized;
  const showBar =
    props.enabled &&
    voice.connected &&
    !showOverlay &&
    (voice.active || readingAlone || Boolean(voice.problem));
  if (!showOverlay && !showBar) return null;

  const statusText = readingAlone ? gt`Javobni o‘qib beryapman…` : phaseText;
  const previewText = voice.problem || (voice.active && voice.said ? `“${voice.said}”` : "");
  const effectiveLevel =
    voice.active && !voice.micOff && !voice.paused ? Math.min(1, Math.sqrt(level) * 1.45) : 0;

  if (showOverlay) {
    const rawMessages = liveThread?.projection.messages ?? [];
    const recentTurns: T3VoiceCaptionTurn[] = [];
    for (const msg of rawMessages.slice(-8)) {
      if (msg.role !== "user" && msg.role !== "assistant") continue;
      const cleaned =
        msg.role === "user" ? stripVoicePromptHint(msg.text ?? "") : (msg.text ?? "").trim();
      if (!cleaned) continue;
      recentTurns.push({ id: msg.id, role: msg.role, text: cleaned });
    }
    return (
      <T3VoiceOverlay
        voice={voice}
        level={level}
        statusText={statusText}
        threadTitle={props.activeThreadTitle}
        hasPendingRequests={props.hasPendingRequests}
        turns={recentTurns}
        onMinimize={() => t3VoiceBridge.setOverlayMinimized(true)}
      />
    );
  }

  return (
    <ComposerBanner.Attachment className="transition-opacity duration-150 ease-out starting:opacity-0 motion-reduce:transition-none">
      <ComposerBanner.Root
        role="toolbar"
        aria-label={gt`Ovozli suhbat`}
        variant={voice.problem ? "error" : "default"}
      >
        <ComposerBanner.Row>
          <ComposerBanner.Content className="min-w-0 gap-2">
            <span
              aria-hidden
              className={cn(
                "size-2 shrink-0 rounded-full",
                voice.problem
                  ? "bg-destructive"
                  : readingAlone
                    ? "bg-info"
                    : !voice.active
                      ? "bg-muted-foreground/50"
                      : voice.micOff
                        ? "bg-destructive"
                        : voice.paused
                          ? "bg-warning"
                          : voice.state === "hearing"
                            ? "bg-success"
                            : voice.state === "speaking"
                              ? "bg-info"
                              : "bg-success/70",
              )}
            />
            <span className="shrink-0 py-1 font-medium [text-box:trim-both_cap_alphabetic]">
              {statusText}
            </span>
            {voice.airpods && voice.active ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted/70 px-1.5 py-0.5 text-2xs text-muted-foreground">
                      <HeadphonesIcon className="size-3" />
                      <span>
                        <T>AirPods</T>
                      </span>
                    </span>
                  }
                />
                <TooltipPopup>
                  <T>AirPods ulangan: oyoqchani bir marta bosib mikrofonni o‘chiring</T>
                </TooltipPopup>
              </Tooltip>
            ) : null}
            {previewText ? (
              <span
                className={cn(
                  "min-w-0 truncate text-xs",
                  voice.problem ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {previewText}
              </span>
            ) : null}
          </ComposerBanner.Content>

          <ComposerBanner.Actions className="flex-nowrap gap-1">
            {voice.needsMicSettings ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => t3VoiceBridge.command("openMicSettings")}
              >
                <T>Mikrofon ruxsati</T>
              </Button>
            ) : null}

            {voice.active ? (
              <div className="hidden w-12 items-center sm:flex">
                <VoiceWaveform level={effectiveLevel} />
              </div>
            ) : null}

            <div className="flex w-18 justify-end">
              <Select
                value={voice.voice}
                onValueChange={(value) => {
                  const next: T3VoiceSpeaker = value === "f1" ? "f1" : "m1";
                  t3VoiceBridge.setVoice(next);
                }}
              >
                <SelectTrigger size="compact" variant="ghost" aria-label={gt`Ovoz turi`}>
                  <SelectValue>{voice.voice === "f1" ? gt`Ayol` : gt`Erkak`}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="m1">
                    <T>Erkak</T>
                  </SelectItem>
                  <SelectItem value="f1">
                    <T>Ayol</T>
                  </SelectItem>
                </SelectPopup>
              </Select>
            </div>

            {voice.active ? (
              <>
                <VoiceBarButton
                  label={voice.micOff ? gt`Mikrofonni yoqish (⌥M)` : gt`Mikrofonni o‘chirish (⌥M)`}
                  onClick={() => t3VoiceBridge.command("toggleMic")}
                  variant={voice.micOff ? "ghost-destructive" : "ghost"}
                >
                  {voice.micOff ? (
                    <MicOffIcon className="size-3.5" />
                  ) : (
                    <MicIcon className="size-3.5" />
                  )}
                </VoiceBarButton>

                <VoiceBarButton
                  label={voice.paused ? gt`Davom ettirish (⌥P)` : gt`To‘xtatib turish (⌥P)`}
                  onClick={() => t3VoiceBridge.command("togglePause")}
                >
                  {voice.paused ? (
                    <PlayIcon className="size-3.5 fill-current" />
                  ) : (
                    <PauseIcon className="size-3.5 fill-current" />
                  )}
                </VoiceBarButton>

                {voice.state === "speaking" ? (
                  <VoiceBarButton
                    label={gt`Javobni to‘xtatish`}
                    onClick={() => t3VoiceBridge.command("interrupt")}
                  >
                    <VolumeXIcon className="size-3.5" />
                  </VoiceBarButton>
                ) : null}

                <VoiceBarButton
                  label={gt`To‘liq ekranga ochish`}
                  onClick={() => t3VoiceBridge.setOverlayMinimized(false)}
                >
                  <Maximize2Icon className="size-3.5" />
                </VoiceBarButton>

                <VoiceBarButton
                  label={gt`Ovozli suhbatni tugatish (⌥S)`}
                  onClick={() => t3VoiceBridge.command("stop")}
                >
                  <SquareIcon className="size-3 fill-current" />
                </VoiceBarButton>
              </>
            ) : readingAlone ? (
              <VoiceBarButton
                label={gt`O‘qishni to‘xtatish`}
                onClick={() => t3VoiceBridge.stopReadAloud()}
              >
                <SquareIcon className="size-3 fill-current" />
              </VoiceBarButton>
            ) : (
              <VoiceBarButton
                label={gt`Ovozli suhbatni boshlash (⌥S)`}
                onClick={() => t3VoiceBridge.command("start")}
              >
                <MicIcon className="size-3.5" />
              </VoiceBarButton>
            )}
          </ComposerBanner.Actions>
        </ComposerBanner.Row>
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
});

function VoiceBarButton(props: {
  readonly label: string;
  readonly onClick: () => void;
  readonly variant?: "ghost" | "ghost-destructive";
  readonly children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="icon-xs"
            variant={props.variant ?? "ghost"}
            aria-label={props.label}
            onPointerDown={(event) => event.preventDefault()}
            onClick={props.onClick}
          >
            {props.children}
          </Button>
        }
      />
      <TooltipPopup>{props.label}</TooltipPopup>
    </Tooltip>
  );
}
