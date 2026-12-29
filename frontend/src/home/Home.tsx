// Home: one question, and what is already started: topics and skill trees, loose or in folders. A folder is the same
// screen with only its own things on it.

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type ReactNode } from "react";
import { api, type Folder, type Health, type ProjectSummary, type SkillTreeData } from "../api";
import {
  IconArrowUp, IconChevronDown, IconFilePlus, IconMap, IconMore, IconPaperclip, IconPencil, IconFolder, IconList, IconPalette, IconSearch, IconSettings, IconShelf, IconTrash, IconTree, IconUpload, IconX,
} from "../components/Icons";
import { ReviewSession } from "../components/ReviewSession";
import { useSettings } from "../settings/SettingsContext";
import { plural, topicTitle } from "../study/text";
import { Planting } from "../tree/Planting";
import { NameIt } from "../tree/SkillPanel";
import { Choice, Dialog, Menu } from "../ui/controls";
import { Crumbs } from "../ui/Crumbs";
import { moveTo } from "../ui/motion";
import { firstTime } from "../ui/opening";
import { StatusBar, useKeys } from "../ui/StatusBar";
import { Wordmark } from "../ui/Wordmark";
import { Contents, type Acts, type Item } from "./Contents";
import { NEW, partsOf } from "./parts";
import { MoveTo, SortThem } from "./folders";
import { DEPTH_OPTIONS, Intake, LENGTHS, type Topic } from "./Intake";
import { Shelf } from "./Shelf";
import { nextSteps, type Step } from "./next";
import { useLectureBuild } from "./useLectureBuild";
import { useHomeView, type View } from "./view";
import { NOBODY } from "../world/shapes";
import { useGrab } from "../world/useGrab";
import { useWorld, useView, YOU } from "../world/World";
import { PickShape } from "./ItemMenu";
import { MakeYours } from "./MakeYours";

