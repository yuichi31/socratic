// Your topics as the sculptures they are: a row on the floor of the room, folder by folder, with a label at the foot of
// each. Here are only the labels and the places (data-stands); the room puts the stone there. The same acts as the list.

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import type { Folder } from "../api";
import { IconFolder, IconMore, IconPencil, IconPlus, IconTrash } from "../components/Icons";
import { Menu } from "../ui/controls";
import { facts, known, type Acts, type Item } from "./Contents";
import { DRAGGED, DropZone } from "./folders";

export function Shelf({ items, folders, homeOf, acts, foot, empty, onOver }: {
  items: readonly Item[];
  /** Shown as a way to them, and as what may be dropped on. */
  folders: readonly Folder[];
  homeOf: ReadonlyMap<string, Folder>;
  acts: Acts; foot?: ReactNode; empty?: string;
  onOver: (id: string | null) => void;
}) {
  const row = useRef<HTMLUListElement>(null), order = (x: Item) => { const f = homeOf.get(x.id); return f ? items.findIndex((y) => homeOf.get(y.id) === f) : items.indexOf(x); };
  const line = [...items].sort((a, b) => order(a) - order(b) || items.indexOf(a) - items.indexOf(b)); // what is in one folder stands together, the latest first
  useEffect(() => { // a wheel turns only one way, and there is nothing to scroll up or down here
    const el = row.current;
    if (!el) return;
    const roll = (e: WheelEvent) => { if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || el.scrollWidth <= el.clientWidth) return; e.preventDefault(); el.scrollLeft += e.deltaY; };
    el.addEventListener("wheel", roll, { passive: false });
    return () => el.removeEventListener("wheel", roll);
  }, []);
  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key], from = (e.target as HTMLElement).closest<HTMLElement>("[data-line]");
    if (e.key === "ArrowUp" && from) { e.preventDefault(); document.querySelector<HTMLElement>(".ask textarea")?.focus(); }
    if (!by || !from) return;
    e.preventDefault();
    const lines = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-line]")];
    lines[lines.indexOf(from) + by]?.focus();
  };
  return (
    <section className="shelf" aria-label="Your topics" onKeyDown={onKey} onPointerLeave={() => onOver(null)}>
      <div className="shelf-folders">
        {folders.map((f) => <DropZone key={f.folder_id} className={`shelf-folder f${f.color}`} onDropped={(id) => acts.drop(id, f.folder_id)}><button type="button" className="btn quiet" title="Open the folder" onClick={() => acts.openFolder(f.folder_id)}><i />{f.name}</button></DropZone>)}
        {acts.newFolder && <DropZone className="shelf-folder" onDropped={acts.newFolder}><button type="button" className="btn quiet" onClick={() => acts.newFolder!()}><IconPlus size={14} /> Folder</button></DropZone>}
        {foot}
      </div>
      {empty && !items.length && <p className="shelf-empty">{empty}</p>}
      <ul ref={row}>
        {line.map((x) => {
          const score = known(x);
          return (
            <li key={x.id} data-item={x.id} draggable onPointerEnter={(e) => { if (e.pointerType === "mouse") { onOver(x.id); acts.look(x); } }}
              onDragStart={(e) => { e.dataTransfer.setData(DRAGGED, x.id); e.dataTransfer.effectAllowed = "move"; }}
            >
              <button type="button" className="topic-main" data-line onClick={() => acts.open(x)} onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) onOver(x.id); e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" }); }}>
                <span className="stand" data-stands={x.id} aria-hidden="true" />
                <strong>{x.title}</strong>
                <span className="shelf-facts">{score > 0 && <b className="num">{score}%</b>}{facts(x)}</span>
              </button>
              <Menu label={`More for ${x.title}`} icon={<IconMore size={16} />}>
                {(close) => (
                  <>
                    <button type="button" role="menuitem" className="menu-item" onClick={() => { close(); acts.rename(x); }}><IconPencil size={16} /> Rename</button>
                    <button type="button" role="menuitem" className="menu-item" onClick={() => { close(); acts.move(x); }}><IconFolder size={16} /> Move to a folder</button>
                    <button type="button" role="menuitem" className="menu-item danger" onClick={() => { close(); acts.remove(x); }}><IconTrash size={16} /> Delete</button>
                  </>
                )}
              </Menu>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
