// Home: one question, and the topics already started.

import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type ReactNode } from "react";
import { api, type Health, type ProjectSummary, type SkillTreeData } from "../api";
import {
  IconArrowUp, IconCards, IconChevronDown, IconFilePlus, IconMap, IconMore, IconPaperclip, IconPencil, IconSearch, IconSettings, IconTrash, IconTree, IconUpload, IconX,
} from "../components/Icons";
import { ReviewSession } from "../components/ReviewSession";
import { hasThumbnail } from "../progressive";
import { useSettings } from "../settings/SettingsContext";
import { plural, topicTitle } from "../study/text";
import { skillsHad, TreeThumb } from "../tree/Drawing";
import { Planting } from "../tree/Planting";
import { Choice, Dialog, Menu } from "../ui/controls";
import { moveTo } from "../ui/motion";
import { DEPTH_OPTIONS, Intake, LENGTHS, type Topic } from "./Intake";
import { useLectureBuild } from "./useLectureBuild";

const SLIDES = /\.(pdf|pptx|ppt|odp)$/i;
const NOTES = /\.(md|markdown|txt)$/i;
const SEARCH_FROM = 7; // topics before a search box is worth its space
const EXAMPLES = [
  "Why bond prices fall when rates rise",
  "How a transformer's KV cache works",
  "Why gradient descent sometimes diverges",
];

