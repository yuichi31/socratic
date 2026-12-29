import type { StudyLayout } from "./schema";

/** A small drawing of a layout, for choosing between them. The marked line is the open question. */
export function LayoutSketch({ layout, quizzes = false }: { layout: StudyLayout; quizzes?: boolean }) {
  const lines = (x: number, y: number, widths: number[]) =>
    widths.map((w, i) => <rect key={`${x}:${y + i}`} x={x} y={y + i * 5} width={w} height={2} rx={1} className="sk-line" />);
  const card = (x: number, y: number, w: number) => (
    <g>
      <rect x={x} y={y} width={w} height={13} rx={2} className="sk-card" />
      <circle cx={x + 4} cy={y + 4.5} r={1.4} className="sk-pen" />
      <circle cx={x + 4} cy={y + 9} r={1.4} className="sk-line" />
      <rect x={x + 8} y={y + 3.5} width={w - 14} height={2} rx={1} className="sk-line" />
      <rect x={x + 8} y={y + 8} width={w - 18} height={2} rx={1} className="sk-line" />
    </g>
  );
  return (
    <svg className="sketch" viewBox="0 0 84 54" width={84} height={54} aria-hidden="true">
      <rect x="0.5" y="0.5" width="83" height="53" rx="4" className="sk-page" />
      {layout === "split" && (
        <>
          <rect x="5" y="9" width="44" height="28" rx="2" className="sk-slide" />
          {lines(9, 15, [26, 20, 30])}
          {lines(54, 9, [24, 20])}
          <rect x="54" y="20" width="22" height="4" className="sk-mark" />
          {quizzes ? card(54, 29, 25) : lines(54, 30, [20, 24])}
        </>
      )}
      {layout === "chat" && (
        <>
          <rect x="21" y="4" width="42" height="17" rx="2" className="sk-slide" />
          {lines(21, 25, [38])}
          <rect x="21" y="29.5" width="28" height="4" className="sk-mark" />
          {quizzes ? card(21, 37, 42) : lines(21, 38, [36, 30])}
        </>
      )}
      {layout === "slides" && (
        <>
          <rect x="5" y="5" width="50" height="29" rx="2" className="sk-slide" />
          {lines(10, 12, [30, 22, 34])}
          <rect x="5" y="39.5" width="36" height="4" className="sk-mark" />
          <path d="M62 34v-14l4-9h7l5 8v15z" className="sk-card" />
        </>
      )}
    </svg>
  );
}
