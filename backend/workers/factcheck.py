"""``fact_check_slide`` job: check a slide's claim against the live web.

One grounded call (Google Search grounding) on ``teacher_fast``. The reply is
two labelled lines (VERDICT / NOTE), parsed by ``parse_verdict``; the sources
come from the grounding metadata, not from the model's text, so URLs are
never invented. The result is stored as a ``Citation`` on the project and
announced to the Teacher (it mentions the correction on its next turn).
"""

from __future__ import annotations

import re
from datetime import datetime, timezone

from backend.jobs.registry import Job, JobContext
from backend.llm.schemas import CanonicalMessage, TextPart
from backend.state.models import Citation, CitationSource, ProjectState
from backend.workers import prompts

VERDICTS = ("supported", "outdated", "incorrect", "unclear")
MAX_SOURCES = 5
MAX_CITATIONS = 100


def parse_verdict(text: str) -> tuple[str, str]:
    """(verdict, note) from the model's reply; unknown verdicts become "unclear"."""
    verdict_match = re.search(r"VERDICT:\s*\**\s*([a-zA-Z_]+)", text)
    verdict = verdict_match.group(1).lower() if verdict_match else "unclear"
    if verdict not in VERDICTS:
        verdict = "unclear"
    note_match = re.search(r"NOTE:\s*(.+)", text, re.DOTALL)
    note = note_match.group(1) if note_match else re.sub(r"VERDICT:.*", "", text)
    return verdict, " ".join(note.replace("*", "").split())[:600]


def save_citation(project: ProjectState, citation: Citation) -> None:
    kept = [c for c in project.citations
            if not (c.slide_index == citation.slide_index and c.claim.strip().lower() == citation.claim.strip().lower())]
    project.citations = (kept + [citation])[-MAX_CITATIONS:]


async def fact_check_slide(job: Job, ctx: JobContext) -> dict:
    services, session = ctx.services, ctx.session
    slide_index: int = job.payload["slide_index"]
    claim: str = job.payload["claim"]
    slide = services.slides.get(session.user_id, session.project_id, slide_index)
    response = await services.router.generate(
        "teacher_fast",
        [CanonicalMessage(role="user", parts=[TextPart(text=prompts.fact_check_prompt(claim, slide.text if slide else ""))])],
        system=prompts.FACT_CHECK_SYSTEM, grounded=True, purpose="factcheck",
    )
    verdict, note = parse_verdict(response.text)
    citation = Citation(
        slide_index=slide_index, claim=claim, verdict=verdict, note=note,  # type: ignore[arg-type]
        sources=[CitationSource(title=s.title, url=s.url) for s in response.sources[:MAX_SOURCES]],
        checked_at=datetime.now(timezone.utc).isoformat(),
    )
    services.state.update_project(session.user_id, session.project_id, lambda p: save_citation(p, citation))
    return {
        "summary": f"{verdict}: {note}" if note else verdict,
        "verdict": verdict,
        "sources": len(citation.sources),
    }
