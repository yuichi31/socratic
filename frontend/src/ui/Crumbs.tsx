// The path at the start of a bar: the place you came from, which is also the way back, and where you are.

import type { ReactNode } from "react";
import { IconArrowLeft } from "../components/Icons";

export function Crumbs({ from = "Socratic", says, onBack, className = "", children }: {
  /** The place it leads back to. On a phone an arrow stands for it. */
  from?: string;
  /** The same in words: "your topics". */
  says: string;
  onBack: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <nav className={`crumbs ${className}`} aria-label="Where you are">
      <span className="crumb-back">
        <button type="button" aria-label={`${from}: back to ${says}`} title={`Back to ${says}`} onClick={onBack}><span>{from}</span><IconArrowLeft size={18} /></button>
      </span>
      {children}
    </nav>
  );
}
