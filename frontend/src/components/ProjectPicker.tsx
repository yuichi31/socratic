import { useEffect, useState, type ChangeEvent } from "react";
import { api, type ProjectSummary } from "../api";

interface Props {
  onOpen: (projectId: string) => void;
}

/** Deck list + upload (PDF, or PPTX converted on the server). */
export function ProjectPicker({ onOpen }: Props) {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.listProjects().then(setProjects).catch((e) => setError(String(e)));
  }, []);

  const upload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const project = await api.uploadProject(file);
      onOpen(project.project_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="picker">
      <h1>Socratic tutor</h1>
      <p className="muted">Upload a slide deck, then talk it through.</p>
      <label className={`upload ${busy ? "busy" : ""}`}>
        {busy ? "Reading slides…" : "Upload a PDF or PPTX"}
        <input type="file" accept=".pdf,.pptx" onChange={upload} disabled={busy} hidden />
      </label>
      {error && <p className="error">{error}</p>}
      <ul className="decks">
        {projects?.map((p) => (
          <li key={p.project_id}>
            <button onClick={() => onOpen(p.project_id)}>
              <strong>{p.title}</strong>
              <span className="muted">
                {p.total_slides} slides · at slide {p.last_slide_index + 1}
              </span>
            </button>
          </li>
        ))}
        {projects?.length === 0 && <li className="muted">No decks yet.</li>}
      </ul>
    </div>
  );
}
