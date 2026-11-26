import pytest

from backend.jobs import JobRegistry
from backend.state import SessionState


def _session(sid="s1") -> SessionState:
    return SessionState(session_id=sid, project_id="p")


def test_dispatch_returns_immediately_and_notifies_session():
    reg, s = JobRegistry(), _session()
    job = reg.dispatch(s, "fact_check_slide", {"slide_index": 13, "claim": "x"})
    assert job.job_id == "job_1" and job.status == "dispatched"
    assert s.pending_events == ["[Job job_1 dispatched: fact_check_slide on slide 13]"]
    job2 = reg.dispatch(s, "draw_diagram", {"intent": "kv", "format": "svg"})
    assert job2.job_id == "job_2"
    assert s.pending_events[-1] == "[Job job_2 dispatched: draw_diagram (svg)]"


def test_complete_and_fail_land_in_pending_events():
    reg, s = JobRegistry(), _session()
    j1 = reg.dispatch(s, "fact_check_slide", {"slide_index": 2, "claim": "x"})
    j2 = reg.dispatch(s, "draw_diagram", {"intent": "y", "format": "mermaid"})
    reg.complete(j1.job_id, {"summary": "claim is outdated"})
    reg.fail(j2.job_id, "QA failed twice")
    assert reg.get(j1.job_id).status == "completed" and reg.get(j1.job_id).result["summary"] == "claim is outdated"
    assert s.pending_events[-2] == "[Job job_1 completed: fact_check_slide on slide 2 - claim is outdated]"
    assert s.pending_events[-1] == "[Job job_2 failed: draw_diagram (mermaid) - QA failed twice]"
    with pytest.raises(ValueError):
        reg.complete(j1.job_id, {})


def test_jobs_filter_by_session_and_kind():
    reg, a, b = JobRegistry(), _session("a"), _session("b")
    reg.dispatch(a, "draw_diagram", {"intent": "1"})
    reg.dispatch(b, "fact_check_slide", {"slide_index": 0, "claim": "c"})
    assert [j.session_id for j in reg.jobs(kind="fact_check_slide")] == ["b"]
    assert len(reg.jobs(session_id="a")) == 1
    assert b.pending_events and len(a.pending_events) == 1
