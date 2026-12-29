// Folders: a place to drop things, moving things in, and having loose topics sorted. Their lines in the list are in Contents.tsx.

import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { api, type Folder, type Pile } from "../api";
import { IconFolder, IconPlus, IconX } from "../components/Icons";
import { Dialog } from "../ui/controls";

export const DRAGGED = "application/x-socratic-item";
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** A place that topics can be dropped on. */
export function DropZone({ className, onDropped, children }: { className: string; onDropped: (itemId: string) => void; children: ReactNode }) {
  const [over, setOver] = useState(0); // children fire enter and leave too, so they are counted
  const mine = (e: DragEvent) => e.dataTransfer.types.includes(DRAGGED);
  return (
    <div
      className={`${className}${over > 0 ? " over" : ""}`}
      onDragEnter={(e) => mine(e) && setOver((n) => n + 1)} onDragLeave={(e) => mine(e) && setOver((n) => n - 1)} onDragOver={(e) => { if (mine(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } }}
      onDrop={(e) => { if (!mine(e)) return; e.preventDefault(); e.stopPropagation(); setOver(0); onDropped(e.dataTransfer.getData(DRAGGED)); }}
    >
      {children}
    </div>
  );
}

/** Which folder something goes in. Typing a name makes a new one. */
export function MoveTo({ itemId, title, folders, onFolders, onClose }: { itemId: string; title: string; folders: readonly Folder[]; onFolders: (folders: Folder[]) => void; onClose: () => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const now = folders.find((f) => f.items.includes(itemId));
  const run = (what: Promise<Folder[]>) => void what.then((f) => { onFolders(f); onClose(); }).catch((e) => setError(message(e)));
  return (
    <Dialog title={`Move “${title}”`} onClose={onClose}>
      <ul className="move-list">
        {folders.map((f, i) => (
          <li key={f.folder_id}><button type="button" className={`f${f.color}`} aria-pressed={f === now} data-autofocus={i === 0 ? "" : undefined} onClick={() => (f === now ? onClose() : run(api.moveTo([itemId], f.folder_id)))}><IconFolder size={18} /> {f.name}{f === now && <span className="muted">It's here</span>}</button></li>
        ))}
        {now && <li><button type="button" onClick={() => run(api.moveTo([itemId], null))}><IconX size={18} /> Take it out of {now.name}</button></li>}
      </ul>
      <form className="tree-add" onSubmit={(e) => { e.preventDefault(); if (name.trim()) run(api.makeFolder(name.trim(), [itemId])); }}>
        <IconPlus size={16} />
        <input value={name} maxLength={40} data-autofocus={folders.length ? undefined : ""} placeholder="New folder" aria-label="Name of a new folder" onChange={(e) => setName(e.target.value)} />
        {name.trim() && <button type="submit" className="btn primary">Make it</button>}
      </form>
      {error && <p className="error-text" role="alert">{error}</p>}
    </Dialog>
  );
}

/** A proposal for the loose topics. Names can be changed and topics left out before anything moves. */
export function SortThem({ titles, onFolders, onClose }: { titles: ReadonlyMap<string, string>; onFolders: (folders: Folder[]) => void; onClose: () => void }) {
  const [piles, setPiles] = useState<Pile[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(false);
  const ask = () => { setError(null); api.proposeFolders().then(setPiles).catch((e) => setError(message(e))); };
  useEffect(() => {
    if (asked.current) return; // StrictMode mounts twice; ask once
    asked.current = true;
    ask();
  }, []);
  const change = (i: number, to: Partial<Pile>) => setPiles((all) => all!.map((p, n) => (n === i ? { ...p, ...to } : p)));
  const kept = piles?.filter((p) => p.items.length > 0 && p.name.trim()) ?? [];
  return (
    <Dialog title="Sort into folders" onClose={onClose}>
      {error ? <><p className="error-text" role="alert">{error}</p>{!piles && <button type="button" className="btn" onClick={ask}>Try again</button>}</>
        : !piles ? <p role="status"><span className="spinner" /> Looking through your topics</p>
        : piles.length === 0 ? <p>Everything is in a folder already.</p> : (
          <div className="piles">
            {piles.map((p, i) => p.items.length > 0 && (
              <section key={i}>
                {p.folder_id ? <h3><IconFolder size={17} /> {p.name}</h3> : <label><IconPlus size={17} /><input value={p.name} maxLength={40} aria-label="Name of the new folder" onChange={(e) => change(i, { name: e.target.value })} /></label>}
                <ul>{p.items.map((id) => <li key={id}>{titles.get(id) ?? id}<button type="button" className="icon-btn" aria-label={`Leave out ${titles.get(id)}`} title="Leave it where it is" onClick={() => change(i, { items: p.items.filter((x) => x !== id) })}><IconX size={14} /></button></li>)}</ul>
              </section>
            ))}
          </div>
        )}
      {piles && piles.length > 0 && (
        <div className="dialog-actions">
          <button type="button" className="btn quiet" onClick={onClose}>Leave it</button>
          <button type="button" className="btn primary" disabled={!kept.length || busy} onClick={() => { setBusy(true); void api.sortIntoFolders(kept).then((f) => { onFolders(f); onClose(); }).catch((e) => { setError(message(e)); setBusy(false); }); }}>Move them</button>
        </div>
      )}
    </Dialog>
  );
}
