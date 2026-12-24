// Marks made by hand: a tick, a cross, "nearly", and the ring around a chosen answer. They draw themselves.

const PATHS = {
  tick: "M3.2 11.4c1.6 1.5 2.9 3.3 4 5.4C9.700 11.600 12.900 6.900 17.200 3.100",
  cross: "M4.300 4.100c3.500 3.700 7.200 7.700 11.600 11.500M15.700 4.500C12.100 7.700 7.600 12.100 4.100 16.100",
  nearly: "M2.800 11.200c1.800-3.200 4.300-3.500 6.900-1.300 2.700 2.200 5 2 7.300-1.600",
} as const;

export function PenMark({ kind, size = 18 }: { kind: keyof typeof PATHS; size?: number }) {
  return (
    <svg className={`pen-mark ${kind}`} viewBox="0 0 20 20" width={size} height={size} aria-hidden="true">
      <path pathLength={1} d={PATHS[kind]} />
    </svg>
  );
}

/** Circles the number of the answer, the way you would on paper. */
export function PenRing() {
  return (
    <svg className="pen-ring" viewBox="0 0 40 36" aria-hidden="true">
      <path pathLength={1} d="M26.500 5.200C18.200 1.900 6.500 4.600 4.200 14.200 1.900 24.600 10.400 32.300 20.600 32 30.900 31.700 37 25.300 36 16.700 35.100 8.700 26.200 3.200 15.300 5.600" />
    </svg>
  );
}
