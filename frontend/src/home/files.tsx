// The classic way to show topics: folders with their papers looking out, and a paper with the first slide on it for
// everything that is in none. Shelf.tsx puts them in a row.

import { useState } from "react";
import { api, type Folder } from "../api";
import { IconTree } from "../components/Icons";
import { plural } from "../study/text";
import { known, type Item } from "./Contents";
import { DropZone } from "./folders";

const LOOK_OUT = 3; // papers that are seen in a folder

/** The first slide, small. A tree, or a lecture without slides yet, is a sheet of paper. */
function Paper({ item }: { item: Item }) {
  const [blank, setBlank] = useState(item.tree !== undefined || item.topic!.total_slides < 1);
  return <span className="paper">{blank ? item.tree && <IconTree size={26} /> : <img src={api.slideUrl(item.id, 0)} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setBlank(true)} />}</span>;
}

export function FilePicture({ item }: { item: Item }) {
  const score = known(item);
  return <span className="file-pic" aria-hidden="true"><Paper item={item} />{score > 0 && <span className="file-known"><i style={{ width: `${score}%` }} /></span>}</span>;
}

export function FolderTile({ folder, items, onOpen, onDropped }: { folder: Folder; /** What is in it. */ items: readonly Item[]; onOpen: () => void; onDropped: (itemId: string) => void }) {
  return (
    <li className={`file f${folder.color}`}>
      <DropZone className="file-drop" onDropped={onDropped}>
        <button type="button" className="topic-main" data-line onClick={onOpen}>
          <span className="file-pic folder-pic" aria-hidden="true">{items.slice(0, LOOK_OUT).map((x) => <Paper key={x.id} item={x} />)}<i /></span>
          <strong>{folder.name}</strong>
          <span className="shelf-facts">{plural(folder.items.length, "topic")}</span>
        </button>
      </DropZone>
    </li>
  );
}
