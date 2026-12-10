import { Fragment, useEffect, useState } from "react";
import type { SessionStats } from "../protocol";
import { jobLabel, visibleJobs, type JobView } from "../session/jobs";

const seconds = (ms?: number | null) => (ms == null ? "–" : `${(ms / 1000).toFixed(1)} s`);
const dollars = (usd: number) => (usd < 0.01 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(3)}`);

/** Running background jobs as refined status pills (finished ones fade out after a few seconds). */
export function JobChips({ jobs }: { jobs: JobView[] }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const shown = visibleJobs(jobs, now);
  if (shown.length === 0) return null;
  return (
    <div className="job-chips" aria-live="polite">
      {shown.map((j) => (
        <span key={j.job_id} className={`chip job-${j.status}`} title={j.summary ?? j.error ?? undefined}>
          <span className="chip-dot" aria-hidden="true" />
          {jobLabel(j)}
        </span>
      ))}
    </div>
  );
}

/** Session cost and the last turn's latency; click for the breakdown. */
export function StatsBadge({ stats }: { stats: SessionStats | null }) {
  const [open, setOpen] = useState(false);
  if (!stats) return null;
  const last = stats.last_turn;
  return (
    <div className="stats">
      <button className="ghost stats-toggle mono" onClick={() => setOpen((o) => !o)} title="Session cost and latency">
        {dollars(stats.cost_usd)} · {seconds(last?.first_audio_ms ?? last?.first_sentence_ms)}
      </button>
      {open && (
        <div className="stats-pop glass-surface" role="dialog" aria-label="Session stats">
          <h4>Last turn</h4>
          <dl>
            <dt>Speech to text</dt><dd>{seconds(last?.stt_ms)}</dd>
            <dt>First tutor sentence</dt><dd>{seconds(last?.first_sentence_ms)}</dd>
            <dt>First audio</dt><dd>{seconds(last?.first_audio_ms)}</dd>
            <dt>Whole turn</dt><dd>{seconds(last?.total_ms)}</dd>
            <dt>Model calls</dt><dd>{last?.model_calls ?? "–"}</dd>
          </dl>
          <h4>This session</h4>
          <dl>
            <dt>Cost</dt><dd>{dollars(stats.cost_usd)}{stats.unpriced_calls ? ` (+${stats.unpriced_calls} unpriced)` : ""}</dd>
            <dt>Calls</dt><dd>{stats.calls}{stats.failed_calls ? ` (${stats.failed_calls} failed)` : ""}</dd>
            <dt>Tokens in / out / thinking</dt>
            <dd>{stats.input_tokens.toLocaleString()} / {stats.output_tokens.toLocaleString()} / {stats.thinking_tokens.toLocaleString()}</dd>
            {stats.search_queries > 0 && (<><dt>Web searches</dt><dd>{stats.search_queries}</dd></>)}
          </dl>
          {Object.keys(stats.by_role).length > 0 && (
            <>
              <h4>Cost by role</h4>
              <dl>
                {Object.entries(stats.by_role).sort((a, b) => b[1] - a[1]).map(([role, usd]) => (
                  <Fragment key={role}><dt>{role}</dt><dd>{dollars(usd)}</dd></Fragment>
                ))}
              </dl>
            </>
          )}
        </div>
      )}
    </div>
  );
}
