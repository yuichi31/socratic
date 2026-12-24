import { SLUGS } from "./data";

/** /api/projects/<id>/slides/<n>.png -> the picture shipped with the demo. */
export const assetUrl = (path: string): string => {
  const match = path.match(/projects\/([^/]+)\/slides\/(\d+)\.png/);
  const slug = match && SLUGS[decodeURIComponent(match[1])];
  return slug ? `./slides/${slug}-${match[2].padStart(2, "0")}.webp` : path;
};
