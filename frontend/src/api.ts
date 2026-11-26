// REST client for backend/api/projects.py.

export interface ProjectSummary {
  project_id: string;
  title: string;
  total_slides: number;
  last_slide_index: number;
}

export interface Health {
  ok: boolean;
  llm_configured: boolean;
  speech_configured: boolean;
}

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let detail = response.statusText;
    try {
      detail = (await response.json()).detail ?? detail;
    } catch {
      /* not JSON */
    }
    throw new Error(`${response.status}: ${detail}`);
  }
  return response.json() as Promise<T>;
}

export const api = {
  health: () => fetch("/api/health").then((r) => json<Health>(r)),
  listProjects: () => fetch("/api/projects").then((r) => json<ProjectSummary[]>(r)),
  uploadProject: (file: File, title?: string) => {
    const form = new FormData();
    form.append("file", file);
    if (title) form.append("title", title);
    return fetch("/api/projects", { method: "POST", body: form }).then((r) => json<ProjectSummary>(r));
  },
  slideUrl: (projectId: string, index: number) =>
    `/api/projects/${encodeURIComponent(projectId)}/slides/${index}.png`,
  sessionUrl: (projectId: string) => {
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    return `${scheme}://${location.host}/api/session?project_id=${encodeURIComponent(projectId)}`;
  },
};