const SLIDES = /\.(pdf|pptx|ppt|odp)$/i;
const NOTES = /\.(md|markdown|txt)$/i;
const SEARCH_FROM = 7; // topics before a search box is worth its space
const SORT_FROM = 3; // loose things before sorting them is worth offering
const COLORS = ["Blue", "Ochre", "Sage", "Rose", "Violet", "Brick"];
const PROMISING = 48; // letters until every crack that will open glows
const EXAMPLES = [
  "Why bond prices fall when rates rise",
  "How a transformer's KV cache works",
  "Why gradient descent sometimes diverges",
];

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
  /** The topic or tree the student comes back from. */
  cameFrom: string | null;
  /** Something to say on arrival. */
  notice: string | null;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function Home({ folderId, onFolder, health, settingsOpen, onOpenSettings, onOpen, onMap, onTree, cameFrom, notice }: Props) {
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
  const [looking, setLooking] = useState<string | null>(cameFrom); // the line whose sculpture is shown beside the list
  const [reviewing, setReviewing] = useState(false);
  const [renaming, setRenaming] = useState<Item | null>(null);
  const [deleting, setDeleting] = useState<Item | null>(null);
  const [moving, setMoving] = useState<Item | null>(null);
  const [shaping, setShaping] = useState<Item | null>(null);
  const [dressing, setDressing] = useState(false); // choosing the statue, the stone and the colour
  const [folderDialog, setFolderDialog] = useState<{ kind: "new"; itemId?: string } | { kind: "rename" | "delete" | "sort" } | null>(null);
  const [trees, setTrees] = useState<SkillTreeData[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [asTree, setAsTree] = useState(false); // what is typed is a goal to plan, not one lecture
  const [planting, setPlanting] = useState<string | null>(null);
  const build = useLectureBuild(), world = useWorld(), { view, views, room } = useHomeView();
  const [opening] = useState(() => settings.look.opening && settings.look.sculptures && settings.look.figure !== NOBODY && firstTime());
  const slidesInput = useRef<HTMLInputElement>(null), askBox = useRef<HTMLTextAreaElement>(null), searchBox = useRef<HTMLInputElement>(null);
  const [writing, setWriting] = useState(false); // in the box at the top, where letters are letters and not shortcuts
  const dress = (on: boolean) => moveTo("step", () => setDressing(on)), held = useGrab(YOU, () => !dressing && dress(true));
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
  useKeys({
    n: () => askBox.current?.focus(), "/": () => searchBox.current?.focus(), m: () => (projects?.length ?? 0) > 0 && askBox.current && onMap(folderId ?? undefined),
    r: () => settings.tools.reviewCards && due > 0 && askBox.current && setReviewing(true), ",": () => onOpenSettings(!settingsOpen),
    ArrowDown: () => !document.activeElement?.closest(".contents, .shelf, [role=menu], .sheet") && document.querySelector<HTMLElement>(".contents [data-line], .shelf [data-line]")?.focus(),
  });
  // Who stands in the room: you, and everything that was started.
  const parts = useMemo(() => partsOf(projects ?? [], settings.tools.skillTrees ? trees : [], folders), [projects, trees, folders, settings.tools.skillTrees]);
  useEffect(() => { if (projects) world?.cast(parts, opening); }, [world, parts, projects, opening]);
  useEffect(() => { world?.promise(YOU, Math.min(1, prompt.trim().length / PROMISING)); return () => world?.promise(YOU, 0); }, [world, prompt]);
  const talking = topic !== null || build.running;
  useView(talking && build.plan ? { kind: "close", id: NEW } : { kind: "hall" });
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
  const begin = () => ready && (world?.strike(YOU, 0, 5), true) && moveTo("step", () => wantsTree ? setPlanting(prompt.trim()) : setTopic({ prompt: prompt.trim(), notes: notes?.trim() ?? "", title: noteTitle.trim(), folderId }));

  if (planting) return <Planting goal={planting} folderId={folderId} onBack={() => moveTo("home", () => setPlanting(null))} onReady={onTree} />;
  if (topic || build.running) {
    return (
      <Intake
        topic={topic ?? { prompt: "", notes: "", title: build.plan?.title ?? "Your lecture" }} ask={topic !== null && settings.tutor.askFirst} build={build}
        onBack={() => { moveTo("home", () => { setTopic(null); build.reset(); }); void loadProjects(); }} onOpen={(id) => { world?.become(NEW, id); onOpen(id); }}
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
  const list = found ?? (folder ? here : items), shown = list.find((x) => x.id === looking) ?? null;
  const go = (x: Item) => (x.tree ? onTree(x.id) : onOpen(x.id));
  const drop = (id: string, to: string) => inFolders(api.moveTo([id], to));
  const acts: Acts = { shape: world ? setShaping : undefined, open: go, openFolder: onFolder, rename: setRenaming, move: setMoving, remove: setDeleting, drop, look: (x) => setLooking(x.id), newFolder: !folder && !found && (items.length > 1 || folders.length > 0) ? (itemId) => setFolderDialog({ kind: "new", itemId }) : undefined };
  const some = Boolean(folder || found || items.length > 0 || folders.length > 0);
  const sort = canBuild && here.length >= SORT_FROM && <button type="button" className="link" onClick={() => setFolderDialog({ kind: "sort" })}>Sort my topics for me</button>;
  const pictures: Record<View, ReactNode> = { shelf: <IconShelf size={18} />, folders: <IconFolder size={18} />, list: <IconList size={18} /> };
  const how = <span className="as-what"><Choice label="Show topics as" value={view} onChange={(next) => moveTo("look", () => update({ home: { view: next } }))} options={views.map((v) => ({ id: v.id, label: pictures[v.id], title: v.name }))} /></span>;
  const [step, other] = nextSteps(folder ? here : items, folder || !settings.tools.reviewCards ? 0 : due);
  const follow = (s: Step) => (s.kind === "review" ? setReviewing(true) : s.skillId ? onTree(`${s.item!.id}/${s.skillId}`) : go(s.item!));
  const row = { items: list, folders: folder || found ? [] : folders, homeOf: home, acts, foot: <>{sort}{how}</>, empty: found ? `Nothing matches “${query}”.` : folder ? "Nothing here yet. Start something above, or drag a topic onto the folder." : undefined, onOver: (id: string | null) => world?.over(id) };
  const rest = () => setLooking(null);
  const toList = () => document.querySelector<HTMLElement>(".contents [data-line], .shelf [data-line]")?.focus();
  const hasMap = (projects?.length ?? 0) > 0;
  const lengthLabel = LENGTHS.find((l) => l.id === settings.lecture.length)?.label ?? "";
  const depthLabel = DEPTH_OPTIONS.find((d) => d.id === settings.lecture.depth)?.label.toLowerCase() ?? "";

  return (
    <div
      className={`home${world ? " hall" : ""}`} data-dressing={dressing ? "" : undefined} data-opening={opening && world ? "" : undefined} onDragOver={(e) => { if (!e.dataTransfer.types.includes("Files")) return; e.preventDefault(); setDragging(true); }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
      onDrop={(e: DragEvent) => { if (!e.dataTransfer.types.includes("Files")) return; e.preventDefault(); setDragging(false); take(Array.from(e.dataTransfer.files)); }}
    >
      <header className="home-head" onPointerEnter={rest}>
        {folder ? <Crumbs says="all topics" onBack={() => onFolder(null)}><span className="crumb">{folder.name}</span></Crumbs> : <Wordmark />}
        <span className="spacer" />
        <div className="head-tools">
        {items.length >= SEARCH_FROM && <label className="search"><IconSearch size={16} /><input ref={searchBox} type="search" value={query} placeholder="Find a topic" aria-label="Find a topic" onChange={(e) => setQuery(e.target.value)} /></label>}
                {hasMap && <button type="button" className="btn quiet" onClick={() => onMap(folder?.folder_id)} aria-label="What you know"><IconMap size={16} /> <span className="roomy">What you know</span></button>}
        {world && <button type="button" className="icon-btn" aria-label="Make it yours" title="Make it yours" aria-pressed={dressing} onClick={() => dress(!dressing)}><IconPalette size={18} /></button>}
        <button type="button" className="icon-btn" aria-label="Settings" title="Settings" aria-pressed={settingsOpen} onClick={() => onOpenSettings(!settingsOpen)}><IconSettings size={18} /></button>
        </div>
      </header>

      <main className="home-main">
        {dressing ? <MakeYours onDone={() => dress(false)} onSettings={() => { dress(false); onOpenSettings(true); }} /> : <div className="home-left">
        {folder ? (
          <div className={`folder-title f${folder.color}`}>
            <h1><i /> {folder.name}</h1>
            <Menu label={`More for ${folder.name}`} icon={<IconMore size={18} />}>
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
        <form className="ask" onPointerEnter={rest} onSubmit={(e) => { e.preventDefault(); begin(); }}>
          <textarea
            ref={askBox} autoFocus rows={2} value={prompt} onFocus={() => setWriting(true)} onBlur={() => setWriting(false)} aria-label="What do you want to understand?" placeholder={wantsTree ? "Something you want to be able to do" : folder ? `Something new in ${folder.name}` : "A topic, a question, or something that never quite made sense"}
            onChange={(e) => { setPrompt(e.target.value); rest(); }}
            onKeyDown={(e) => {
              const el = e.currentTarget, atEnd = el.selectionStart === el.value.length;
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                begin();
              } else if (e.key === "ArrowDown" && atEnd) {
                e.preventDefault();
                toList();
              } else if (e.key === "/" && !el.value && searchBox.current) {
                e.preventDefault();
                searchBox.current.focus();
              } else if (e.key === "Escape") el.blur();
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

        {step && !found && (
          <div className="onward">
            <button type="button" className="btn primary" onClick={() => follow(step)}>{step.act}</button>
            <p><strong>{step.title}</strong><span>{step.why}</span></p>
            {other && <button type="button" className="link" onClick={() => follow(other)}>Or {other.or}</button>}
          </div>
        )}
        {view === "list" && some && (
          <Contents
            label={found ? "Found" : folder ? "In this folder" : "Your topics"} items={list} folders={folder || found ? [] : folders} looking={shown?.id ?? null} acts={acts}
            empty={found ? `Nothing matches “${query}”.` : folder ? "Nothing here yet. Start something above, or drag a topic onto the folder." : undefined}
            foot={<>{sort}{how}</>}
          />
        )}
        {view === "folders" && !room && some && <Shelf files {...row} />}
        </div>}
        {world && <div className="colossus" data-stands={YOU} aria-hidden="true" title={dressing ? undefined : "Drag to turn it, press to change it"} {...held} />}
        {world && !dressing && settings.look.figure !== NOBODY && projects?.length === 0 && !trees.length && <p className="its-you">This is you. The stone comes off as you learn. <button type="button" className="link" onClick={() => dress(true)}>Be someone else</button></p>}
        {view !== "list" && room && some && <Shelf files={view === "folders"} {...row} />}
      </main>
      <StatusBar keys={writing
        ? [ready && { keys: "Enter", label: "Start", run: begin }, items.length > 0 && { keys: "↓", label: "Your topics", run: toList }, { keys: "Esc", label: "Shortcuts", run: () => askBox.current?.blur() }]
        : [{ keys: "N", label: "New", run: () => askBox.current?.focus() }, items.length >= SEARCH_FROM && { keys: "/", label: "Find", run: () => searchBox.current?.focus() }, hasMap && { keys: "M", label: "What you know", run: () => onMap(folder?.folder_id) },
          settings.tools.reviewCards && due > 0 && { keys: "R", label: "Review", run: () => setReviewing(true) }, { keys: ",", label: "Settings", run: () => onOpenSettings(!settingsOpen) }]}
      >
        {items.length > 0 ? [plural(projects?.length ?? 0, "topic"), settings.tools.skillTrees && trees.length > 0 && plural(trees.length, "skill tree"), folders.length > 0 && plural(folders.length, "folder")].filter(Boolean).join(", ") : "Nothing started yet"}
      </StatusBar>

      {dragging && <div className="drop" aria-hidden="true">Drop slides or notes to start</div>}
      {reviewing && <ReviewSession projectId={null} title="Review" onClose={() => setReviewing(false)} onChanged={() => void loadDue()} />}
      {renaming && <NameIt title={renaming.tree ? "Rename this tree" : "Rename this topic"} name={renaming.title} onClose={() => setRenaming(null)} onSave={(title) => void (renaming.tree ? api.renameTree(renaming.id, title).then(loadTrees) : api.renameProject(renaming.id, title).then(loadProjects)).catch((e) => setError(message(e)))} />}
      {shaping && <PickShape item={shaping} onClose={() => setShaping(null)} />}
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
