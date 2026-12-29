// Every action in one searchable list, with its key. It is what lets the screen itself stay quiet.

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useGlideTo } from "../ui/glide";
import { useLeaving } from "../ui/motion";

export interface Command {
  id: string;
  label: string;
  /** Key shown beside it, e.g. "N". */
  keys?: string;
  /** Other words people might type for it. */
  also?: string;
  run: () => void;
}

export function matchCommands(commands: readonly Command[], query: string): Command[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = (c: Command) => ` ${c.label} ${c.also ?? ""}`.toLowerCase();
  const startsWord = (c: Command) => words.every((w) => text(c).includes(` ${w}`));
  const found = commands.filter((c) => words.every((w) => text(c).includes(w)));
  return [...found.filter(startsWord), ...found.filter((c) => !startsWord(c))]; // "la" means Layout before Explain

}

export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const scrim = useRef<HTMLDivElement>(null);
  useLeaving(scrim);
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const found = useMemo(() => matchCommands(commands, query), [commands, query]);
  const glide = useGlideTo(list, "[aria-selected=true]", `${query}/${at}`);
  useEffect(() => setAt(0), [query]);
  useEffect(() => {
    list.current?.children[at]?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const run = (c: Command | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };

  return createPortal(
    <div ref={scrim} className="scrim palette-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Commands">
        <input
          autoFocus value={query} placeholder="What do you want to do?" aria-label="Search commands"
          role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={found[at] ? `cmd-${found[at].id}` : undefined}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              onClose();
            } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (found.length) setAt((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + found.length) % found.length);
            } else if (e.key === "Enter") {
              e.preventDefault();
              run(found[at]);
            }
          }}
        />
        <div className="palette-list">
          <i className="glide" ref={glide} aria-hidden="true" />
          <ul id="palette-list" role="listbox" ref={list}>
            {found.map((c, i) => (
              <li key={c.id} id={`cmd-${c.id}`} role="option" aria-selected={i === at} onMouseMove={() => setAt(i)} onClick={() => run(c)}>
                {c.label}
                {c.keys && <kbd>{c.keys}</kbd>}
              </li>
            ))}
            {found.length === 0 && <li className="muted">Nothing matches that.</li>}
          </ul>
        </div>
      </div>
    </div>,
    document.body,
  );
}
