// How topics are shown on home: as sculptures where there is a room and space for them, as folders, or as a list.

import { useSettings } from "../settings/SettingsContext";
import type { Settings } from "../settings/schema";
import { useMedia } from "../ui/useMedia";
import { useWorld } from "../world/World";

export type View = Settings["home"]["view"];
const VIEWS: readonly { id: View; name: string }[] = [{ id: "shelf", name: "Sculptures" }, { id: "folders", name: "Folders" }, { id: "list", name: "List" }];

/** `room`: there is a row for them at the foot of the statue. */
export function useHomeView(): { view: View; views: typeof VIEWS; room: boolean } {
  const wide = useMedia("(min-width: 60rem) and (min-height: 36rem)"), room = useWorld() !== null && wide, { view } = useSettings().settings.home;
  return { room, view: view !== "shelf" || room ? view : wide ? "folders" : "list", views: room ? VIEWS : VIEWS.slice(1) };
}
