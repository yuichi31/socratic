// Who does the long sums of works.ts: a worker, so that the page never stutters; or this page itself, where there can't
// be one.

import { type Work, type Worked, work } from "./works";

let helper: Worker | null | undefined, asked = 0;
const waiting = new Map<number, { work: Work; done: (w: Worked) => void; failed: (e: unknown) => void }>();
const byMyself = (w: Work) => new Promise<Worked>((done) => setTimeout(() => done(work(w)), 0));
/** No worker (any more): what it still owes is done here. */
function alone(): void {
  helper?.terminate();
  helper = null;
  for (const [n, w] of waiting) { waiting.delete(n); byMyself(w.work).then(w.done, w.failed); }
}
export function workOut(w: Work): Promise<Worked> {
  if (helper === undefined) {
    try {
      helper = new Worker(new URL("./works.worker.ts", import.meta.url), { type: "module" });
      helper.onmessage = (e: MessageEvent<{ n: number; worked: Worked }>) => { waiting.get(e.data.n)?.done(e.data.worked); waiting.delete(e.data.n); };
      helper.onerror = alone;
    } catch { helper = null; }
  }
  if (!helper) return byMyself(w);
  const n = ++asked;
  return new Promise((done, failed) => { waiting.set(n, { work: w, done, failed }); helper!.postMessage({ n, work: w }); });
}
