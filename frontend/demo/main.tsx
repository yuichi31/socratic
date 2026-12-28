// The demo's entry: put the stand-in server in place, then start the real app.

import { installDemoServer, resumed } from "./server";
import { startOver } from "./store";
import "./demo.css";

installDemoServer();

const say = (text: string) => {
  document.querySelector(".demo-note")?.remove();
  const note = document.createElement("div");
  note.className = "toast demo-note";
  note.setAttribute("role", "status");
  note.textContent = text;
  document.body.append(note);
  setTimeout(() => note.remove(), 4000);
};
document.addEventListener("click", (e) => {
  const link = (e.target as HTMLElement | null)?.closest?.("a");
  if (link?.hasAttribute("download") || link?.getAttribute("href")?.startsWith("/api/")) {
    e.preventDefault();
    say("Files come from the app itself; the demo has none to give.");
  }
}, true);

const badge = document.createElement("aside");
badge.setAttribute("aria-label", "About this demo");
badge.className = "demo-badge";
badge.innerHTML = "<strong>Demo.</strong> Recorded lessons. What you type is answered live, by Claude. ";
const button = (text: string, does: () => void) => {
  const made = document.createElement("button");
  made.type = "button";
  made.textContent = text;
  made.onclick = does;
  badge.append(made, " ");
};
if (resumed) button("Start over", startOver);
button("Hide", () => badge.remove());
document.body.append(badge);
const placeBadge = () => badge.toggleAttribute("hidden", location.hash.length > 1); // it would cover the slide's controls
window.addEventListener("hashchange", placeBadge);
placeBadge();

void import("../src/main");
