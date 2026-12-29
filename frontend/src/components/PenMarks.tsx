// The three marks an answer can get: a tick, a cross, and "nearly".

const PATHS = {
  tick: "M3 10.500L8 15.500L17 5",
  cross: "M4.500 4.500L15.500 15.500M15.500 4.500L4.500 15.500",
  nearly: "M3 12L7.500 8L12.500 12L17 8",
} as const;

export function PenMark({ kind, size = 18 }: { kind: keyof typeof PATHS; size?: number }) {
  return (
    <svg className={`pen-mark ${kind}`} viewBox="0 0 20 20" width={size} height={size} aria-hidden="true">
      <path pathLength={1} d={PATHS[kind]} />
    </svg>
  );
}