interface Props {
  health: Health | null;
  settingsOpen: boolean;
  onOpenSettings: (open: boolean) => void;
  onOpen: (projectId: string) => void;
  onMap: () => void;
  onTree: (treeId: string) => void;
  /** Something to say on arrival. */
  notice: string | null;
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function Home({ health, settingsOpen, onOpenSettings, onOpen, onMap, onTree, notice }: Props) {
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
  const [renaming, setRenaming] = useState<ProjectSummary | null>(null);
  const [deleting, setDeleting] = useState<ProjectSummary | null>(null);
  const [trees, setTrees] = useState<SkillTreeData[]>([]);
  const [asTree, setAsTree] = useState(false); // what is typed is a goal to plan, not one lecture
  const [planting, setPlanting] = useState<string | null>(null);
  const build = useLectureBuild();
  const slidesInput = useRef<HTMLInputElement>(null);
  const canBuild = health === null || health.llm_configured;

  const loadProjects = () => api.listProjects().then(setProjects).catch((e) => { setProjects([]); setError(message(e)); });
  const loadDue = () => api.reviewSummary().then((s) => setDue(s.due_total)).catch(() => setDue(0));
  useEffect(() => {
    void loadProjects();
    void loadDue();
    api.trees().then(setTrees).catch(() => undefined);
  }, []);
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
      onOpen((await api.uploadProject(files)).project_id);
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
  const begin = () => ready && moveTo("step", () => wantsTree ? setPlanting(prompt.trim()) : setTopic({ prompt: prompt.trim(), notes: notes?.trim() ?? "", title: noteTitle.trim() }));

  if (planting) return <Planting goal={planting} onBack={() => moveTo("home", () => setPlanting(null))} onReady={onTree} />;
  if (topic || build.running) {
    return (
      <Intake
        topic={topic ?? { prompt: "", notes: "", title: build.plan?.title ?? "Your lecture" }} ask={topic !== null && settings.tutor.askFirst} build={build}
        onBack={() => { moveTo("home", () => { setTopic(null); build.reset(); }); void loadProjects(); }} onOpen={onOpen}
      />
    );
  }

  const shown = (projects ?? []).filter((p) => topicTitle(p.title).toLowerCase().includes(query.trim().toLowerCase()));
  const lengthLabel = LENGTHS.find((l) => l.id === settings.lecture.length)?.label ?? "";
  const depthLabel = DEPTH_OPTIONS.find((d) => d.id === settings.lecture.depth)?.label.toLowerCase() ?? "";

  return (
    <div
      className="home" onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
      onDrop={(e: DragEvent) => { e.preventDefault(); setDragging(false); take(Array.from(e.dataTransfer.files)); }}
    >
      <header className="home-head">
        <span className="wordmark">Socratic</span>
        <span className="spacer" />
        {settings.tools.reviewCards && due > 0 && (
          <button type="button" className="btn quiet" onClick={() => setReviewing(true)}><IconCards size={18} /> {plural(due, "card")} to review</button>
        )}
        {(projects?.length ?? 0) > 0 && <button type="button" className="btn quiet" onClick={onMap} aria-label="What you know"><IconMap size={18} /> <span className="roomy">What you know</span></button>}
        <button type="button" className="icon-btn" aria-label="Settings" title="Settings" aria-pressed={settingsOpen} onClick={() => onOpenSettings(!settingsOpen)}><IconSettings size={18} /></button>
      </header>

      <main className="home-main">
        <h1>What do you want to understand?</h1>
        <form className="ask" onSubmit={(e) => { e.preventDefault(); begin(); }}>
          <textarea
            autoFocus rows={2} value={prompt} aria-label="What do you want to understand?" placeholder={wantsTree ? "Something you want to be able to do" : "A topic, a question, or something that never quite made sense"}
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
                <IconTree size={18} /> <span className="roomy">Skill tree</span>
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

        {settings.tools.skillTrees && trees.length > 0 && (
          <section className="topics" aria-label="Your skill trees">
            <div className="topics-head"><h2>Skill trees</h2></div>
            <ul>{trees.map((t) => <TreeRow key={t.tree_id} tree={t} onOpen={() => onTree(t.tree_id)} />)}</ul>
          </section>
        )}

        {projects && projects.length > 0 && (
          <section className="topics" aria-label="Your topics">
            <div className="topics-head">
              <h2>Your topics</h2>
              {projects.length >= SEARCH_FROM && (
                <label className="search"><IconSearch size={16} /><input type="search" value={query} placeholder="Find a topic" aria-label="Find a topic" onChange={(e) => setQuery(e.target.value)} /></label>
              )}
            </div>
            <ul>
              {shown.map((p) => <TopicRow key={p.project_id} project={p} onOpen={() => onOpen(p.project_id)} onRename={() => setRenaming(p)} onDelete={() => setDeleting(p)} />)}
              {shown.length === 0 && <li className="muted">No topic matches “{query}”.</li>}
            </ul>
          </section>
        )}
      </main>

      {dragging && <div className="drop" aria-hidden="true">Drop slides or notes to start</div>}
      {reviewing && <ReviewSession projectId={null} title="Review" onClose={() => setReviewing(false)} onChanged={() => void loadDue()} />}
      {renaming && <Rename project={renaming} onClose={() => setRenaming(null)} onSave={async (title) => { await api.renameProject(renaming.project_id, title).catch((e) => setError(message(e))); void loadProjects(); }} />}
      {deleting && (
        <Dialog title={`Delete “${topicTitle(deleting.title)}”?`} onClose={() => setDeleting(null)}>
          <p>This deletes its slides, notes and review cards. It can't be undone.</p>
          <div className="dialog-actions">
            <button type="button" className="btn quiet" data-autofocus onClick={() => setDeleting(null)}>Keep it</button>
            <button type="button" className="btn danger" onClick={async () => {
              const { project_id } = deleting;
              setDeleting(null);
              await api.deleteProject(project_id).catch((e) => setError(message(e)));
              void loadProjects();
              void loadDue();
            }}>Delete</button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function TreeRow({ tree: t, onOpen }: { tree: SkillTreeData; onOpen: () => void }) {
  const next = t.skills.find((s) => s.id === t.next_id);
  return (
    <li className="topic">
      <button type="button" className="topic-main" onClick={onOpen}>
        <span className="topic-thumb"><TreeThumb tree={t} /></span>
        <span className="topic-copy">
          <strong>{t.title}</strong>
          <span className="muted">{skillsHad(t)} of {t.skills.length} skills{next && `, next: ${next.name}`}</span>
        </span>
      </button>
    </li>
  );
}

function TopicRow({ project: p, onOpen, onRename, onDelete }: { project: ProjectSummary; onOpen: () => void; onRename: () => void; onDelete: () => void }) {
  const facts: ReactNode[] = [];
  if (p.building_total) facts.push(`${p.building_ready ?? 0} of ${p.building_total} slides drawn`);
  else facts.push(p.last_slide_index >= p.total_slides - 1 && p.total_slides > 1 ? "Read to the end" : `Slide ${p.last_slide_index + 1} of ${p.total_slides}`);
  if (p.chapters_mastered) facts.push(`${p.chapters_mastered} of ${p.chapters_total} chapters mastered`);
  if (p.open_misconceptions) facts.push(`${plural(p.open_misconceptions, "thing")} to fix`);
  return (
    <li className="topic" data-topic={p.project_id}>
      <button type="button" className="topic-main" onClick={onOpen}>
        <span className="topic-thumb">{hasThumbnail(p) && <img src={api.slideUrl(p.project_id, p.last_slide_index)} alt="" loading="lazy" />}</span>
        <span className="topic-copy">
          <strong>{topicTitle(p.title)}</strong>
          <span className="muted">{facts.join(", ")}</span>
        </span>
      </button>
      <Menu label={`More for ${topicTitle(p.title)}`} icon={<IconMore size={18} />}>
        {(close) => (
          <>
            <button type="button" role="menuitem" className="menu-item" onClick={() => { close(); onRename(); }}><IconPencil size={16} /> Rename</button>
            <button type="button" role="menuitem" className="menu-item danger" onClick={() => { close(); onDelete(); }}><IconTrash size={16} /> Delete</button>
          </>
        )}
      </Menu>
    </li>
  );
}

function Rename({ project, onSave, onClose }: { project: ProjectSummary; onSave: (title: string) => void; onClose: () => void }) {
  const [text, setText] = useState(topicTitle(project.title));
  return (
    <Dialog title="Rename this topic" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) onSave(text.trim()); onClose(); }}>
        <input data-autofocus className="field" value={text} maxLength={120} aria-label="Topic name" onChange={(e) => setText(e.target.value)} />
        <div className="dialog-actions">
          <button type="button" className="btn quiet" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!text.trim()}>Rename</button>
        </div>
      </form>
    </Dialog>
  );
}
