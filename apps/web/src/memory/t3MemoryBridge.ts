/** Local WebSocket client bridging T3 Code with the unified t3-memory curator daemon (127.0.0.1:8180). */

export interface T3MemoryPendingItem {
  readonly id: string;
  readonly createdAt: string;
  readonly threadId: string | null;
  readonly target: "user" | "memory";
  readonly existing: string;
  readonly replacement: string | null;
  readonly reason: string;
}

export interface T3MemoryReviewItem {
  readonly id: string;
  readonly createdAt: string;
  readonly threadId: string | null;
  readonly runId: string | null;
  readonly summary: string;
  readonly addedUser: readonly string[];
  readonly addedMemory: readonly string[];
  readonly patchedSkill: string | null;
  readonly stagedCount: number;
}

export interface T3MemorySnapshot {
  readonly connected: boolean;
  readonly userCount: number;
  readonly memoryCount: number;
  readonly skills: readonly string[];
  readonly pending: readonly T3MemoryPendingItem[];
  readonly reviews: readonly T3MemoryReviewItem[];
  readonly lastSyncAt: string | null;
}

const WS_URL = "ws://127.0.0.1:8180";

const INITIAL_SNAPSHOT: T3MemorySnapshot = Object.freeze({
  connected: false,
  userCount: 0,
  memoryCount: 0,
  skills: [],
  pending: [],
  reviews: [],
  lastSyncAt: null,
});

type Listener = () => void;

class T3MemoryBridge {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private retryDelayMs = 2000;
  private started = false;
  private snapshot: T3MemorySnapshot = INITIAL_SNAPSHOT;
  private readonly listeners = new Set<Listener>();

  ensureConnected(): void {
    if (this.started || typeof window === "undefined") return;
    this.started = true;
    this.connect();
    window.addEventListener("focus", this.handleFocus);
    document.addEventListener("visibilitychange", this.handleVisibility);
  }

  private readonly handleFocus = () => {
    if (!this.snapshot.connected) {
      this.retryDelayMs = 2000;
      this.connect();
    }
  };

  private readonly handleVisibility = () => {
    if (document.visibilityState === "visible" && !this.snapshot.connected) {
      this.retryDelayMs = 2000;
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
      this.retryDelayMs = 2000;
      this.update({ ...this.snapshot, connected: true });
    };

    socket.onmessage = (event) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(event.data)) as Record<string, unknown>;
      } catch {
        return;
      }
      if (msg.t !== "snapshot") return;
      this.update({
        connected: true,
        userCount: typeof msg.userCount === "number" ? msg.userCount : 0,
        memoryCount: typeof msg.memoryCount === "number" ? msg.memoryCount : 0,
        skills: Array.isArray(msg.skills) ? (msg.skills as string[]) : [],
        pending: Array.isArray(msg.pending) ? (msg.pending as T3MemoryPendingItem[]) : [],
        reviews: Array.isArray(msg.reviews) ? (msg.reviews as T3MemoryReviewItem[]) : [],
        lastSyncAt: typeof msg.lastSyncAt === "string" ? msg.lastSyncAt : null,
      });
    };

    socket.onclose = () => {
      if (this.ws === socket) this.ws = null;
      if (this.snapshot.connected) this.update(INITIAL_SNAPSHOT);
      this.scheduleReconnect();
    };

    socket.onerror = () => {};
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    const delay = this.retryDelayMs;
    this.retryDelayMs = Math.min(8000, Math.round(this.retryDelayMs * 1.5));
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private update(next: T3MemorySnapshot): void {
    this.snapshot = next;
    for (const fn of this.listeners) fn();
  }

  private send(payload: Record<string, unknown>): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify(payload));
    } catch {}
  }

  readonly subscribe = (listener: Listener): (() => void) => {
    this.ensureConnected();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): T3MemorySnapshot => this.snapshot;

  approve(id: string): void {
    this.send({ t: "approve", id });
  }

  approveAll(): void {
    this.send({ t: "approve", all: true });
  }

  discard(id: string): void {
    this.send({ t: "discard", id });
  }

  discardAll(): void {
    this.send({ t: "discard", all: true });
  }

  dismiss(id: string): void {
    this.send({ t: "dismiss", id });
  }
}

export const t3MemoryBridge = new T3MemoryBridge();
