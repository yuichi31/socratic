import { card } from "./made";

/** /api/projects/<id>/slides/<n>.png -> the picture shipped with the demo, or a card for a lecture built in it. */
export const assetUrl = (path: string): string => {
  const match = path.match(/projects\/([^/]+)\/slides\/(\d+)\.png/);
  if (!match) return path;
  const id = decodeURIComponent(match[1]);
  return card(id, Number(match[2])) ?? `./slides/${id}-${match[2].padStart(2, "0")}.webp`;
};
