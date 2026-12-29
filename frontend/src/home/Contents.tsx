// The table of contents: every topic and skill tree, one line each, folders first and opened in place. What the
// pointer or the keyboard is on is shown beside it (Gallery.tsx). Folder names and moving things: folders.tsx.

import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Folder, ProjectSummary, SkillTreeData } from "../api";
import { IconChevronDown, IconFolder, IconMore, IconPencil, IconPlus, IconTrash } from "../components/Icons";
import { ago, plural } from "../study/text";
import { skillsHad } from "../tree/Drawing";
import { Menu } from "../ui/controls";
import { useHoverGlide } from "../ui/glide";
import { DRAGGED, DropZone } from "./folders";

/** A topic or a tree, as the list shows them. */
export type Item = { id: string; title: string; touched: string } & ({ topic: ProjectSummary; tree?: undefined } | { tree: SkillTreeData; topic?: undefined });

/** How much of it is known, in percent. */
export function known({ topic, tree }: Item): number {
  return tree ? Math.round((100 * skillsHad(tree)) / Math.max(1, tree.skills.length)) : topic.mastery_score ?? 0;
}

/** Where the student is in it. */
export function facts({ topic: p, tree: t }: Item): string {
  if (t) {
    const next = t.skills.find((s) => s.id === t.next_id);
    return t.fading ? `${plural(t.fading, "skill")} fading` : next ? `Next: ${next.name}` : `${skillsHad(t)} of ${t.skills.length} skills`;
  }
  if (p.building_total) return `${p.building_ready ?? 0} of ${p.building_total} slides drawn`;
  if (p.open_misconceptions) return `${plural(p.open_misconceptions, "thing")} to fix`;
  return p.last_slide_index >= p.total_slides - 1 && p.total_slides > 1 ? "Read to the end" : `Slide ${p.last_slide_index + 1} of ${p.total_slides}`;
}

const FOLDED = "socratic:folded";
function folded(): string[] {
  try { return JSON.parse(localStorage.getItem(FOLDED) ?? "[]"); } catch { return []; }
}

export interface Acts {
  open: (x: Item) => void; openFolder: (id: string) => void;
  rename: (x: Item) => void; move: (x: Item) => void; remove: (x: Item) => void;
  drop: (itemId: string, folderId: string) => void; newFolder?: (itemId?: string) => void;
  look: (x: Item) => void;
}

export function Contents({ label, items, folders = [], looking, empty, foot, acts }: {
  label: string;
  items: readonly Item[];
  /** Shown as folders, with what is in them. Without: a plain list. */
  folders?: readonly Folder[];
  looking: string | null;
  empty?: string;
  foot?: ReactNode;
  acts: Acts;
}) {
  const [closed, setClosed] = useState(folded);
  const list = useRef<HTMLUListElement>(null), glide = useHoverGlide(list, ".topic, .folder-line", ".topic.looking", looking);
  const fold = (id: string, shut: boolean) => setClosed((was) => {
    const next = shut ? [...new Set([...was, id])] : was.filter((x) => x !== id);
    try { localStorage.setItem(FOLDED, JSON.stringify(next)); } catch { /* it still folds for now */ }
    return next;
  });
  const within = new Set(folders.flatMap((f) => f.items)), loose = items.filter((x) => !within.has(x.id));
  const row = (x: Item, inside = false) => <Row key={x.id} item={x} inside={inside} looking={looking === x.id} acts={acts} />;

  const onKey = (e: KeyboardEvent<HTMLElement>) => {
    const from = (e.target as HTMLElement).closest<HTMLElement>("[data-line]");
    if (!from) return;
    const id = from.dataset.folder;
    if (id && (e.key === "ArrowRight" || e.key === "ArrowLeft")) { e.preventDefault(); fold(id, e.key === "ArrowLeft"); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const lines = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-line]")].filter((x) => !x.closest("[inert]")), to = lines.indexOf(from) + (e.key === "ArrowDown" ? 1 : -1);
    if (to < 0) document.querySelector<HTMLElement>(".ask textarea")?.focus();
    else lines[to]?.focus();
  };

  return (
    <section className="contents" aria-label={label} onKeyDown={onKey}>
      <div className="contents-head" aria-hidden="true"><div><span>{label}</span><span>Known</span><span>Where you are</span><span>Opened</span></div></div>
      <i className="glide" ref={glide.piece} aria-hidden="true" />
      <ul ref={list} {...glide.on}>
        {folders.map((f) => {
          const inside = items.filter((x) => f.items.includes(x.id)), shut = closed.includes(f.folder_id);
          return (
            <li key={f.folder_id} className={`folder f${f.color}`}>
              <DropZone className="folder-line" onDropped={(id) => acts.drop(id, f.folder_id)}>
                <button type="button" className="line" data-line data-folder={f.folder_id} title="Open the folder" onClick={() => acts.openFolder(f.folder_id)}><i /><strong>{f.name}</strong><span className="num">{f.items.length}</span></button>
                <button type="button" className="fold" aria-expanded={!shut} aria-label={`${shut ? "Show" : "Hide"} what is in ${f.name}`} onClick={() => fold(f.folder_id, !shut)}><IconChevronDown size={14} /></button>
              </DropZone>
              {inside.length > 0 && <div className="fold-in" {...(shut ? { inert: "" } : {})}><ul>{inside.map((x) => row(x, true))}</ul></div>}
            </li>
          );
        })}
        {loose.map((x) => row(x))}
        {empty && items.length === 0 && <li className="contents-empty">{empty}</li>}
        {acts.newFolder && (
          <li className="contents-foot">
            <DropZone className="new-line" onDropped={acts.newFolder}><button type="button" className="line" onClick={() => acts.newFolder!()}><IconPlus size={14} /> New folder</button></DropZone>
            {foot}
          </li>
        )}
      </ul>
    </section>
  );
}

function Row({ item: x, inside, looking, acts }: { item: Item; inside: boolean; looking: boolean; acts: Acts }) {
  const score = known(x);
  return (
    <li
      className={`topic${inside ? " inside" : ""}${looking ? " looking" : ""}`} data-item={x.id} draggable onPointerEnter={(e) => e.pointerType === "mouse" && acts.look(x)}
      onDragStart={(e) => { e.dataTransfer.setData(DRAGGED, x.id); e.dataTransfer.effectAllowed = "move"; }}
    >
      <button type="button" className="line topic-main" data-line onClick={() => acts.open(x)} onFocus={(e) => e.currentTarget.matches(":focus-visible") && acts.look(x)}>
        <strong>{x.title}</strong>
        <span className="topic-known num" aria-hidden="true">{score > 0 && `${score}%`}</span>
        <span className="topic-where">{x.tree && <span className="topic-kind">Tree</span>}{facts(x)}</span>
        <span className="topic-when">{ago(x.touched)}</span>
        {score > 0 && <span className="visually-hidden">, {score} percent known</span>}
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
}
