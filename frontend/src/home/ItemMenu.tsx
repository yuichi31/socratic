// What can be done with a topic or a tree from the home screen, and the sculpture that is picked for one.

import { useSettings } from "../settings/SettingsContext";
import { ShapePicker } from "../settings/ShapePicker";
import { IconFolder, IconMore, IconPencil, IconShelf, IconTrash } from "../components/Icons";
import { Dialog, Menu } from "../ui/controls";
import { FIGURES, FORMS, shapeFor, SOLIDS } from "../world/shapes";
import type { Acts, Item } from "./Contents";

export function ItemMenu({ item: x, acts }: { item: Item; acts: Acts }) {
  return (
    <Menu label={`More for ${x.title}`} icon={<IconMore size={16} />}>
      {(close) => {
        const act = (what: (x: Item) => void) => () => { close(); what(x); };
        return (
          <>
            <button type="button" role="menuitem" className="menu-item" onClick={act(acts.rename)}><IconPencil size={16} /> Rename</button>
            <button type="button" role="menuitem" className="menu-item" onClick={act(acts.move)}><IconFolder size={16} /> Move to a folder</button>
            {acts.shape && <button type="button" role="menuitem" className="menu-item" onClick={act(acts.shape)}><IconShelf size={16} /> Change its sculpture</button>}
            <button type="button" role="menuitem" className="menu-item danger" onClick={act(acts.remove)}><IconTrash size={16} /> Delete</button>
          </>
        );
      }}
    </Menu>
  );
}

export function PickShape({ item, onClose }: { item: Item; onClose: () => void }) {
  const { settings: { look }, update } = useSettings(), { [item.id]: picked, ...others } = look.own;
  const wear = (shape: string | null) => { update({ look: { own: shape ? { ...others, [item.id]: shape } : others } }); onClose(); };
  return (
    <Dialog title={`Sculpture for ${item.title}`} onClose={onClose}>
      <ShapePicker label="Sculpture" shapes={[...FORMS, ...SOLIDS, ...FIGURES]} value={shapeFor({ id: item.id, title: item.title, tree: item.tree !== undefined }, look)} onPick={wear} />
      {picked && <div className="dialog-actions"><button type="button" className="btn" onClick={() => wear(null)}>Back to its own</button></div>}
    </Dialog>
  );
}
