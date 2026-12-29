"""Rules that change a student's progress on a ProjectState.

Plain functions with no I/O, shared by the teacher's tools and the grader, so
there is exactly one implementation of each rule. Callers persist with
``StateManager.update_project(user_id, project_id, <one of these>)``.
"""

from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Optional, Sequence

from backend.curriculum.models import Assignment
from backend.knowledge.names import same_concept
from backend.state.models import (
    ConceptMastery, Depth, ExtraSlide, Misconception, NotesMode, ProjectState, SyllabusNode,
)

MASTERY_THRESHOLD = 0.8  # checkpoint score at or above this masters the chapter
DEPTHS: tuple[Depth, ...] = ("intuition", "implementation", "math")


def _concept_slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", name.strip().lower()).strip("_")[:48] or "concept"


def sync_chapter_concepts(chapter: SyllabusNode) -> None:
    """Ensure every string in ``chapter.key_concepts`` has a ``ConceptMastery`` entry."""
    existing = {c.name.strip().lower() for c in chapter.concepts}
    seen_ids = {c.concept_id for c in chapter.concepts}
    for term in chapter.key_concepts:
        clean = term.strip()
        if not clean or clean.lower() in existing:
            continue
        cid = _concept_slug(clean)
        if cid in seen_ids:
            cid = f"{cid}_{len(chapter.concepts) + 1}"
        seen_ids.add(cid)
        existing.add(clean.lower())
        chapter.concepts.append(ConceptMastery(concept_id=cid, name=clean))


def record_misconception(
    project: ProjectState, chapter_id: Optional[str], concept: str, description: str, slide: Optional[int] = None
) -> dict:
    """Log a misconception once per (chapter, concept); repeats return the existing id."""
    chapter = chapter_id or "unassigned"
    for m in project.open_misconceptions:
        if m.chapter_id == chapter and m.concept.strip().lower() == concept.strip().lower():
            return {"status": "already_logged", "misconception_id": m.id}
    misconception = Misconception(
        id=f"misc_{len(project.misconceptions) + 1:02d}",
        chapter_id=chapter,
        concept=concept.strip(),
        description=description.strip(),
        logged_at_slide=slide,
    )
    project.misconceptions.append(misconception)
    return {"status": "logged", "misconception_id": misconception.id}


def resolve_misconception(project: ProjectState, misconception_id: str, resolved: bool = True) -> dict:
    """Mark a logged misconception resolved (or reopen it), matching by id or concept name."""
    target = misconception_id.strip().lower()
    for m in project.misconceptions:
        if m.id.lower() == target or m.concept.strip().lower() == target:
            m.status = "resolved" if resolved else "open"
            return {"status": m.status, "misconception_id": m.id, "concept": m.concept}
    return {"status": "not_found", "misconception_id": misconception_id}


def _recompute_chapter_score(chapter: SyllabusNode) -> None:
    assessed = [c.score for c in chapter.concepts if c.attempts > 0 or c.score > 0]
    if assessed:
        mean_score = round(sum(assessed) / len(assessed))
        chapter.mastery_score = max(chapter.mastery_score, mean_score) if chapter.mastery_status == "mastered" else mean_score


def known_share(project: ProjectState) -> int:
    """How much of a topic the student has shown they know, 0 to 100. An idea nobody asked about counts as not known, so
    this climbs idea by idea. The browser works out the same during a lesson (frontend/src/study/known.ts)."""
    return round(sum(_known_of(c) for c in project.syllabus) / len(project.syllabus)) if project.syllabus else 0


def _known_of(chapter: SyllabusNode) -> float:
    passed = (chapter.mastery_score or 100) if chapter.mastery_status == "mastered" else 0
    if not chapter.concepts:
        return passed or chapter.mastery_score
    return max(passed, sum(c.score for c in chapter.concepts if c.attempts > 0 or c.score > 0) / len(chapter.concepts))


def concept_meant(chapter: SyllabusNode, name: str) -> Optional[ConceptMastery]:
    """The chapter's concept a name or a description stands for: the same words, a known synonym, or the best overlap."""
    lower = name.lower()
    for c in chapter.concepts:
        mine = c.name.strip().lower()
        if mine == lower or lower in mine or mine in lower or same_concept(c.name, name):
            return c
    said = set(re.findall(r"\w{4,}", lower))
    share = lambda c: len(said & (own := set(re.findall(r"\w{4,}", c.name.lower())))) / max(1, len(own))  # noqa: E731
    best = max(chapter.concepts, key=share, default=None)
    return best if best is not None and share(best) >= 0.5 else None


