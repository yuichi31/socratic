// Your topics in a row on the floor of the room, with a label at the foot of each: as the sculptures they are, folder by
// folder (here are only the labels and the places, data-stands; the room puts the stone there), or as files, which need
// no room (files.tsx). The same acts as the list.

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import type { Folder } from "../api";
import { IconPlus } from "../components/Icons";
import { facts, known, type Acts, type Item } from "./Contents";
import { FilePicture, FolderTile } from "./files";
import { DRAGGED, DropZone } from "./folders";
import { ItemMenu } from "./ItemMenu";

export function Shelf({ files, items, folders, homeOf, acts, foot, empty, onOver }: {
  /** As files rather than sculptures. */
  files: boolean;
  items: readonly Item[];
  /** Shown as a way to them, and as what may be dropped on. */
  folders: readonly Folder[];
  homeOf: ReadonlyMap<string, Folder>;
  acts: Acts; foot?: ReactNode; empty?: string;
  /** What the pointer is on. */
  onOver: (id: string | null) => void;
}) {
  const row = useRef<HTMLUListElement>(null), order = (x: Item) => { const f = homeOf.get(x.id); return f ? items.findIndex((y) => homeOf.get(y.id) === f) : items.indexOf(x); };
  const line = [...(files && folders.length ? items.filter((x) => !homeOf.has(x.id)) : items)].sort((a, b) => order(a) - order(b) || items.indexOf(a) - items.indexOf(b)); // what is in one folder stands together, the latest first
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
    <section className={files ? "shelf files" : "shelf"} aria-label="Your topics" onKeyDown={onKey} onPointerLeave={() => onOver(null)}>
      <div className="shelf-folders">
        {!files && folders.map((f) => <DropZone key={f.folder_id} className={`shelf-folder f${f.color}`} onDropped={(id) => acts.drop(id, f.folder_id)}><button type="button" className="btn quiet" title="Open the folder" onClick={() => acts.openFolder(f.folder_id)}><i />{f.name}</button></DropZone>)}
        {acts.newFolder && <DropZone className="shelf-folder" onDropped={acts.newFolder}><button type="button" className="btn quiet" onClick={() => acts.newFolder!()}><IconPlus size={14} /> Folder</button></DropZone>}
        {foot}
      </div>
      {empty && !items.length && <p className="shelf-empty">{empty}</p>}
      <ul ref={row}>
        {files && folders.map((f) => <FolderTile key={f.folder_id} folder={f} items={items.filter((x) => homeOf.get(x.id) === f)} onOpen={() => acts.openFolder(f.folder_id)} onDropped={(id) => acts.drop(id, f.folder_id)} />)}
        {line.map((x) => {
          const score = known(x);
          return (
            <li key={x.id} className={files ? "file" : undefined} data-item={x.id} draggable onPointerEnter={(e) => { if (e.pointerType === "mouse") { onOver(x.id); acts.look(x); } }}
              onDragStart={(e) => { e.dataTransfer.setData(DRAGGED, x.id); e.dataTransfer.effectAllowed = "move"; }}
            >
              <button type="button" className="topic-main" data-line onClick={() => acts.open(x)} onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) onOver(x.id); e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" }); }}>
                {files ? <FilePicture item={x} /> : <span className="stand" data-stands={x.id} aria-hidden="true" />}
                <strong>{x.title}</strong>
                <span className="shelf-facts">{score > 0 && <b className="num">{score}%</b>}{facts(x)}</span>
              </button>
              <ItemMenu item={x} acts={acts} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
