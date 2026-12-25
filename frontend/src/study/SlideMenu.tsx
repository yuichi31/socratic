// The "…" beside the slide controls: everything about this slide that isn't needed all the time.

import type { ReactNode } from "react";
import { IconDownload, IconExternalLink, IconGrid, IconHelp, IconMore, IconPen, IconPlus, IconRedo, IconSwap } from "../components/Icons";
import { Menu } from "../ui/controls";
import { PUPIL, type Modal } from "./commands";

interface Props {
  side: "up" | "down";
  canAsk: boolean;
  canDraw: boolean;
  /** The slide's own page; null for slides that were uploaded, which can't be redrawn either. */
  htmlUrl: string | null;
  onQuiz: () => void;
  /** Swap seats; missing when that is switched off or going on. */
  onTeach?: () => void;
  onDraw: () => void;
  onOpen: (modal: Modal) => void;
}

export function SlideMenu(p: Props) {
  return (
    <Menu label="More for this slide" icon={<IconMore size={18} />} side={p.side} align="start">
      {(close) => {
        const item = (icon: ReactNode, label: string, run: () => void, keys?: string) => (
          <button type="button" role="menuitem" className="menu-item" onClick={() => { close(); run(); }}>{icon} {label} {keys && <kbd>{keys}</kbd>}</button>
        );
        return (
          <>
            {p.canAsk && item(<IconHelp size={16} />, "Quiz me on this", p.onQuiz, "Q")}
            {p.onTeach && item(<IconSwap size={16} />, `Teach it to ${PUPIL}`, p.onTeach, "T")}
            {p.canDraw && item(<IconPen size={16} />, "Draw on it", p.onDraw, "A")}
            {item(<IconGrid size={16} />, "All slides", () => p.onOpen("slides"), "G")}
            {p.canAsk && <hr />}
            {p.canAsk && item(<IconPlus size={16} />, "Add a slide after it", () => p.onOpen("add"))}
            {p.canAsk && p.htmlUrl && item(<IconRedo size={16} />, "Redraw it", () => p.onOpen("redraw"))}
            <hr />
            {p.htmlUrl && (
              <a role="menuitem" className="menu-item" href={p.htmlUrl} target="_blank" rel="noreferrer" onClick={close}>
                <IconExternalLink size={16} /> Open full size
              </a>
            )}
            {item(<IconDownload size={16} />, "Download", () => p.onOpen("download"))}
          </>
        );
      }}
    </Menu>
  );
}
