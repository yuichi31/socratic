// Folders for the demo: the same rules as backend/library.

import type { Folder, Pile, ProjectDetail, SkillTreeData } from "../src/api";
import { sortTopics, type Sample } from "./brain";

const COLORS = 6;
const uid = () => Math.random().toString(36).slice(2, 10);
const clean = (name: string) => name.split(/\s+/).join(" ").trim().slice(0, 40);

let folders: Folder[] = [
  { folder_id: "machine-learning", name: "Machine learning", color: 0, items: ["train-a-small-gpt", "self-attention", "llm-serving"] },
  { folder_id: "finance", name: "Finance", color: 1, items: ["black-scholes", "bond-prices"] },
];
export const allFolders = () => folders;
export const setFolders = (kept: Folder[]) => void (folders = kept);

/** Where the recorded topics go when Claude can't be asked. */
const SHELF: Record<string, string> = {
  "bond-prices": "Finance", "black-scholes": "Finance", "self-attention": "Machine learning", "llm-serving": "Machine learning", backpropagation: "Machine learning", "train-a-small-gpt": "Machine learning", "medical-tests": "Statistics",
};

export class FolderError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
const find = (id: string) => {
  const folder = folders.find((f) => f.folder_id === id);
  if (!folder) throw new FolderError(404, "That folder isn't here any more.");
  return folder;
};
const free = (name: string, but?: Folder) => {
  if (!clean(name)) throw new FolderError(422, "Give the folder a name.");
  const twin = folders.find((f) => f !== but && f.name.toLowerCase() === clean(name).toLowerCase());
  if (twin) throw new FolderError(409, `There is already a folder called ${twin.name}.`);
  return clean(name);
};

type There = { projects: ProjectDetail[]; trees: SkillTreeData[] };
const titles = ({ projects, trees }: There) => new Map([...projects.map((p) => [p.project_id, p.title] as const), ...trees.map((t) => [t.tree_id, t.title] as const)]);

export const folderApi = {
  list(there: There): Folder[] {
    const known = titles(there);
    return folders.map((f) => ({ ...f, items: f.items.filter((i) => known.has(i)) }));
  },
  of: (item: string) => folders.find((f) => f.items.includes(item))?.folder_id ?? null,
  make(name: string, items: string[] = [], color?: number) {
    const used = (c: number) => folders.filter((f) => f.color === c).length;
    const least = Array.from({ length: COLORS }, (_, c) => c).sort((a, b) => used(a) - used(b) || a - b)[0];
    const made: Folder = { folder_id: `fld_${uid()}`, name: free(name), color: color ?? least, items: [] };
    folders = [...folders, made];
    if (items.length) this.move(items, made.folder_id);
    return made;
  },
  change(id: string, change: { name?: string; color?: number }) {
    const folder = find(id);
    if (change.name !== undefined) folder.name = free(change.name, folder);
    if (change.color !== undefined) folder.color = change.color % COLORS;
  },
  remove(id: string) {
    const gone = find(id);
    folders = folders.filter((f) => f !== gone);
  },
  move(items: string[], id: string | null) {
    const into = id === null ? null : find(id);
    for (const f of folders) if (f !== into) f.items = f.items.filter((i) => !items.includes(i));
    if (into) into.items = [...items.filter((i) => !into.items.includes(i)), ...into.items];
  },
  async propose(there: There, sampler: Sample | null): Promise<Pile[]> {
    const filed = new Set(folders.flatMap((f) => f.items));
    const loose = [...titles(there)].filter(([id]) => !filed.has(id)).map(([id, title]) => ({
      id, title, about: there.projects.find((p) => p.project_id === id)?.syllabus.flatMap((c) => c.key_concepts).slice(0, 5).join(", ") ?? "",
    }));
    if (!loose.length) return [];
    const said = sampler && (await sortTopics(sampler, loose, folders).catch(() => null));
    if (said) return said;
    const piles: Pile[] = [];
    for (const { id } of loose) {
      const name = SHELF[id];
      if (!name) continue;
      const pile = piles.find((p) => p.name === name);
      if (pile) pile.items.push(id);
      else piles.push({ name, folder_id: folders.find((f) => f.name === name)?.folder_id ?? null, items: [id] });
    }
    return piles;
  },
  sort(piles: Pile[]) {
    for (const pile of piles) {
      if (!pile.items.length) continue;
      const old = folders.find((f) => f.folder_id === pile.folder_id) ?? folders.find((f) => f.name.toLowerCase() === clean(pile.name).toLowerCase());
      this.move(pile.items, (old ?? this.make(pile.name)).folder_id);
    }
  },
};
