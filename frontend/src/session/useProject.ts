// The deck's course data (outline, calibration, assignments) over REST.
// `run` wraps every action with one busy flag and one error message.

import { useCallback, useEffect, useState } from "react";
import { api, type ProjectDetail, type PublicAssignment } from "../api";

export function useProject(projectId: string) {
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [assignments, setAssignments] = useState<PublicAssignment[]>([]);
  const [busy, setBusy] = useState<string | null>(null); // label of the running action
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const [p, a] = await Promise.all([api.getProject(projectId), api.listAssignments(projectId)]);
    setProject(p);
    setAssignments(a);
  }, [projectId]);

  useEffect(() => {
    refresh().catch((e) => setError(String(e)));
  }, [refresh]);

  const run = useCallback(
    async <T,>(label: string, action: () => Promise<T>): Promise<T | undefined> => {
      setBusy(label);
      setError(null);
      try {
        const result = await action();
        await refresh();
        return result;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return undefined;
      } finally {
        setBusy(null);
      }
    },
    [refresh],
  );

  return { project, assignments, busy, error, refresh, run, clearError: () => setError(null) };
}
