/** Local WebSocket client bridging T3 Code with the native macOS T3 Voice daemon (127.0.0.1:8179). */

export type T3VoicePhase =
  | "idle"
  | "listening"
  | "hearing"
  | "transcribing"
  | "thinking"
  | "speaking";

export type T3VoiceSpeaker = "m1" | "f1";

export interface T3VoiceSnapshot {
  readonly connected: boolean;
  readonly ready: boolean;
  readonly active: boolean;
  readonly state: T3VoicePhase;
  readonly micOff: boolean;
  readonly paused: boolean;
  readonly voice: T3VoiceSpeaker;
  readonly airpods: boolean;
  readonly echoSafe: boolean;
  readonly problem: string;
  readonly needsMicSettings: boolean;
  readonly said: string;
  readonly reply: string;
  readonly readingId: string | null;
  readonly overlayMinimized: boolean;
  readonly target: { readonly id: string; readonly title: string | null } | null;
}

export interface T3VoiceTranscriptEvent {
  readonly threadId: string | null;
  readonly text: string;
  readonly hint: string;
  readonly needsHint: boolean;
}

const WS_URL = "ws://127.0.0.1:8179";

const INITIAL_SNAPSHOT: T3VoiceSnapshot = Object.freeze({
  connected: false,
  ready: false,
  active: false,
  state: "idle",
  micOff: false,
  paused: false,
  voice: "m1",
  airpods: false,
  echoSafe: false,
  problem: "",
  needsMicSettings: false,
  said: "",
  reply: "",
  readingId: null,
  overlayMinimized: false,
  target: null,
});

type Listener = () => void;
type LevelListener = (level: number) => void;
type TranscriptListener = (event: T3VoiceTranscriptEvent) => void;
type BargeInListener = () => void;

class T3VoiceBridge {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private retryDelayMs = 1500;
  private started = false;
  private snapshot: T3VoiceSnapshot = INITIAL_SNAPSHOT;
  private target: { id: string; title: string | null } | null = null;
  private thinking = false;
  private readonly listeners = new Set<Listener>();
  private readonly levelListeners = new Set<LevelListener>();
  private readonly transcriptListeners = new Set<TranscriptListener>();
  private readonly bargeInListeners = new Set<BargeInListener>();

  ensureConnected(): void {
    if (this.started || typeof window === "undefined") return;
    this.started = true;
    this.connect();
    window.addEventListener("focus", this.handleWindowFocus);
    document.addEventListener("visibilitychange", this.handleVisibilityChange);
  }

  private readonly handleWindowFocus = () => {
    if (!this.snapshot.connected) {
      this.retryDelayMs = 1500;
      this.connect();
    }
  };

  private readonly handleVisibilityChange = () => {
    if (document.visibilityState === "visible" && !this.snapshot.connected) {
      this.retryDelayMs = 1500;
      this.connect();
    }
  };