def record_concept_evidence(
    project: ProjectState, chapter_id: Optional[str], concept_name: str, score: float, *, add: bool = False
) -> dict:
    """Record probe or checkpoint evidence for one subtopic/concept inside a chapter. ``add``: a name the chapter doesn't
    have yet joins it (a chapter quiz found an idea the outline missed); otherwise such evidence is left out."""
    chapter = project.chapter(chapter_id) if chapter_id else (project.syllabus[0] if project.syllabus else None)
    if chapter is None:
        return {"status": "no_chapter"}
    sync_chapter_concepts(chapter)
    needle = concept_name.strip()
    if not needle:
        return {"status": "skipped"}

    target = concept_meant(chapter, needle)
    if target is None and chapter.key_concepts and not (add and len(needle.split()) <= 4):
        return {"status": "no_match"}
    if target is None:
        cid = _concept_slug(needle)
        if any(c.concept_id == cid for c in chapter.concepts):
            cid = f"{cid}_{len(chapter.concepts) + 1}"
        target = ConceptMastery(concept_id=cid, name=needle[:64])
        chapter.concepts.append(target)
        if len(chapter.key_concepts) < 10 and needle not in chapter.key_concepts:
            chapter.key_concepts.append(needle[:64])

    pct = max(0, min(100, round(score * 100)))
    target.score = pct if target.attempts == 0 else max(0, min(100, round(0.45 * target.score + 0.55 * pct)))
    target.attempts += 1
    if score >= MASTERY_THRESHOLD:
        target.correct += 1
    target.last_assessed_at = datetime.now(timezone.utc).isoformat(timespec="seconds")

    if chapter.mastery_status == "not_started":
        chapter.mastery_status = "in_progress"
    _recompute_chapter_score(chapter)
    return {"status": "updated", "concept_id": target.concept_id, "score": target.score, "chapter_score": chapter.mastery_score}


def set_chapter_depth(project: ProjectState, chapter_id: str, depth: Depth) -> dict:
    chapter = project.chapter(chapter_id)
    if chapter is None:
        known = [c.chapter_id for c in project.syllabus]
        return {"status": "error", "error": f"unknown chapter {chapter_id!r}; known: {known}"}
    chapter.depth = depth
    return {"status": "updated", "chapter_id": chapter.chapter_id, "depth": depth}


def apply_calibration(project: ProjectState, target_depth: Depth, baseline: str = "") -> dict:
    """Record the student's target depth and baseline; every chapter starts at that depth."""
    project.target_depth = target_depth
    if baseline.strip():
        project.baseline = baseline.strip()
    for chapter in project.syllabus:
        chapter.depth = target_depth
    return {"status": "calibrated", "target_depth": target_depth}


def update_mastery(project: ProjectState, chapter_id: str, score: float) -> str:
    """Mastered once a checkpoint scores >= MASTERY_THRESHOLD; never un-mastered by a later attempt."""
    chapter = project.chapter(chapter_id)
    if chapter is None:
        return "unknown"
    pct = max(0, min(100, round(score * 100)))
    chapter.mastery_score = max(chapter.mastery_score, pct)
    sync_chapter_concepts(chapter)
    for cm in chapter.concepts:
        if cm.attempts == 0:
            cm.score = max(cm.score, pct)
    if score >= MASTERY_THRESHOLD:
        chapter.mastery_status = "mastered"
    elif chapter.mastery_status != "mastered":
        chapter.mastery_status = "in_progress"
    return chapter.mastery_status


MAX_SLIDE_NOTE_BULLETS = 30
MAX_SLIDE_NOTE_CHARS = 400
FULL_PAGE = 6  # notes on one slide after which the Scribe adds no more: what matters is there by then
SAME_NOTE = 0.5  # share of the shorter note's words that make it the same note again
_FILLER = frozenset("watch that this with from when they their your never does have will must only even than more instead against "
                    "because into which what these those then also".split())


def _clean_bullet(text: str) -> str:
    return " ".join(text.replace("\n", " ").split()).lstrip("-*• ").strip()[:MAX_SLIDE_NOTE_CHARS]


def _norm_bullet(text: str) -> str:
    return re.sub(r"[\s.!?;:]+$", "", text.strip().lower())


def same_note(a: str, b: str) -> bool:
    """Do two notes say the same thing? "Prices are not fixed at par" is "Do not assume prices stay at par"."""
    x, y = ({w[:5] for w in re.findall(r"[a-z]{4,}", t.lower()) if w not in _FILLER} for t in (a, b))
    return _norm_bullet(a) == _norm_bullet(b) or len(x & y) >= max(2, SAME_NOTE * min(len(x), len(y)))


