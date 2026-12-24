/** /api/projects/<id>/slides/<n>.png -> the picture shipped with the demo. */
export const assetUrl = (path: string): string => {
  const match = path.match(/projects\/([^/]+)\/slides\/(\d+)\.png/);
  return match ? `./slides/${decodeURIComponent(match[1])}-${match[2].padStart(2, "0")}.webp` : path;
};
