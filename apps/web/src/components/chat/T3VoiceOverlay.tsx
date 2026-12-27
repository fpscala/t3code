import { T, useGT } from "gt-react";
import {
  AudioLinesIcon,
  HeadphonesIcon,
  MicIcon,
  MicOffIcon,
  Minimize2Icon,
  PauseIcon,
  PlayIcon,
  VolumeXIcon,
  XIcon,
} from "lucide-react";
import { memo, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { T3VoiceSnapshot, T3VoiceSpeaker } from "~/voice/t3VoiceBridge";
import { t3VoiceBridge } from "~/voice/t3VoiceBridge";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { T3VoiceOrb } from "./T3VoiceOrb";

export interface T3VoiceCaptionTurn {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
}

const VOICE_HINT_MARKER = "\n\n[Ovozli suhbat:";

export function stripVoicePromptHint(text: string): string {
  const idx = text.indexOf(VOICE_HINT_MARKER);
  return (idx >= 0 ? text.slice(0, idx) : text).trim();
}

const STAGE_STYLE: React.CSSProperties = {
  background:
    "radial-gradient(76% 52% at 50% 42%, rgba(16, 46, 84, 0.46) 0%, rgba(7, 11, 20, 0.97) 58%, rgba(5, 7, 12, 0.99) 100%)",
  color: "rgba(241, 245, 252, 0.96)",
};

const PILL_STYLE: React.CSSProperties = {
  backgroundColor: "rgba(148, 178, 216, 0.13)",
  border: "1px solid rgba(186, 214, 248, 0.16)",
  color: "rgba(238, 244, 252, 0.92)",
  backdropFilter: "blur(14px)",
};

const CONTROL_STYLE: React.CSSProperties = {
  backgroundColor: "rgba(148, 178, 216, 0.16)",
  border: "1px solid rgba(186, 214, 248, 0.18)",
  color: "rgba(244, 248, 255, 0.95)",
  backdropFilter: "blur(12px)",
};

const MUTED_CONTROL_STYLE: React.CSSProperties = {
  backgroundColor: "rgba(226, 236, 248, 0.92)",
  border: "1px solid rgba(255, 255, 255, 0.95)",
  color: "rgba(9, 13, 24, 0.95)",
  backdropFilter: "blur(12px)",
};

const TRANSCRIPT_MASK_STYLE: React.CSSProperties = {
  maskImage: "linear-gradient(to bottom, transparent 0%, black 24%, black 100%)",
  WebkitMaskImage: "linear-gradient(to bottom, transparent 0%, black 24%, black 100%)",
};

/** Full-screen live voice overlay with animated orb, live captions, and minimize-to-chat. */
export const T3VoiceOverlay = memo(function T3VoiceOverlay(props: {
  readonly voice: T3VoiceSnapshot;
  readonly level: number;
  readonly statusText: string;
  readonly threadTitle: string | null;
  readonly hasPendingRequests: boolean;
  readonly turns: readonly T3VoiceCaptionTurn[];
  readonly onMinimize: () => void;
}) {
  const gt = useGT();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const { voice, level, statusText, threadTitle, hasPendingRequests, turns, onMinimize } = props;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- binds Escape shortcut to minimize voice overlay to chat
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onMinimize();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onMinimize]);

  const liveSaid = voice.said.trim();
  const lastTurn = turns[turns.length - 1];
  const showPendingSaid =
    Boolean(liveSaid) && !(lastTurn?.role === "user" && lastTurn.text === liveSaid);
  const scrollKey = `${turns.length}:${lastTurn?.text.length ?? 0}:${liveSaid}`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps live caption feed scrolled to latest spoken words
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !scrollKey) return;
    el.scrollTop = el.scrollHeight;
  }, [scrollKey]);

  if (typeof document === "undefined") return null;

  const nextSpeaker: T3VoiceSpeaker = voice.voice === "f1" ? "m1" : "f1";
  const displayTitle = threadTitle?.trim() || gt`Ovozli suhbat`;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={gt`Ovozli suhbat`}
      style={STAGE_STYLE}
      className="fixed inset-0 z-50 flex flex-col items-center justify-between px-6 py-7 transition-opacity duration-200 ease-out starting:opacity-0 motion-reduce:transition-none"
    >
      {/* Top bar: chat pill centered, speaker switch + minimize-to-chat on right */}
      <div className="grid w-full max-w-3xl grid-cols-[1fr_auto_1fr] items-center gap-3">
        <div className="flex items-center">
          {voice.airpods ? (
            <span
              style={PILL_STYLE}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs"
            >
              <HeadphonesIcon className="size-3.5" />
              <span>
                <T>AirPods</T>
              </span>
            </span>
          ) : null}
        </div>

        <div
          style={PILL_STYLE}
          className="inline-flex max-w-xs items-center gap-2 rounded-full px-4 py-2 text-sm font-medium sm:max-w-md"
        >
          <AudioLinesIcon className="size-4 shrink-0 opacity-85" />
          <span className="truncate">{displayTitle}</span>
        </div>

        <div className="flex items-center justify-end gap-2">
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  style={PILL_STYLE}
                  onClick={() => t3VoiceBridge.setVoice(nextSpeaker)}
                  aria-label={gt`Ovoz turini almashtirish`}
                  className="inline-flex h-9 cursor-pointer items-center rounded-full px-3.5 text-xs font-medium transition-opacity duration-150 hover:opacity-90 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset"
                >
                  {voice.voice === "f1" ? <T>Ayol</T> : <T>Erkak</T>}
                </button>
              }
            />
            <TooltipPopup>
              <T>Ovoz turini almashtirish</T>
            </TooltipPopup>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  style={PILL_STYLE}
                  onClick={onMinimize}
                  aria-label={gt`Chatga qaytish (Esc)`}
                  className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-medium transition-opacity duration-150 hover:opacity-90 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset"
                >
                  <Minimize2Icon className="size-3.5" />
                  <span className="hidden sm:inline">
                    <T>Chatga qaytish</T>
                  </span>
                </button>
              }
            />
            <TooltipPopup>
              <T>Oynani kichraytirib chatga qaytish (Esc)</T>
            </TooltipPopup>
          </Tooltip>
        </div>
      </div>

      {/* Center stage: flowing Aurora Wave + phase heading */}
      <div className="flex flex-1 flex-col items-center justify-center gap-3 py-4">
        <T3VoiceOrb
          state={voice.state}
          level={level}
          micOff={voice.micOff}
          paused={voice.paused}
          width={520}
          height={210}
        />
        <div className="text-xl font-medium tracking-tight">{statusText}</div>

        {hasPendingRequests ? (
          <button
            type="button"
            style={PILL_STYLE}
            onClick={onMinimize}
            className="mt-1 inline-flex cursor-pointer items-center gap-2 rounded-full px-4 py-2 text-xs font-medium transition-opacity duration-150 hover:opacity-90 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset"
          >
            <T>Agent sizdan javob kutyapti: chatni ochish</T>
          </button>
        ) : null}

        {voice.needsMicSettings ? (
          <button
            type="button"
            style={MUTED_CONTROL_STYLE}
            onClick={() => t3VoiceBridge.command("openMicSettings")}
            className="mt-1 inline-flex cursor-pointer items-center rounded-full px-4 py-2 text-xs font-medium transition-opacity duration-150 hover:opacity-90 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset"
          >
            <T>Mikrofon ruxsatini ochish</T>
          </button>
        ) : null}

        {voice.problem ? (
          <p className="max-w-md text-center text-sm opacity-80">{voice.problem}</p>
        ) : null}
      </div>

      {/* Bottom: live scrolling transcript + circular controls */}
      <div className="flex w-full max-w-xl flex-col items-center gap-6">
        <div
          ref={scrollRef}
          style={TRANSCRIPT_MASK_STYLE}
          className="flex max-h-44 w-full flex-col gap-3 overflow-y-auto px-2 pt-6 pb-1"
        >
          {turns.slice(-6).map((turn) => (
            <div key={turn.id} className="flex flex-col gap-0.5">
              <span className="text-xs font-medium opacity-55">
                {turn.role === "user" ? <T>Siz</T> : <T>Agent</T>}
              </span>
              <p className="line-clamp-3 text-sm leading-relaxed opacity-90">{turn.text}</p>
            </div>
          ))}
          {showPendingSaid ? (
            <div className="flex flex-col gap-0.5">
              <span className="text-xs font-medium opacity-55">
                <T>Siz</T>
              </span>
              <p className="text-sm leading-relaxed opacity-75">{liveSaid}</p>
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-center gap-4">
          <OverlayCircleButton
            label={voice.micOff ? gt`Mikrofonni yoqish (⌥M)` : gt`Mikrofonni o‘chirish (⌥M)`}
            onClick={() => t3VoiceBridge.command("toggleMic")}
            style={voice.micOff ? MUTED_CONTROL_STYLE : CONTROL_STYLE}
            large
          >
            {voice.micOff ? <MicOffIcon className="size-6" /> : <MicIcon className="size-6" />}
          </OverlayCircleButton>

          <OverlayCircleButton
            label={voice.paused ? gt`Davom ettirish (⌥P)` : gt`To‘xtatib turish (⌥P)`}
            onClick={() => t3VoiceBridge.command("togglePause")}
            style={CONTROL_STYLE}
          >
            {voice.paused ? (
              <PlayIcon className="size-5 fill-current" />
            ) : (
              <PauseIcon className="size-5 fill-current" />
            )}
          </OverlayCircleButton>

          {voice.state === "speaking" ? (
            <OverlayCircleButton
              label={gt`Javobni to‘xtatish`}
              onClick={() => t3VoiceBridge.command("interrupt")}
              style={CONTROL_STYLE}
            >
              <VolumeXIcon className="size-5" />
            </OverlayCircleButton>
          ) : null}

          <OverlayCircleButton
            label={gt`Ovozli suhbatni tugatish (⌥S)`}
            onClick={() => t3VoiceBridge.command("stop")}
            style={CONTROL_STYLE}
            large
          >
            <XIcon className="size-6" />
          </OverlayCircleButton>
        </div>
      </div>
    </div>,
    document.body,
  );
});

function OverlayCircleButton(props: {
  readonly label: string;
  readonly onClick: () => void;
  readonly style: React.CSSProperties;
  readonly large?: boolean;
  readonly children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={props.label}
            style={props.style}
            onClick={props.onClick}
            className={
              props.large
                ? "inline-flex size-14 cursor-pointer items-center justify-center rounded-full transition-transform duration-150 hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset"
                : "inline-flex size-12 cursor-pointer items-center justify-center rounded-full transition-transform duration-150 hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset"
            }
          >
            {props.children}
          </button>
        }
      />
      <TooltipPopup>{props.label}</TooltipPopup>
    </Tooltip>
  );
}