def set_slide_notes(project: ProjectState, slide_index: int, bullets: Sequence[str]) -> list[str]:
    """Replace the point-form notes list for one 0-based slide index cleanly."""
    cleaned: list[str] = []
    for raw in bullets:
        item = _clean_bullet(raw)
        if item:
            cleaned.append(item)
        if len(cleaned) >= MAX_SLIDE_NOTE_BULLETS:
            break
    key = str(max(0, slide_index))
    if cleaned:
        project.slide_notes[key] = cleaned
    else:
        project.slide_notes.pop(key, None)
    return cleaned


def merge_slide_notes(project: ProjectState, slide_index: int, bullets: Sequence[str]) -> int:
    """Add the Scribe's bullets under one slide: only what isn't there yet in other words, and only until the page is full."""
    key = str(max(0, slide_index))
    existing = list(project.slide_notes.get(key, []))
    added = 0
    for raw in bullets:
        if len(existing) >= FULL_PAGE:
            break
        item = _clean_bullet(raw)
        if item and not any(same_note(item, b) for b in existing):
            existing.append(item)
            added += 1
    if existing:
        project.slide_notes[key] = existing
    return added


def set_notes_mode(project: ProjectState, mode: NotesMode) -> NotesMode:
    project.notes_mode = mode
    return mode


# recaps


def recap_span(project: ProjectState, slide_index: int) -> Optional[tuple[SyllabusNode, int, int]]:
    """The chapter and (first, last) slides of the recap span that contains ``slide_index``."""
    chapter = project.chapter_for_slide(slide_index)
    if chapter is None:
        return None
    for first, last in chapter.recap_segments():
        if first <= slide_index <= last:
            return chapter, first, last
    return None


def existing_recap(project: ProjectState, chapter_id: str, first: int, last: int) -> Optional[Assignment]:
    return next(
        (a for a in project.assignments
         if a.kind == "recap" and a.chapter_id == chapter_id and a.slide_range == (first, last)),
        None,
    )


def existing_quick_check(project: ProjectState, first: int, last: int, open_only: bool = False) -> Optional[Assignment]:
    """The latest quick check on slides ``first..last``; with ``open_only``, only one still to be answered."""
    return next(
        (a for a in reversed(project.assignments)
         if a.kind == "quick_check" and a.slide_range == (first, last) and (a.status == "open" or not open_only)),
        None,
    )


MIN_QUICK_CHECKS_FOR_MASTERY = 3  # one or two single questions say too little about a whole chapter


def chapter_mastery_evidence(project: ProjectState, graded: Assignment) -> Optional[float]:
    """The score that counts toward chapter mastery after ``graded``, or None if it doesn't count yet.

    A checkpoint covers the whole chapter, so it counts as is. A recap covers one span, so the chapter only
    counts once its last span is graded, as the mean of each span's latest graded recap. Quick checks are single
    questions: they count, as their mean, once there are MIN_QUICK_CHECKS_FOR_MASTERY of them.
    """
    if graded.kind == "quick_check":
        done = [a for a in project.assignments
                if a.kind == "quick_check" and a.chapter_id == graded.chapter_id and a.status == "graded"]
        if len(done) < MIN_QUICK_CHECKS_FOR_MASTERY:
            return None
        return sum(a.score or 0.0 for a in done) / len(done)
    if graded.kind != "recap":
        return graded.score
    chapter = project.chapter(graded.chapter_id) if graded.chapter_id else None
    if chapter is None:
        return None
    scores = []
    for first, last in chapter.recap_segments():
        done = [a for a in project.assignments if a.kind == "recap" and a.chapter_id == chapter.chapter_id
                and a.slide_range == (first, last) and a.status == "graded"]
        if not done:
            return None
        scores.append(done[-1].score or 0.0)
    return sum(scores) / len(scores)


MAX_EXTRA_SLIDES = 40  # a lecture that makes this many extra slides is better served by a new deck


def record_extra_slide(project: ProjectState, extra: ExtraSlide) -> None:
    """Keep an extra slide, dropping the oldest extras once the cap is reached."""
    project.extra_slides = (project.extra_slides + [extra])[-MAX_EXTRA_SLIDES:]


def remove_extra_slide(project: ProjectState, extra_id: str) -> Optional[ExtraSlide]:
    """Remove one extra slide; returns it, or None when there is no such extra."""
    found = next((e for e in project.extra_slides if e.extra_id == extra_id), None)
    if found is not None:
        project.extra_slides = [e for e in project.extra_slides if e.extra_id != extra_id]
    return found
