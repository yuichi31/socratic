"""Rules that change a student's progress on a ProjectState.

Plain functions with no I/O, shared by the teacher's tools and the grader, so
there is exactly one implementation of each rule. Callers persist with
``StateManager.update_project(user_id, project_id, <one of these>)``.
"""

from __future__ import annotations

from typing import Optional

from backend.state.models import Depth, Misconception, ProjectState

MASTERY_THRESHOLD = 0.8  # checkpoint score at or above this masters the chapter
DEPTHS: tuple[Depth, ...] = ("intuition", "implementation", "math")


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
    if score >= MASTERY_THRESHOLD:
        chapter.mastery_status = "mastered"
    elif chapter.mastery_status != "mastered":
        chapter.mastery_status = "in_progress"
    return chapter.mastery_status
