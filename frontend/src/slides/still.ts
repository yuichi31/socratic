// The entry of the bundle that backend/authoring puts in the page it photographs: draws the slide in #slide-spec
// and leaves what the layout check needs on window.slide.

import "./fonts.css";
import "./still.css";
import "./slides.css";
import { mountSlide, slideFonts } from "./engine";
import type { SlideSpec } from "./types";

declare global {
  interface Window { slide?: Promise<{ issues: string[] }> }
}

const spec = JSON.parse(document.getElementById("slide-spec")!.textContent!) as SlideSpec;
window.slide = slideFonts().then(() => ({ issues: mountSlide(document.querySelector<HTMLElement>(".slide")!, spec).issues }));