  private connect(): void {
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    let socket: WebSocket;
    try {
      socket = new WebSocket(WS_URL);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = socket;

    socket.onopen = () => {
      this.retryDelayMs = 1500;
      this.updateSnapshot({ ...this.snapshot, connected: true });
      if (this.target) {
        this.send({ t: "target", id: this.target.id, title: this.target.title ?? "" });
      }
      if (this.thinking) {
        this.send({ t: "thinking", v: true });
      }
    };

    socket.onmessage = (event) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(event.data)) as Record<string, unknown>;
      } catch {
        return;
      }
      const type = msg.t;
      if (type === "snapshot") {
        const rawTarget = msg.target as { id?: unknown; title?: unknown } | null | undefined;
        const nextActive = Boolean(msg.active);
        const justActivated = nextActive && !this.snapshot.active;
        const nextMinimized = !nextActive
          ? false
          : justActivated
            ? false
            : this.snapshot.overlayMinimized;
        this.updateSnapshot({
          connected: true,
          ready: Boolean(msg.ready),
          active: nextActive,
          state: isPhase(msg.state) ? msg.state : "idle",
          micOff: Boolean(msg.micOff),
          paused: Boolean(msg.paused),
          voice: msg.voice === "f1" ? "f1" : "m1",
          airpods: Boolean(msg.airpods),
          echoSafe: Boolean(msg.echoSafe),
          problem: typeof msg.problem === "string" ? msg.problem : "",
          needsMicSettings: Boolean(msg.needsMicSettings),
          said: typeof msg.said === "string" ? msg.said : "",
          reply: typeof msg.reply === "string" ? msg.reply : "",
          readingId: typeof msg.readingId === "string" ? msg.readingId : null,
          overlayMinimized: nextMinimized,
          target:
            rawTarget && typeof rawTarget.id === "string"
              ? {
                  id: rawTarget.id,
                  title: typeof rawTarget.title === "string" ? rawTarget.title : null,
                }
              : null,
        });
      } else if (type === "level" && typeof msg.v === "number") {
        const level = msg.v;
        for (const fn of this.levelListeners) fn(level);
      } else if (type === "transcript" && typeof msg.text === "string") {
        const payload: T3VoiceTranscriptEvent = {
          threadId: typeof msg.threadId === "string" ? msg.threadId : null,
          text: msg.text,
          hint: typeof msg.hint === "string" ? msg.hint : "",
          needsHint: Boolean(msg.needsHint),
        };
        for (const fn of this.transcriptListeners) fn(payload);
      } else if (type === "bargeIn") {
        for (const fn of this.bargeInListeners) fn();
      }
    };

    socket.onclose = () => {
      if (this.ws === socket) this.ws = null;
      if (this.snapshot.connected) {
        this.updateSnapshot(INITIAL_SNAPSHOT);
      }
      for (const fn of this.levelListeners) fn(0);
      this.scheduleReconnect();
    };

    socket.onerror = () => {
      // onclose handles cleanup and reconnect.
    };
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    const delay = this.retryDelayMs;
    this.retryDelayMs = Math.min(5000, Math.round(this.retryDelayMs * 1.5));
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private updateSnapshot(next: T3VoiceSnapshot): void {
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }

  private send(payload: Record<string, unknown>): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify(payload));
    } catch {
      // Ignore transient send errors; onclose will recover.
    }
  }

  readonly subscribe = (listener: Listener): (() => void) => {
    this.ensureConnected();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): T3VoiceSnapshot => this.snapshot;

  setOverlayMinimized(minimized: boolean): void {
    if (this.snapshot.overlayMinimized === minimized) return;
    this.updateSnapshot({ ...this.snapshot, overlayMinimized: minimized });
  }

  readonly subscribeLevel = (listener: LevelListener): (() => void) => {
    this.levelListeners.add(listener);
    return () => {
      this.levelListeners.delete(listener);
    };
  };

  readonly subscribeTranscript = (listener: TranscriptListener): (() => void) => {
    this.transcriptListeners.add(listener);
    return () => {
      this.transcriptListeners.delete(listener);
    };
  };

  readonly subscribeBargeIn = (listener: BargeInListener): (() => void) => {
    this.bargeInListeners.add(listener);
    return () => {
      this.bargeInListeners.delete(listener);
    };
  };

  setTarget(id: string | null, title: string | null): void {
    if (this.target?.id === id && this.target?.title === title) return;
    this.target = id ? { id, title } : null;
    this.send({ t: "target", id, title: title ?? "" });
  }

  setThinking(value: boolean): void {
    if (this.thinking === value) return;
    this.thinking = value;
    this.send({ t: "thinking", v: value });
  }

  speak(turnId: string, text: string): void {
    if (!text.trim()) return;
    this.send({ t: "speak", turnId, text });
  }

  notifyWaiting(text?: string): void {
    this.send({ t: "waiting", ...(text ? { text } : {}) });
  }

  hush(): void {
    this.send({ t: "hush" });
  }

  readAloud(id: string, text: string): void {
    if (!text.trim()) return;
    this.send({ t: "readAloud", id, text });
  }

  stopReadAloud(): void {
    this.send({ t: "stopReadAloud" });
  }

  command(
    action:
      | "start"
      | "stop"
      | "toggle"
      | "toggleMic"
      | "togglePause"
      | "interrupt"
      | "openMicSettings"
      | "showPanel",
  ): void {
    this.send({ t: "cmd", action });
  }

  setVoice(voice: T3VoiceSpeaker): void {
    this.send({ t: "voice", v: voice });
  }
}

function isPhase(value: unknown): value is T3VoicePhase {
  return (
    value === "idle" ||
    value === "listening" ||
    value === "hearing" ||
    value === "transcribing" ||
    value === "thinking" ||
    value === "speaking"
  );
}

/**
 * Extracts complete speakable chunks from a streaming markdown reply without
 * cutting inside open fenced code blocks or mid-sentence.
 */
export function extractStreamableChunk(
  fullText: string,
  fromOffset: number,
  streaming: boolean,
): { readonly chunk: string; readonly nextOffset: number } | null {
  if (fromOffset >= fullText.length) return null;
  if (!streaming) {
    const rest = fullText.slice(fromOffset);
    return rest.trim()
      ? { chunk: rest, nextOffset: fullText.length }
      : { chunk: "", nextOffset: fullText.length };
  }

  const slice = fullText.slice(fromOffset);
  // Count code fences up to fromOffset so we know if we started inside a fence.
  const prefixFences = (fullText.slice(0, fromOffset).match(/```/g) ?? []).length;
  let inFence = prefixFences % 2 === 1;
  let lastSafeEnd = -1;

  for (let i = 0; i < slice.length; i++) {
    if (slice.startsWith("```", i)) {
      inFence = !inFence;
      i += 2;
      if (!inFence) lastSafeEnd = i + 1;
      continue;
    }
    if (inFence) continue;
    const ch = slice[i];
    const next = slice[i + 1];
    // Paragraph break
    if (ch === "\n" && next === "\n") {
      lastSafeEnd = i + 2;
      continue;
    }
    // Sentence ending followed by whitespace or newline
    if ((ch === "." || ch === "!" || ch === "?" || ch === "…") && (next === " " || next === "\n")) {
      // Avoid splitting common abbreviations or decimal numbers like "1.5"
      const prev = i > 0 ? (slice[i - 1] ?? "") : "";
      if (ch === "." && /\d/.test(prev) && next === " " && i < 3) continue;
      lastSafeEnd = i + 2;
    }
  }

  if (lastSafeEnd < 16) return null;
  const chunk = slice.slice(0, lastSafeEnd);
  return { chunk, nextOffset: fromOffset + lastSafeEnd };
}

export const t3VoiceBridge = new T3VoiceBridge();
