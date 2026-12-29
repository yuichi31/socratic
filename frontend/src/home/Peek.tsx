// What a line of the table of contents stands for: its slide and how far you are. Without a pointer on anything it is
// the topic you were last in, so carrying on is one press away.

import { api, type Folder } from "../api";
import { hasThumbnail } from "../progressive";
import { ago } from "../study/text";
import { skillsHad, TreeThumb } from "../tree/Drawing";
import { known, type Item } from "./Contents";

export function Peek({ item: x, latest, folder, onOpen }: { item: Item; latest: boolean; folder?: Folder; onOpen: () => void }) {
  const { topic: p, tree: t } = x, next = t?.skills.find((s) => s.id === t.next_id);
  const rows: [string, string | false | undefined][] = [
    ["Known", `${known(x)}%`],
    ["Slide", p && (p.building_total ? `${p.building_ready ?? 0} of ${p.building_total} drawn` : `${p.last_slide_index + 1} of ${p.total_slides}`)],
    ["Chapters", p && Boolean(p.chapters_total) && `${p.chapters_mastered ?? 0} of ${p.chapters_total} mastered`],
    ["To fix", p && Boolean(p.open_misconceptions) && String(p.open_misconceptions)],
    ["Skills", t && `${skillsHad(t)} of ${t.skills.length}`],
    ["Next", next?.name],
    ["Fading", t && Boolean(t.fading) && String(t.fading)],
    ["Folder", folder?.name],
    ["Opened", ago(x.touched)],
  ];
  return (
    <aside className="peek" data-topic={x.id} aria-label={latest ? "Where you were" : "At a glance"}>
      <button type="button" className="topic-thumb" tabIndex={-1} aria-hidden="true" onClick={onOpen}>
        {t ? <TreeThumb key={x.id} tree={t} /> : hasThumbnail(p!) && <img key={x.id} src={api.slideUrl(x.id, p!.last_slide_index)} alt="" draggable={false} />}
      </button>
      <h2 key={`${x.id}-name`}>{x.title}</h2>
      <dl key={`${x.id}-facts`}>{rows.map(([name, value]) => value && <div key={name}><dt>{name}</dt><dd className="num">{value}</dd></div>)}</dl>
      <button type="button" className="btn primary" onClick={onOpen}>{latest ? "Carry on" : "Open"}</button>
    </aside>
  );
}
