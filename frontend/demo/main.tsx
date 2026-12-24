// The demo's entry: put the stand-in server in place, then start the real app.

import { installDemoServer } from "./server";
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

const badge = document.createElement("p");
badge.className = "demo-badge";
badge.innerHTML = "<strong>Demo.</strong> Lessons recorded with Gemini. Replies to what you type are live, from Claude. No sound here. ";
const close = document.createElement("button");
close.type = "button";
close.textContent = "Hide";
close.onclick = () => badge.remove();
badge.append(close);
document.body.append(badge);
const placeBadge = () => badge.toggleAttribute("hidden", location.hash.length > 1); // it would cover the slide's controls
window.addEventListener("hashchange", placeBadge);
placeBadge();

void import("../src/main");
