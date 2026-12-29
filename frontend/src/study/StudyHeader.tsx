// The bar over a lesson: where you are, how it is laid out, and one button per tool that is switched on.

import { StatsBadge } from "../components/SessionMeters";
import {
  IconBook, IconCards, IconChevronDown, IconDownload, IconFileText, IconPencil, IconSettings, IconWhiteboard,
} from "../components/Icons";
import type { SessionStats } from "../protocol";
import type { Settings, StudyLayout } from "../settings/schema";
import { LAYOUTS } from "../settings/SettingsSheet";
import { Choice, Menu } from "../ui/controls";
import type { Modal, Panel } from "./commands";

interface Props {
  title: string;
  chapter: string | null;
  /** What is happening in the background, in words; it takes the chapter's place. */
  status: string | null;
  connected: boolean;
  /** It was connected and lost the server. */
  offline: boolean;
  stats: SessionStats | null;
  layout: StudyLayout;
  tools: Settings["tools"];
  panel: Panel | null;
  boardOpen: boolean;
  settingsOpen: boolean;
  onBack: () => void;
  backTo: string;
  onOpen: (modal: Modal) => void;
  onFinish: () => void;
  onReconnect: () => void;
  onLayout: (layout: StudyLayout) => void;
  onPanel: (panel: Panel) => void;
  onBoard: () => void;
  onSettings: () => void;
}

/** What the path at the left says for where a lesson was opened from (App.tsx). */
const PLACES: Record<string, string> = { "the map": "Map", "the folder": "Folder", "the tree": "Skill tree" };

export function StudyHeader(p: Props) {
  return (
    <header className="study-head">
      <div className="crumbs study-title">
        <span><button type="button" aria-label={`${PLACES[p.backTo] ?? "Socratic"}: back to ${p.backTo}`} title={`Back to ${p.backTo}`} onClick={p.onBack}>{PLACES[p.backTo] ?? "Socratic"}</button></span>
        <Menu label="This topic" icon={<h1>{p.title}</h1>} text={<IconChevronDown size={14} />} align="start" className="title-btn">
          {(close) => (
            <>
              <button type="button" role="menuitem" className="menu-item" onClick={() => { close(); p.onOpen("rename"); }}><IconPencil size={16} /> Rename</button>
              {p.tools.reviewCards && <button type="button" role="menuitem" className="menu-item" onClick={() => { close(); p.onOpen("review"); }}><IconCards size={16} /> Review cards</button>}
              <button type="button" role="menuitem" className="menu-item" onClick={() => { close(); p.onOpen("download"); }}><IconDownload size={16} /> Download</button>
              <hr />
              <button type="button" role="menuitem" className="menu-item" onClick={() => { close(); p.onFinish(); }}>Finish for now</button>
            </>
          )}
        </Menu>
        {p.status
          ? <span key="status" className="study-chapter study-status" role="status" title={p.status}><span className="spinner" /> <span>{p.status}</span></span>
          : p.chapter && <span key={p.chapter} className="study-chapter">{p.chapter}</span>}
      </div>
      {p.offline && (
        <span className="offline" role="status">Reconnecting <button type="button" className="link" onClick={p.onReconnect}>Try now</button></span>
      )}
      {p.tools.cost && <StatsBadge stats={p.stats} />}
      <div className="head-tools">
        <Choice<StudyLayout> label="Layout" value={p.layout} onChange={p.onLayout}
          options={LAYOUTS.map((l) => ({ id: l.id, label: l.icon, title: l.label }))} />
        {p.tools.outline && <button type="button" className="icon-btn" aria-pressed={p.panel === "outline"} aria-label="Outline" title="Outline (O)" onClick={() => p.onPanel("outline")}><IconBook size={18} /></button>}
        {p.tools.notes && <button type="button" className="icon-btn" aria-pressed={p.panel === "notes"} aria-label="Notes" title="Notes (N)" onClick={() => p.onPanel("notes")}><IconFileText size={18} /></button>}
        {p.tools.sketchpad && <button type="button" className="icon-btn" aria-pressed={p.boardOpen} aria-label="Sketchpad" title="Sketchpad (W)" disabled={!p.connected} onClick={p.onBoard}><IconWhiteboard size={18} /></button>}
        <button type="button" className="icon-btn" aria-pressed={p.settingsOpen} aria-label="Settings" title="Settings (,)" onClick={p.onSettings}><IconSettings size={18} /></button>
      </div>
    </header>
  );
}
