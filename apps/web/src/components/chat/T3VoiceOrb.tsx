import { memo, useEffect, useRef } from "react";
import type { T3VoicePhase } from "~/voice/t3VoiceBridge";

interface WaveTarget {
  idleAmp: number;
  baseSpeed: number;
  thinking: number;
  dim: number;
}

function targetForState(state: T3VoicePhase, micOff: boolean, paused: boolean): WaveTarget {
  if (paused) {
    return { idleAmp: 0.02, baseSpeed: 0.25, thinking: 0, dim: 1 };
  }
  if (state === "speaking") {
    return { idleAmp: 0.03, baseSpeed: 0.55, thinking: 0, dim: 0 };
  }
  if (micOff) {
    return { idleAmp: 0.02, baseSpeed: 0.25, thinking: 0, dim: 1 };
  }
  switch (state) {
    case "hearing":
      return { idleAmp: 0.04, baseSpeed: 0.65, thinking: 0, dim: 0 };
    case "transcribing":
    case "thinking":
      return { idleAmp: 0.14, baseSpeed: 1.45, thinking: 1, dim: 0 };
    default:
      return { idleAmp: 0.035, baseSpeed: 0.42, thinking: 0, dim: 0 };
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

interface StrandSpec {
  readonly ampScale: number;
  readonly freq: number;
  readonly speed: number;
  readonly width: number;
  readonly activeRgba: readonly [number, number, number, number];
  readonly dimRgba: readonly [number, number, number, number];
}

const STRANDS: readonly StrandSpec[] = [
  {
    ampScale: 1.0,
    freq: 1.85,
    speed: 1.45,
    width: 2.5,
    activeRgba: [56, 189, 248, 0.56],
    dimRgba: [148, 163, 184, 0.32],
  },
  {
    ampScale: 0.82,
    freq: 2.55,
    speed: -1.18,
    width: 2.1,
    activeRgba: [129, 140, 248, 0.6],
    dimRgba: [148, 163, 184, 0.24],
  },
  {
    ampScale: 0.66,
    freq: 3.25,
    speed: 2.05,
    width: 1.7,
    activeRgba: [165, 243, 252, 0.72],
    dimRgba: [203, 213, 225, 0.26],
  },
  {
    ampScale: 0.48,
    freq: 1.4,
    speed: -1.75,
    width: 1.6,
    activeRgba: [248, 250, 252, 0.9],
    dimRgba: [226, 232, 240, 0.34],
  },
];

function blendRgba(
  a: readonly [number, number, number, number],
  b: readonly [number, number, number, number],
  t: number,
): string {
  const r = Math.round(lerp(a[0], b[0], t));
  const g = Math.round(lerp(a[1], b[1], t));
  const bl = Math.round(lerp(a[2], b[2], t));
  const al = lerp(a[3], b[3], t).toFixed(3);
  return `rgba(${r}, ${g}, ${bl}, ${al})`;
}

/** 60fps flowing multi-strand Aurora Wave reacting live to voice phase and microphone level. */
export const T3VoiceOrb = memo(function T3VoiceOrb(props: {
  readonly state: T3VoicePhase;
  readonly level: number;
  readonly micOff: boolean;
  readonly paused: boolean;
  readonly width?: number;
  readonly height?: number;
}) {
  const width = props.width ?? 520;
  const height = props.height ?? 210;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const livePropsRef = useRef(props);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- forwards live audio phase/level to animation loop without restarting canvas
  useEffect(() => {
    livePropsRef.current = props;
  }, [props]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives 60fps Aurora Wave canvas lifecycle
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const cur = { amp: 0.035, speed: 0.42, dim: 0, phase: 0 };
    let rafId = 0;
    let lastTs = performance.now();

    const draw = (now: number) => {
      const dt = Math.min((now - lastTs) / 1000, 0.05);
      lastTs = now;
      const p = livePropsRef.current;
      const target = targetForState(p.state, p.micOff, p.paused);
      const allowAudio =
        !p.paused &&
        (p.state === "speaking" ||
          (!p.micOff && (p.state === "listening" || p.state === "hearing")));
      const audioLevel = allowAudio ? Math.min(1, Math.max(0, p.level)) : 0;
      const thinkRipple = target.thinking * (0.045 * Math.sin(cur.phase * 2.8) + 0.045);
      const targetAmp = Math.min(1, target.idleAmp + audioLevel * 0.94 + thinkRipple);
      const targetSpeed = target.baseSpeed + audioLevel * 2.2;

      const ampRate = targetAmp > cur.amp ? Math.min(1, dt * 24) : Math.min(1, dt * 9.5);
      const smooth = Math.min(1, dt * 7);
      cur.amp = lerp(cur.amp, targetAmp, ampRate);
      cur.speed = lerp(cur.speed, targetSpeed, Math.min(1, dt * 10));
      cur.dim = lerp(cur.dim, target.dim, smooth);
      cur.phase += reducedMotion ? dt * 0.1 : dt * cur.speed;

      const w = canvas.width;
      const h = canvas.height;
      const cy = h / 2;
      const pad = w * 0.04;
      const maxH = h * (0.025 + cur.amp * 0.41);

      ctx.clearRect(0, 0, w, h);

      // Subtle horizontal ambient glow behind the wave center.
      if (cur.dim < 0.95) {
        const glowAlpha = (1 - cur.dim) * (0.09 + cur.amp * 0.11);
        const bg = ctx.createRadialGradient(w / 2, cy, 0, w / 2, cy, w * 0.42);
        bg.addColorStop(0, `rgba(56, 189, 248, ${glowAlpha.toFixed(3)})`);
        bg.addColorStop(0.55, `rgba(129, 140, 248, ${(glowAlpha * 0.45).toFixed(3)})`);
        bg.addColorStop(1, "rgba(56, 189, 248, 0)");
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);
      }

      ctx.save();
      ctx.globalCompositeOperation = "screen";
      const steps = 128;

      for (let s = 0; s < STRANDS.length; s++) {
        const st = STRANDS[s];
        if (!st) continue;
        ctx.beginPath();
        for (let i = 0; i <= steps; i++) {
          const u = i / steps;
          const x = pad + u * (w - pad * 2);
          const env = Math.pow(Math.sin(u * Math.PI), 1.85);
          const y =
            cy +
            (Math.sin(u * Math.PI * 2 * st.freq + cur.phase * st.speed + s * 1.1) * 0.64 +
              Math.sin(u * Math.PI * 4 * st.freq - cur.phase * st.speed * 0.68 + s * 2.3) * 0.36) *
              maxH *
              st.ampScale *
              env;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = blendRgba(st.activeRgba, st.dimRgba, cur.dim);
        ctx.lineWidth = st.width * dpr;
        ctx.lineCap = "round";
        ctx.stroke();

        // Soft translucent ribbon fill under primary strand.
        if (s === 0 && cur.dim < 0.92) {
          ctx.lineTo(w - pad, cy);
          ctx.lineTo(pad, cy);
          ctx.closePath();
          const fillAlpha = (1 - cur.dim) * (0.11 + cur.amp * 0.08);
          const fg = ctx.createLinearGradient(0, cy - maxH, 0, cy + maxH);
          fg.addColorStop(0, `rgba(56, 189, 248, ${fillAlpha.toFixed(3)})`);
          fg.addColorStop(0.5, `rgba(129, 140, 248, ${(fillAlpha * 0.25).toFixed(3)})`);
          fg.addColorStop(1, `rgba(56, 189, 248, ${fillAlpha.toFixed(3)})`);
          ctx.fillStyle = fg;
          ctx.fill();
        }
      }
      ctx.restore();

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [width, height]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      style={{ width: `min(${width}px, 88vw)`, height }}
      className="pointer-events-none select-none"
    />
  );
});
