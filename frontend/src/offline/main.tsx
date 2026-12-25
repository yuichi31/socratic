import { createRoot } from "react-dom/client";
import "../slides/fonts.css";
import "../slides/slides.css";
import "../styles/tokens.css";
import "../styles/base.css";
import "../styles/ui.css";
import "../styles/home.css";
import "../styles/study.css";
import "../styles/thread.css";
import "../styles/map.css";
import "../styles/motion.css";
import "./offline.css";
import type { OfflineLecture } from "./lecture";
import { Offline } from "./Offline";

const lecture = JSON.parse(document.getElementById("lecture")!.textContent!) as OfflineLecture;
createRoot(document.getElementById("root")!).render(<Offline lecture={lecture} />);
