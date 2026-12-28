import { memo, useEffect, useRef } from "react";
import { View } from "react-native";
import Svg, { Defs, LinearGradient, Path, RadialGradient, Rect, Stop } from "react-native-svg";

import type { UzbekVoicePhase } from "./uzbekVoiceApi";

interface WaveTarget {
  idleAmp: number;
  baseSpeed: number;
  thinking: number;
  dim: number;
}

function targetForState(phase: UzbekVoicePhase, micOff: boolean, paused: boolean): WaveTarget {
  if (paused) {
    return { idleAmp: 0.025, baseSpeed: 0.25, thinking: 0, dim: 1 };
  }
  if (phase === "speaking") {
    return { idleAmp: 0.035, baseSpeed: 0.58, thinking: 0, dim: 0 };
  }
  if (micOff) {
    return { idleAmp: 0.025, baseSpeed: 0.25, thinking: 0, dim: 1 };
  }
  switch (phase) {
    case "hearing":
      return { idleAmp: 0.045, baseSpeed: 0.68, thinking: 0, dim: 0 };
    case "transcribing":
    case "thinking":
      return { idleAmp: 0.145, baseSpeed: 1.48, thinking: 1, dim: 0 };
    default:
      return { idleAmp: 0.038, baseSpeed: 0.44, thinking: 0, dim: 0 };
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

interface StrandSpec {
  readonly id: string;
  readonly ampScale: number;
  readonly freq: number;
  readonly speed: number;
  readonly width: number;
  readonly activeRgba: readonly [number, number, number, number];
  readonly dimRgba: readonly [number, number, number, number];
}

const STRANDS: readonly StrandSpec[] = [
  {
    id: "cyan",
    ampScale: 1.0,
    freq: 1.85,
    speed: 1.45,
    width: 2.6,
    activeRgba: [56, 189, 248, 0.58],
    dimRgba: [148, 163, 184, 0.34],
  },
  {
    id: "indigo",
    ampScale: 0.82,
    freq: 2.55,
    speed: -1.18,
    width: 2.2,
    activeRgba: [129, 140, 248, 0.62],
    dimRgba: [148, 163, 184, 0.26],
  },
  {
    id: "frost",
    ampScale: 0.66,
    freq: 3.25,
    speed: 2.05,
    width: 1.8,
    activeRgba: [165, 243, 252, 0.74],
    dimRgba: [203, 213, 225, 0.28],
  },
  {
    id: "core",
    ampScale: 0.48,
    freq: 1.4,
    speed: -1.75,
    width: 1.7,
    activeRgba: [248, 250, 252, 0.92],
    dimRgba: [226, 232, 240, 0.36],
  },
];

const STEPS = 56;
const SIN_ENV: readonly number[] = Array.from({ length: STEPS + 1 }, (_, i) => {
  const u = i / STEPS;
  return Math.pow(Math.sin(u * Math.PI), 1.85);
});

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

function buildStrandPath(
  width: number,
  cy: number,
  pad: number,
  maxH: number,
  phase: number,
  strand: StrandSpec,
  strandIndex: number,
): string {
  const span = width - pad * 2;
  let d = "";
  for (let i = 0; i <= STEPS; i++) {
    const u = i / STEPS;
    const x = pad + u * span;
    const env = SIN_ENV[i] ?? 0;
    const wave =
      Math.sin(u * Math.PI * 2 * strand.freq + phase * strand.speed + strandIndex * 1.1) * 0.64 +
      Math.sin(u * Math.PI * 4 * strand.freq - phase * strand.speed * 0.68 + strandIndex * 2.3) *
        0.36;
    const y = cy + wave * maxH * strand.ampScale * env;
    d += `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  return d;
}

interface NativePathHandle {
  setNativeProps?: (props: Record<string, unknown>) => void;
}

/**
 * 60fps native SVG Aurora Wave reacting live to microphone and TTS playback levels.
 * Mutates SVG path strings via native props to keep React renders at zero during animation.
 */
export const UzbekAuroraWave = memo(function UzbekAuroraWave(props: {
  readonly phase: UzbekVoicePhase;
  readonly levelRef: { readonly current: number };
  readonly micOff: boolean;
  readonly paused: boolean;
  readonly width: number;
  readonly height?: number;
}) {
  const width = Math.max(240, Math.round(props.width));
  const height = props.height ?? 210;
  const cy = height / 2;
  const pad = width * 0.04;

  const liveRef = useRef(props);
  liveRef.current = props;

  const pathRefs = useRef<Array<NativePathHandle | null>>([null, null, null, null]);
  const fillRef = useRef<NativePathHandle | null>(null);
  const glowRef = useRef<NativePathHandle | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives 60fps Aurora Wave SVG animation lifecycle
  useEffect(() => {
    const cur = { amp: 0.038, speed: 0.44, dim: 0, phase: 0 };
    let rafId = 0;
    let lastTs = performance.now();

    const frame = (now: number) => {
      const dt = Math.min(Math.max((now - lastTs) / 1000, 0.001), 0.05);
      lastTs = now;
      const p = liveRef.current;
      const target = targetForState(p.phase, p.micOff, p.paused);
      const allowAudio =
        !p.paused &&
        (p.phase === "speaking" ||
          (!p.micOff && (p.phase === "listening" || p.phase === "hearing")));
      const audioLevel = allowAudio ? Math.min(1, Math.max(0, p.levelRef.current)) : 0;
      const thinkRipple = target.thinking * (0.048 * Math.sin(cur.phase * 2.8) + 0.048);
      const targetAmp = Math.min(1, target.idleAmp + audioLevel * 0.94 + thinkRipple);
      const targetSpeed = target.baseSpeed + audioLevel * 2.25;

      const ampRate = targetAmp > cur.amp ? Math.min(1, dt * 24) : Math.min(1, dt * 9.5);
      const smooth = Math.min(1, dt * 7);
      cur.amp = lerp(cur.amp, targetAmp, ampRate);
      cur.speed = lerp(cur.speed, targetSpeed, Math.min(1, dt * 10));
      cur.dim = lerp(cur.dim, target.dim, smooth);
      cur.phase += dt * cur.speed;

      const maxH = height * (0.025 + cur.amp * 0.41);

      for (let s = 0; s < STRANDS.length; s++) {
        const strand = STRANDS[s];
        const node = pathRefs.current[s];
        if (!strand || !node?.setNativeProps) continue;
        const d = buildStrandPath(width, cy, pad, maxH, cur.phase, strand, s);
        const stroke = blendRgba(strand.activeRgba, strand.dimRgba, cur.dim);
        node.setNativeProps({ d, stroke });

        if (s === 0 && fillRef.current?.setNativeProps) {
          const fillOpacity = cur.dim < 0.92 ? (1 - cur.dim) * (0.12 + cur.amp * 0.09) : 0;
          const closed = `${d} L${(width - pad).toFixed(1)} ${cy.toFixed(1)} L${pad.toFixed(1)} ${cy.toFixed(1)} Z`;
          fillRef.current.setNativeProps({ d: closed, fillOpacity });
        }
      }

      if (glowRef.current?.setNativeProps) {
        const glowOpacity = cur.dim < 0.95 ? (1 - cur.dim) * (0.14 + cur.amp * 0.16) : 0;
        glowRef.current.setNativeProps({ fillOpacity: glowOpacity });
      }

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [width, height, cy, pad]);

  const initialLine = `M${pad} ${cy} L${width - pad} ${cy}`;

  return (
    <View pointerEvents="none" style={{ width, height }}>
      <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
        <Defs>
          <RadialGradient id="uzAuroraGlow" cx="50%" cy="50%" rx="44%" ry="46%">
            <Stop offset="0%" stopColor="#38BDF8" stopOpacity={0.9} />
            <Stop offset="55%" stopColor="#818CF8" stopOpacity={0.42} />
            <Stop offset="100%" stopColor="#38BDF8" stopOpacity={0} />
          </RadialGradient>
          <LinearGradient id="uzAuroraRibbon" x1="0%" y1="0%" x2="0%" y2="100%">
            <Stop offset="0%" stopColor="#38BDF8" stopOpacity={1} />
            <Stop offset="50%" stopColor="#818CF8" stopOpacity={0.3} />
            <Stop offset="100%" stopColor="#38BDF8" stopOpacity={1} />
          </LinearGradient>
        </Defs>

        <Rect
          ref={(node) => {
            glowRef.current = node as unknown as NativePathHandle | null;
          }}
          x={0}
          y={0}
          width={width}
          height={height}
          fill="url(#uzAuroraGlow)"
          fillOpacity={0.14}
        />

        <Path
          ref={(node) => {
            fillRef.current = node as unknown as NativePathHandle | null;
          }}
          d={`${initialLine} Z`}
          fill="url(#uzAuroraRibbon)"
          fillOpacity={0.1}
        />

        {STRANDS.map((strand, index) => (
          <Path
            key={strand.id}
            ref={(node) => {
              pathRefs.current[index] = node as unknown as NativePathHandle | null;
            }}
            d={initialLine}
            fill="none"
            stroke={blendRgba(strand.activeRgba, strand.dimRgba, 0)}
            strokeWidth={strand.width}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </Svg>
    </View>
  );
});
