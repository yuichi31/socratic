import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/instrument-sans/wdth.css";
import "@fontsource-variable/recursive/full.css"; // only fetched when the letters are soft or mono
import "@fontsource-variable/schibsted-grotesk/index.css"; // the slides
import "@fontsource-variable/literata/opsz.css";
import "@fontsource-variable/literata/opsz-italic.css";
import "@fontsource-variable/atkinson-hyperlegible-next/index.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/ui.css";
import "./styles/settings.css";
import "./styles/sculpt.css";
import "./styles/home.css";
import "./styles/hall.css";
import "./styles/files.css";
import "./styles/study.css";
import "./styles/thread.css";
import "./styles/panels.css";
import "./styles/map.css";
import "./styles/tree.css";
import "./styles/pupil.css";
import "./styles/drawing.css";
import "./styles/motion.css";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
