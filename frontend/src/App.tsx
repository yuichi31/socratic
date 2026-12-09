import { useEffect, useState } from "react";
import { api, type Health } from "./api";
import { ProjectPicker } from "./components/ProjectPicker";
import { StudyView } from "./components/StudyView";

const DARK_MODE_KEY = "socratic:darkChat";

function readDarkMode(): boolean {
  try {
    return localStorage.getItem(DARK_MODE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Two screens: topics dashboard and live professor study workspace. */
export function App() {
  const [projectId, setProjectId] = useState<string | null>(() => location.hash.slice(1) || null);
  const [health, setHealth] = useState<Health | null>(null);
  const [darkMode, setDarkMode] = useState<boolean>(readDarkMode);

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth(null));
    const onHash = () => setProjectId(location.hash.slice(1) || null);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark-app", darkMode);
  }, [darkMode]);

  const toggleDarkMode = () => {
    setDarkMode((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(DARK_MODE_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const open = (id: string | null) => {
    location.hash = id ?? "";
    setProjectId(id);
  };

  return projectId ? (
    <StudyView
      key={projectId}
      projectId={projectId}
      health={health}
      darkMode={darkMode}
      onToggleDark={toggleDarkMode}
      onBack={() => open(null)}
    />
  ) : (
    <ProjectPicker health={health} darkMode={darkMode} onToggleDark={toggleDarkMode} onOpen={open} />
  );
}
