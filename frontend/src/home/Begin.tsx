// Starting something new, from wherever the student is: a lecture with its opening conversation, or a skill tree.

import { useEffect, useState } from "react";
import type { Folder } from "../api";
import { useSettings } from "../settings/SettingsContext";
import { Choice, Dialog } from "../ui/controls";
import { Intake, type Topic } from "./Intake";
import { Planting } from "../tree/Planting";
import { NEW, yours } from "./parts";
import { useLectureBuild } from "./useLectureBuild";
import { useView, useWorld, YOU } from "../world/World";

export type Start = { kind: "lecture"; topic: Topic } | { kind: "tree"; goal: string; folderId: string | null };

export function Begin({ what, onBack, onOpen, onTree }: { what: Start; onBack: () => void; onOpen: (projectId: string) => void; onTree: (treeId: string) => void }) {
  const { settings } = useSettings();
  const build = useLectureBuild(true), world = useWorld();
  useEffect(() => { if (world && !world.known(YOU)) world.meet({ id: YOU, title: "You", tree: false, share: yours([]), open: 0, mended: 0 }); }, [world]); // it was opened from a link
  useView(build.plan || what.kind === "tree" ? { kind: "close", id: NEW } : { kind: "hall" });
  if (what.kind === "tree") return <Planting goal={what.goal} folderId={what.folderId} onBack={onBack} onReady={onTree} />;
  return <Intake topic={what.topic} ask={!what.topic.skill && settings.tutor.askFirst} build={build} onBack={() => { build.reset(); onBack(); }} onOpen={(id) => { world?.become(NEW, id); onOpen(id); }} />;
}

type Kind = "add" | "lecture" | "tree";
const SAYS: Record<Exclude<Kind, "add">, string> = { lecture: "One lecture, shaped by what you already know.", tree: "Every skill on the way there, and where you stand." };

/** `tree`: the tree it can be added to. */
export function NewTopic({ about = "", folders, folderId = null, tree, onStart, onAdd, onClose }: {
  about?: string; folders: readonly Folder[]; folderId?: string | null; tree?: { title: string };
  onStart: (what: Start) => void; onAdd?: (name: string) => void; onClose: () => void;
}) {
  const { settings } = useSettings();
  const [text, setText] = useState(about);
  const [kind, setKind] = useState<Kind>(tree ? "add" : "lecture");
  const [folder, setFolder] = useState<string | null>(folderId);
  const send = () => {
    const said = text.trim();
    if (said.length < 3) return;
    onClose();
    if (kind === "add") onAdd?.(said);
    else onStart(kind === "tree" ? { kind, goal: said, folderId: folder } : { kind, topic: { prompt: said, notes: "", title: "", folderId: folder } });
  };
  const options: { id: Kind; label: string }[] = [...(tree ? [{ id: "add" as const, label: "Add to this tree" }] : []), { id: "lecture", label: "A lecture" }, ...(settings.tools.skillTrees ? [{ id: "tree" as const, label: tree ? "A new tree" : "A skill tree" }] : [])];
  return (
    <Dialog title="What do you want to learn?" onClose={onClose}>
      <form className="new-topic" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <textarea
          data-autofocus className="field" rows={2} value={text} maxLength={600} aria-label="What do you want to learn?" placeholder={kind === "tree" ? "Something you want to be able to do" : "A topic or a question"}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
        />
        {options.length > 1 && <Choice fill label="As" value={kind} onChange={setKind} options={options} />}
        <p className="muted small">{kind === "add" ? `It finds its place in ${tree?.title}, with what it needs under it.` : SAYS[kind]}</p>
        {kind !== "add" && folders.length > 0 && (
          <label className="new-folder"><span>Keep it in</span>
            <select className="field" value={folder ?? ""} onChange={(e) => setFolder(e.target.value || null)}>
              <option value="">No folder</option>
              {folders.map((f) => <option key={f.folder_id} value={f.folder_id}>{f.name}</option>)}
            </select>
          </label>
        )}
        <div className="dialog-actions">
          <button type="button" className="btn quiet" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={text.trim().length < 3}>{kind === "add" ? "Add it" : kind === "tree" ? "Plan it" : "Start"}</button>
        </div>
      </form>
    </Dialog>
  );
}
