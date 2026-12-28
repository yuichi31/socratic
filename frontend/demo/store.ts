// Keeps the demo as it was left, in this browser: a lecture that took a minute to build should survive a reload.

const KEY = "socratic-demo:2"; // a new number starts everyone over, for when the shapes below change

export function recall<T>(): T | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null") as T | null;
  } catch {
    return null;
  }
}

let waiting = 0;
/** Written once things have settled. Too much to store, or storage blocked: the demo then lasts until a reload. */
export function keep(state: () => unknown) {
  window.clearTimeout(waiting);
  waiting = window.setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state()));
    } catch {
      /* no room, or not allowed */
    }
  }, 400);
}

export function startOver() {
  window.clearTimeout(waiting);
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* nothing was kept */
  }
  location.hash = "";
  location.reload();
}
