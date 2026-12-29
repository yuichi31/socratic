// A number whose digits roll to their new place, like a counter. A screen reader hears the number.

import type { CSSProperties } from "react";

const DIGITS = "0123456789";

export function Rolling({ value, places = 3 }: { value: number; places?: number }) {
  const text = String(Math.round(value));
  return (
    <span className="rolling">
      <span className="visually-hidden">{text}</span>
      {Array.from({ length: places }, (_, k) => {
        const place = places - 1 - k, digit = text[text.length - 1 - place]; // counted from the right, so a place stays the same place
        return <span key={place} aria-hidden="true" className={digit === undefined ? "none" : ""} style={{ "--digit": Number(digit ?? 0), "--place": place } as CSSProperties}><i>{DIGITS.split("").map((d) => <b key={d}>{d}</b>)}</i></span>;
      })}
    </span>
  );
}
