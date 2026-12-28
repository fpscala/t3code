import { File, Paths } from "expo-file-system";
import { msg } from "gt-react-native";

import { uuidv4 } from "../../lib/uuid";

export type UzbekVoiceSpeaker = "m1" | "f1";

export type UzbekVoicePhase =
  | "idle"
  | "listening"
  | "hearing"
  | "transcribing"
  | "thinking"
  | "speaking";

export const UZBEK_VOICE_GATEWAY_URL = "http://100.93.86.38:8181";

export const UZBEK_VOICE_HINT =
  "[Ovozli suhbat: javobing ovozlanib o'qiladi. Qisqa, sodda o'zbekcha (lotin) javob ber; jadval, kod va fayl yo'llarini o'qima, kerak bo'lsa \"ekranda yozdim\" de. Matn nutqdan tanilgan, xato so'zlar bo'lishi mumkin: inglizcha texnik atamalar ko'pincha o'zbekcha so'zga o'xshab yoziladi (masalan \"sammit kush\" = commit push), ma'nosiga qarab tikla; amal xavfli yoki noaniq bo'lsa, qayta so'ra.]";

const PHASE_LABELS = {
  paused: msg`To‘xtatilgan`,
  speaking: msg`Javob beryapman`,
  micOff: msg`Mikrofon o‘chiq`,
  hearing: msg`Eshityapman…`,
  transcribing: msg`Tushunyapman…`,
  thinking: msg`O‘ylayapman…`,
  listening: msg`Tinglayapman`,
  idle: msg`Ovozli suhbat`,
} as const;

export function statusMessageForPhase(phase: UzbekVoicePhase, micOff: boolean, paused: boolean) {
  if (paused) return PHASE_LABELS.paused;
  if (phase === "speaking") return PHASE_LABELS.speaking;
  if (micOff) return PHASE_LABELS.micOff;
  switch (phase) {
    case "hearing":
      return PHASE_LABELS.hearing;
    case "transcribing":
      return PHASE_LABELS.transcribing;
    case "thinking":
      return PHASE_LABELS.thinking;
    case "listening":
      return PHASE_LABELS.listening;
    default:
      return PHASE_LABELS.idle;
  }
}

export async function checkUzbekVoiceGateway(
  signal?: AbortSignal,
): Promise<{ ok: boolean; stt: boolean; tts: boolean }> {
  const res = await fetch(`${UZBEK_VOICE_GATEWAY_URL}/health`, {
    method: "GET",
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) {
    throw new Error(`Ovoz serveri javob bermadi (${res.status})`);
  }
  const data = (await res.json()) as { ok?: boolean; stt?: boolean; tts?: boolean };
  return {
    ok: Boolean(data.ok),
    stt: Boolean(data.stt),
    tts: Boolean(data.tts),
  };
}

export async function transcribeUzbekAudioFile(
  fileUri: string,
  signal?: AbortSignal,
): Promise<string> {
  const extMatch = /\.([a-z0-9]{2,5})$/i.exec(fileUri);
  const ext = extMatch?.[1]?.toLowerCase() ?? "m4a";
  const audioBase64 = await new File(fileUri).base64();
  const res = await fetch(`${UZBEK_VOICE_GATEWAY_URL}/stt`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ audioBase64, ext }),
    ...(signal ? { signal } : {}),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    text?: string;
    error?: string;
  };
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || `Nutq tanish xatosi (${res.status})`);
  }
  return (data.text ?? "").trim();
}

export async function prepareUzbekSpeechChunks(
  markdown: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const res = await fetch(`${UZBEK_VOICE_GATEWAY_URL}/prepare`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: markdown, maxChars: 3000 }),
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) {
    throw new Error(`Matn tayyorlash xatosi (${res.status})`);
  }
  const data = (await res.json()) as { chunks?: string[] };
  return Array.isArray(data.chunks) ? data.chunks : [];
}

export interface SynthesizedSpeechClip {
  readonly uri: string;
  readonly file: File;
  readonly envelope: readonly number[];
  readonly durationMs: number;
}

export async function synthesizeUzbekSentence(
  text: string,
  voice: UzbekVoiceSpeaker,
  signal?: AbortSignal,
): Promise<SynthesizedSpeechClip> {
  const res = await fetch(`${UZBEK_VOICE_GATEWAY_URL}/tts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, voice, raw: true, format: "json" }),
    ...(signal ? { signal } : {}),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    wavBase64?: string;
    envelope?: number[];
    durationMs?: number;
    error?: string;
  };
  if (!res.ok || !data.ok || !data.wavBase64) {
    throw new Error(data.error || `Ovoz yaratish xatosi (${res.status})`);
  }
  const file = new File(Paths.cache, `uz-voice-${uuidv4()}.wav`);
  file.create({ intermediates: true, overwrite: true });
  await file.write(data.wavBase64, { encoding: "base64" });
  const envelope = Array.isArray(data.envelope)
    ? data.envelope.map((n) => Math.max(0, Math.min(1, n / 100)))
    : [];
  return {
    uri: file.uri,
    file,
    envelope,
    durationMs: typeof data.durationMs === "number" ? data.durationMs : 0,
  };
}

export function cleanupSpeechFile(file: File | null | undefined): void {
  if (!file) return;
  try {
    if (file.exists) file.delete();
  } catch {}
}
