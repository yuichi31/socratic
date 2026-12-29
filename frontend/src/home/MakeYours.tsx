// Make it yours: on home, in place of the question. The statue and the topics stay where they are and change as you pick.

import { useEffect, useRef } from "react";
import { RoomChoices } from "../settings/RoomChoices";

export function MakeYours({ onDone, onSettings }: { onDone: () => void; onSettings: () => void }) {
  const done = useRef(onDone), title = useRef<HTMLHeadingElement>(null);
  done.current = onDone;
  useEffect(() => {
    title.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) done.current(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="home-left yours">
      <h1 ref={title} tabIndex={-1}>Make it yours</h1>
      <RoomChoices />
      <div className="yours-foot">
        <button type="button" className="btn primary" onClick={onDone}>Done</button>
        <button type="button" className="link" onClick={onSettings}>All settings</button>
      </div>
    </div>
  );
}

