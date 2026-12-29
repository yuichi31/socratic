// Does the long sums of works.ts beside the page.

import { type Work, work } from "./works";

const me = self as unknown as { onmessage: (e: MessageEvent<{ n: number; work: Work }>) => void; postMessage: (what: unknown, give: Transferable[]) => void };
me.onmessage = ({ data }) => {
  const worked = work(data.work), { mesh, block } = worked;
  me.postMessage({ n: data.n, worked }, [block.corners, block.faces, block.when, ...(mesh ? [mesh.at, mesh.normal, mesh.open, mesh.thick, mesh.faces] : [])].map((a) => a.buffer as ArrayBuffer));
};
