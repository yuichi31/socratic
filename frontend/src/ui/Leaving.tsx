// A box that fades out instead of vanishing when it is no longer needed: notices, the status line, hints.

import { useRef, type HTMLAttributes } from "react";
import { useLeaving } from "./motion";

export function Leaving(props: HTMLAttributes<HTMLDivElement> & { className: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLeaving(ref);
  return <div ref={ref} {...props} />;
}
