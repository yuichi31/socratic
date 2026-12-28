// Home: one question, and what is already started: topics and skill trees, loose or in folders. A folder is the same
// screen with only its own things on it.

import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { api, type Folder, type Health, type ProjectSummary, type SkillTreeData } from "../api";
import {
  IconArrowLeft, IconArrowUp, IconCards, IconChevronDown, IconFilePlus, IconFolder, IconMap, IconMore, IconPaperclip, IconPencil, IconSearch, IconSettings, IconTrash, IconTree, IconUpload, IconX,
} from "../components/Icons";
import { ReviewSession } from "../components/ReviewSession";
import { hasThumbnail } from "../progressive";
import { useSettings } from "../settings/SettingsContext";
import { plural, topicTitle } from "../study/text";
import { skillsHad, TreeThumb } from "../tree/Drawing";
import { Planting } from "../tree/Planting";
import { NameIt } from "../tree/SkillPanel";
import { Choice, Dialog, Menu } from "../ui/controls";
import { moveTo } from "../ui/motion";
import { DRAGGED, FolderRow, MoveTo, SortThem } from "./folders";
import { DEPTH_OPTIONS, Intake, LENGTHS, type Topic } from "./Intake";
import { useLectureBuild } from "./useLectureBuild";

const SLIDES = /\.(pdf|pptx|ppt|odp)$/i;
const NOTES = /\.(md|markdown|txt)$/i;
const SEARCH_FROM = 7; // topics before a search box is worth its space
const SORT_FROM = 3; // loose things before sorting them is worth offering
const COLORS = ["Blue", "Ochre", "Sage", "Rose", "Violet", "Brick"];
const EXAMPLES = [
  "Why bond prices fall when rates rise",
  "How a transformer's KV cache works",
  "Why gradient descent sometimes diverges",
];

/** A topic or a tree, as the list shows them. */
type Item = { id: string; title: string; touched: string } & ({ topic: ProjectSummary; tree?: undefined } | { tree: SkillTreeData; topic?: undefined });

interface Props {
  /** The folder that is open. */
  folderId: string | null;
  onFolder: (id: string | null) => void;
  health: Health | null;
  settingsOpen: boolean;
  onOpenSettings: (open: boolean) => void;
  onOpen: (projectId: string) => void;
  onMap: (folderId?: string) => void;
  onTree: (treeId: string) => void;
  /** Something to say on arrival. */
  notice: string | null;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function Home({ folderId, onFolder, health, settingsOpen, onOpenSettings, onOpen, onMap, onTree, notice }: Props) {
  const { settings, update } = useSettings();
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [due, setDue] = useState(0);
  const [prompt, setPrompt] = useState("");
  const [notes, setNotes] = useState<string | null>(null); // null: the notes box is closed
  const [noteTitle, setNoteTitle] = useState("");
  const [topic, setTopic] = useState<Topic | null>(null); // set: the conversation about it is on screen
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [renaming, setRenaming] = useState<Item | null>(null);
  const [deleting, setDeleting] = useState<Item | null>(null);
  const [moving, setMoving] = useState<Item | null>(null);
  const [folderDialog, setFolderDialog] = useState<{ kind: "new"; itemId?: string } | { kind: "rename" | "delete" | "sort" } | null>(null);
  const [trees, setTrees] = useState<SkillTreeData[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [asTree, setAsTree] = useState(false); // what is typed is a goal to plan, not one lecture
  const [planting, setPlanting] = useState<string | null>(null);
  const build = useLectureBuild();
  const slidesInput = useRef<HTMLInputElement>(null);
  const canBuild = health === null || health.llm_configured;

  const loadProjects = () => api.listProjects().then(setProjects).catch((e) => { setProjects([]); setError(message(e)); });
  const loadDue = () => api.reviewSummary().then((s) => setDue(s.due_total)).catch(() => setDue(0));
  const loadTrees = () => api.trees().then(setTrees).catch(() => undefined);
  const loadFolders = () => api.folders().then(setFolders).catch(() => undefined);
  useEffect(() => {
    void loadProjects();
    void loadDue();
    void loadTrees();
    void loadFolders();
  }, []);
  const inFolders = (what: Promise<Folder[]>) => void what.then(setFolders).catch((e) => setError(message(e)));
  useEffect(() => {
    if (!settingsOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onOpenSettings(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [settingsOpen, onOpenSettings]);

  const upload = async (files: File[]) => {
    if (!files.length) return;
    setUploading(true);
    setError(null);
    try {
      onOpen((await api.uploadProject(files, undefined, folderId)).project_id);
    } catch (err) {
      setError(message(err));
      setUploading(false);
    }
  };
  const addNotes = async (files: File[]) => {
    const texts = await Promise.all(files.map((f) => f.text()));
    setNotes((old) => [old?.trim(), ...texts.map((t) => t.trim())].filter(Boolean).join("\n\n"));
    if (!noteTitle) setNoteTitle(files[0].name.replace(NOTES, "").replace(/[_-]+/g, " ").trim());
  };
  const take = (files: File[]) => {
    const slides = files.filter((f) => SLIDES.test(f.name));
    const texts = files.filter((f) => NOTES.test(f.name));
    if (texts.length) void addNotes(texts);
    if (slides.length) void upload(slides);
    if (!slides.length && !texts.length) setError("Use a PDF, PowerPoint, .md or .txt file.");
  };
  const onPick = (e: ChangeEvent<HTMLInputElement>) => {
    take(Array.from(e.target.files ?? []));
    e.target.value = "";
  };

  const ready = Boolean(prompt.trim() || notes?.trim()) && canBuild && !uploading;
  const wantsTree = asTree && settings.tools.skillTrees;
  const begin = () => ready && moveTo("step", () => wantsTree ? setPlanting(prompt.trim()) : setTopic({ prompt: prompt.trim(), notes: notes?.trim() ?? "", title: noteTitle.trim(), folderId }));

  if (planting) return <Planting goal={planting} folderId={folderId} onBack={() => moveTo("home", () => setPlanting(null))} onReady={onTree} />;
  if (topic || build.running) {
    return (
      <Intake
        topic={topic ?? { prompt: "", notes: "", title: build.plan?.title ?? "Your lecture" }} ask={topic !== null && settings.tutor.askFirst} build={build}
        onBack={() => { moveTo("home", () => { setTopic(null); build.reset(); }); void loadProjects(); }} onOpen={onOpen}
      />
    );
  }

  const items: Item[] = [
    ...(projects ?? []).map((p) => ({ id: p.project_id, title: topicTitle(p.title), touched: p.touched_at ?? "", topic: p })),
    ...(settings.tools.skillTrees ? trees : []).map((t) => ({ id: t.tree_id, title: t.title, touched: t.touched_at ?? "", tree: t })),
  ].sort((a, b) => b.touched.localeCompare(a.touched));
  const folder = folders.find((f) => f.folder_id === folderId) ?? null, home = new Map(folders.flatMap((f) => f.items.map((id) => [id, f] as const)));
  const wanted = query.trim().toLowerCase(), found = wanted ? items.filter((x) => x.title.toLowerCase().includes(wanted)) : null;
  const here = folder ? items.filter((x) => home.get(x.id) === folder) : items.filter((x) => !home.has(x.id));
  const latest = !folder && items.length > 0 && home.has(items[0].id) ? items[0] : null; // in a folder, but one step away
  const list = found ?? here;
  const rows = (of: Item[], tags = false) => of.map((x) => (
    <Row key={x.id} item={x} folder={tags ? home.get(x.id) : undefined} onOpen={() => (x.tree ? onTree(x.id) : onOpen(x.id))} onRename={() => setRenaming(x)} onMove={() => setMoving(x)} onDelete={() => setDeleting(x)} />
  ));
  const lengthLabel = LENGTHS.find((l) => l.id === settings.lecture.length)?.label ?? "";
  const depthLabel = DEPTH_OPTIONS.find((d) => d.id === settings.lecture.depth)?.label.toLowerCase() ?? "";

  return (
    <div
      className="home" onDragOver={(e) => { if (!e.dataTransfer.types.includes("Files")) return; e.preventDefault(); setDragging(true); }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
      onDrop={(e: DragEvent) => { if (!e.dataTransfer.types.includes("Files")) return; e.preventDefault(); setDragging(false); take(Array.from(e.dataTransfer.files)); }}
    >
      <header className="home-head">
        {folder ? <button type="button" className="btn quiet" onClick={() => onFolder(null)}><IconArrowLeft size={18} /> All topics</button> : <span className="wordmark">Socratic</span>}
        <span className="spacer" />
        {items.length >= SEARCH_FROM && <label className="search"><IconSearch size={16} /><input type="search" value={query} placeholder="Find a topic" aria-label="Find a topic" onChange={(e) => setQuery(e.target.value)} /></label>}
        {settings.tools.reviewCards && due > 0 && (
          <button type="button" className="btn quiet" onClick={() => setReviewing(true)}><IconCards size={18} /> {plural(due, "card")}<span className={folder ? "roomy" : undefined}> to review</span></button>
        )}
        {(projects?.length ?? 0) > 0 && <button type="button" className="btn quiet" onClick={() => onMap(folder?.folder_id)} aria-label="What you know"><IconMap size={18} /> <span className="roomy">What you know</span></button>}
        <button type="button" className="icon-btn" aria-label="Settings" title="Settings" aria-pressed={settingsOpen} onClick={() => onOpenSettings(!settingsOpen)}><IconSettings size={18} /></button>
      </header>

      <main className="home-main">
        {folder ? (
          <div className={`folder-title f${folder.color}`}>
            <h1><IconFolder size={30} /> {folder.name}</h1>
            <Menu label={`More for ${folder.name}`} icon={<IconMore size={20} />}>
              {(close) => (
                <>
                  <div className="swatches" role="group" aria-label="Colour">
                    {COLORS.map((name, c) => <button key={name} type="button" className={`f${c}`} aria-label={name} title={name} aria-pressed={folder.color === c} onClick={() => inFolders(api.changeFolder(folder.folder_id, { color: c }))} />)}
                  </div>
                  <button type="button" role="menuitem" className="menu-item" onClick={() => { close(); setFolderDialog({ kind: "rename" }); }}><IconPencil size={16} /> Rename</button>
                  <button type="button" role="menuitem" className="menu-item danger" onClick={() => { close(); setFolderDialog({ kind: "delete" }); }}><IconTrash size={16} /> Delete the folder</button>
                </>
              )}
            </Menu>
          </div>
        ) : <h1>What do you want to understand?</h1>}
        <form className="ask" onSubmit={(e) => { e.preventDefault(); begin(); }}>
          <textarea
            autoFocus rows={2} value={prompt} aria-label="What do you want to understand?" placeholder={wantsTree ? "Something you want to be able to do" : folder ? `Something new in ${folder.name}` : "A topic, a question, or something that never quite made sense"}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                begin();
              }
            }}
          />
          {notes !== null && (
            <div className="ask-notes">
              <div>
                <input value={noteTitle} placeholder="Title (optional)" aria-label="Title" onChange={(e) => setNoteTitle(e.target.value)} />
                <button type="button" className="icon-btn" aria-label="Remove the notes" onClick={() => { setNotes(null); setNoteTitle(""); }}><IconX size={16} /></button>
              </div>
              <textarea rows={6} value={notes} autoFocus placeholder="Paste your notes here" aria-label="Your notes" onChange={(e) => setNotes(e.target.value)} />
            </div>
          )}
          <div className="ask-foot">
            <Menu label="Add slides or notes" icon={uploading ? <span className="spinner" /> : <IconPaperclip size={18} />} align="start">
              {(close) => (
                <>
                  <button type="button" role="menuitem" className="menu-item" onClick={() => { close(); slidesInput.current?.click(); }}><IconUpload size={16} /> Slides (PDF, PowerPoint)</button>
                  <button type="button" role="menuitem" className="menu-item" onClick={() => { close(); setNotes((n) => n ?? ""); }}><IconFilePlus size={16} /> Your own notes</button>
                </>
              )}
            </Menu>
            {settings.tools.skillTrees && notes === null && (
              <button type="button" className="btn quiet as-tree" aria-pressed={asTree} aria-label="Plan a skill tree" title="Plan the skills that lead to a goal" onClick={(e) => { setAsTree(!asTree); e.currentTarget.closest("form")?.querySelector("textarea")?.focus(); }}>
                <IconTree size={18} /> Skill tree
              </button>
            )}
            {!wantsTree && <Menu plain label="Length and depth" icon={<span>{lengthLabel}<span className="roomy"> length, {depthLabel}</span></span>} text={<IconChevronDown size={14} />} align="start" className="btn quiet">
              {() => (
                <div className="ask-options">
                  <strong>Length</strong>
                  <Choice fill label="Length" value={settings.lecture.length} onChange={(length) => update({ lecture: { length } })} options={LENGTHS} />
                  <strong>Teach it through</strong>
                  <Choice fill label="Depth" value={settings.lecture.depth} onChange={(depth) => update({ lecture: { depth } })} options={DEPTH_OPTIONS} />
                  <p className="muted small">{LENGTHS.find((l) => l.id === settings.lecture.length)?.title}.{settings.tutor.askFirst && " The opening questions may suggest something else."}</p>
                </div>
              )}
            </Menu>}
            <span className="spacer" />
            <button type="submit" className="btn primary" disabled={!ready}>{wantsTree ? "Plan it" : "Start"} <IconArrowUp size={16} style={{ transform: "rotate(90deg)" }} /></button>
          </div>
          <input ref={slidesInput} type="file" multiple hidden accept=".pdf,.pptx,.ppt,.odp,.md,.markdown,.txt" onChange={onPick} />
        </form>

        {uploading && <p className="muted" role="status">Reading your slides</p>}
        {(error ?? build.error ?? notice) && <p className="error-text" role="alert">{error ?? build.error ?? notice}</p>}
        {!canBuild && <p className="key-notice">New lectures need a Gemini key: add <code>GEMINI_API_KEY</code> to <code>.env</code> and restart. You can open slides of your own without one.</p>}

        {projects?.length === 0 && (
          <div className="examples">
            {EXAMPLES.map((x) => <button key={x} type="button" className="link" onClick={(e) => { setPrompt(x); e.currentTarget.closest("main")?.querySelector<HTMLTextAreaElement>(".ask textarea")?.focus(); }}>{x}</button>)}
          </div>
        )}

        {latest && !found && (
          <section className="topics" aria-label="Where you were">
            <div className="topics-head"><h2>Carry on</h2></div>
            <ul>{rows([latest], true)}</ul>
          </section>
        )}
        {!folder && !found && (items.length > 1 || folders.length > 0) && (
          <section className="topics" aria-label="Folders">
            <div className="topics-head">
              <h2>Folders</h2>
              {canBuild && here.length >= SORT_FROM && <button type="button" className="link" onClick={() => setFolderDialog({ kind: "sort" })}>Sort my topics for me</button>}
            </div>
            <FolderRow folders={folders} projects={projects ?? []} onOpen={onFolder} onDropped={(id, to) => inFolders(api.moveTo([id], to))} onNew={(itemId) => setFolderDialog({ kind: "new", itemId })} />
          </section>
        )}
        {(folder || found || here.length > 0) && (
          <section className="topics" aria-label={folder ? `In ${folder.name}` : "Your topics"}>
            <div className="topics-head">
              <h2>{found ? "Found" : folder ? "In this folder" : folders.length ? "Not in a folder" : "Your topics"}</h2>
            </div>
            <ul>
              {rows(list, found !== null)}
              {list.length === 0 && <li className="muted">{found ? `Nothing matches “${query}”.` : folder ? "Nothing here yet. Start something above, or drag a topic onto the folder." : null}</li>}
            </ul>
          </section>
        )}
      </main>

      {dragging && <div className="drop" aria-hidden="true">Drop slides or notes to start</div>}
      {reviewing && <ReviewSession projectId={null} title="Review" onClose={() => setReviewing(false)} onChanged={() => void loadDue()} />}
      {renaming && <NameIt title={renaming.tree ? "Rename this tree" : "Rename this topic"} name={renaming.title} onClose={() => setRenaming(null)} onSave={(title) => void (renaming.tree ? api.renameTree(renaming.id, title).then(loadTrees) : api.renameProject(renaming.id, title).then(loadProjects)).catch((e) => setError(message(e)))} />}
      {moving && <MoveTo itemId={moving.id} title={moving.title} folders={folders} onFolders={setFolders} onClose={() => setMoving(null)} />}
      {folderDialog?.kind === "sort" && <SortThem titles={new Map(items.map((x) => [x.id, x.title]))} onFolders={setFolders} onClose={() => setFolderDialog(null)} />}
      {folderDialog?.kind === "new" && <NameIt title="New folder" name="" save="Make it" onClose={() => setFolderDialog(null)} onSave={(name) => inFolders(api.makeFolder(name, folderDialog.itemId ? [folderDialog.itemId] : []))} />}
      {folderDialog?.kind === "rename" && folder && <NameIt title="Rename this folder" name={folder.name} onClose={() => setFolderDialog(null)} onSave={(name) => inFolders(api.changeFolder(folder.folder_id, { name }))} />}
      {folderDialog?.kind === "delete" && folder && (
        <Dialog title={`Delete the folder “${folder.name}”?`} onClose={() => setFolderDialog(null)}>
          <p>Only the folder goes. What is in it stays in your topics.</p>
          <div className="dialog-actions">
            <button type="button" className="btn quiet" data-autofocus onClick={() => setFolderDialog(null)}>Keep it</button>
            <button type="button" className="btn danger" onClick={() => { setFolderDialog(null); inFolders(api.deleteFolder(folder.folder_id)); onFolder(null); }}>Delete the folder</button>
          </div>
        </Dialog>
      )}
      {deleting && (
        <Dialog title={`Delete “${deleting.title}”?`} onClose={() => setDeleting(null)}>
          <p>{deleting.tree ? "Its tests go with it. Lectures you made from it stay in your topics." : "This deletes its slides, notes and review cards. It can't be undone."}</p>
          <div className="dialog-actions">
            <button type="button" className="btn quiet" data-autofocus onClick={() => setDeleting(null)}>Keep it</button>
            <button type="button" className="btn danger" onClick={async () => {
              const { id, tree } = deleting;
              setDeleting(null);
              await (tree ? api.deleteTree(id) : api.deleteProject(id)).catch((e) => setError(message(e)));
              void loadProjects();
              void loadTrees();
              void loadFolders();
              void loadDue();
            }}>Delete</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function facts({ topic: p, tree: t }: Item): string {
  if (t) {
    const next = t.skills.find((s) => s.id === t.next_id);
    return `${skillsHad(t)} of ${t.skills.length} skills${t.fading ? `, ${t.fading} fading` : next ? `, next: ${next.name}` : ""}`;
  }
  const out: string[] = [];
  if (p.building_total) out.push(`${p.building_ready ?? 0} of ${p.building_total} slides drawn`);
  else out.push(p.last_slide_index >= p.total_slides - 1 && p.total_slides > 1 ? "Read to the end" : `Slide ${p.last_slide_index + 1} of ${p.total_slides}`);
  if (p.chapters_mastered) out.push(`${p.chapters_mastered} of ${p.chapters_total} chapters mastered`);
  if (p.open_misconceptions) out.push(`${plural(p.open_misconceptions, "thing")} to fix`);
  return out.join(", ");
}

function Row({ item: x, folder, onOpen, onRename, onMove, onDelete }: { item: Item; folder?: Folder; onOpen: () => void; onRename: () => void; onMove: () => void; onDelete: () => void }) {
  return (
    <li className="topic" data-topic={x.id} draggable onDragStart={(e) => { e.dataTransfer.setData(DRAGGED, x.id); e.dataTransfer.effectAllowed = "move"; }}>
      <button type="button" className="topic-main" onClick={onOpen}>
        <span className="topic-thumb">{x.tree ? <TreeThumb tree={x.tree} /> : hasThumbnail(x.topic) && <img src={api.slideUrl(x.id, x.topic.last_slide_index)} alt="" loading="lazy" draggable={false} />}</span>
        <span className="topic-copy">
          <strong>{x.title}</strong>
          <span className="muted">{facts(x)}</span>
        </span>
        {folder && <span className={`folder-tag f${folder.color}`}><IconFolder size={14} /> {folder.name}</span>}
      </button>
      <Menu label={`More for ${x.title}`} icon={<IconMore size={18} />}>
        {(close) => (
          <>
            <button type="button" role="menuitem" className="menu-item" onClick={() => { close(); onRename(); }}><IconPencil size={16} /> Rename</button>
            <button type="button" role="menuitem" className="menu-item" onClick={() => { close(); onMove(); }}><IconFolder size={16} /> Move to a folder</button>
            <button type="button" role="menuitem" className="menu-item danger" onClick={() => { close(); onDelete(); }}><IconTrash size={16} /> Delete</button>
          </>
        )}
      </Menu>
    </li>
  );
}
