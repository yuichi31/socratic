"""Prompts for the background workers (Visual Worker, Scribe, fact-check).
Kept apart from logic so they can be tuned alone."""

from __future__ import annotations

from typing import Optional

VISUAL_SYSTEM = (
    "You draw clear teaching diagrams for one student studying a slide deck. A diagram must make one idea "
    "obvious at a glance: few elements, short labels, nothing decorative. Return only the JSON requested."
)

MERMAID_RULES = (
    "Write Mermaid source (no ``` fences). Use ONLY `flowchart TD`, `flowchart LR`, `sequenceDiagram` or "
    "`classDiagram`. At most 12 nodes. Labels of 1-5 words. In flowcharts, put a node label containing "
    'punctuation in double quotes, e.g. A["CPU (core 0)"]; never quote sequenceDiagram message text (quotes are '
    "shown literally there). No styling, classDef, click, links, HTML or %%{init}%% directives."
)

SVG_RULES = (
    "Write one standalone SVG: <svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 800 500\" width=\"800\" "
    "height=\"500\">, first child a white background <rect width=\"800\" height=\"500\" fill=\"white\"/>. "
    "font-family sans-serif, font-size at least 16, dark text on light fills. Keep every label fully inside the "
    "canvas and inside its shape, never overlapping another label or line; use text-anchor=\"middle\" for centred "
    "labels. Draw arrows with a <marker> arrowhead. No <script>, <foreignObject>, <image>, external links, "
    "CSS imports or animation."
)


def diagram_prompt(
    intent: str,
    fmt: str,
    slide_text: str,
    chapter_title: Optional[str],
    depth: Optional[str],
    previous: Optional[tuple[str, str, str]] = None,
) -> str:
    lines = [
        f"Draw a diagram for this purpose: {intent}",
        f"Format: {fmt}. {MERMAID_RULES if fmt == 'mermaid' else SVG_RULES}",
    ]
    if chapter_title:
        lines.append(f"Chapter: {chapter_title}." + (f" Target depth: {depth}." if depth else ""))
    if slide_text:
        lines.append(f"Current slide text (for terminology):\n{slide_text}")
    if previous:
        source, problem, fix = previous
        lines.append(
            "Your previous attempt was rejected.\n"
            f"Problem: {problem}\nFix: {fix or 'address the problem'}\nPrevious source:\n{source}\n"
            "Write a corrected version (simplify if in doubt)."
        )
    lines.append("Return title (2-6 words), source, and caption (one sentence the tutor can say about it).")
    return "\n\n".join(lines)


def diagram_qa_prompt(intent: str, title: str) -> str:
    return (
        f'This image is a rendered teaching diagram titled "{title}", meant to show: {intent}\n'
        "Check it strictly: overlapping or clipped text, labels outside their shapes, arrows that are missing, "
        "broken or point nowhere, text too small to read, an empty or nearly empty image, or content that does "
        "not match the purpose. pass=true only if a student could read it without confusion. List each problem "
        "briefly, and give one concrete fix instruction (empty string when pass is true)."
    )


SCRIBE_SYSTEM = (
    "You keep concise study notes for one student, written for them to reread before an exam. "
    "Plain words, concrete analogies, no filler. Return only the JSON requested."
)


def notes_prompt(chapter_title: str, existing_bullets: list[str], transcript: str) -> str:
    have = "\n".join(f"- {b}" for b in existing_bullets[-12:]) or "(none yet)"
    return (
        f'Chapter: "{chapter_title}".\nNotes already taken for this chapter:\n{have}\n\n'
        f"New stretch of the tutoring conversation:\n{transcript}\n\n"
        "Write 0-5 NEW bullet points capturing what the student should remember from this stretch: key ideas in "
        "one sentence each, with the analogy or example used when there was one. Add a bullet starting "
        "'Watch out:' for any mistake the student made and its correction. Do not repeat existing notes. "
        "Return an empty list if nothing new was taught. "
        "Optionally also include `diagram_mermaid` (a compact 3-6 node `flowchart LR` or empty string if not needed, no fences) when a visual relationship helps."
    )


def summary_prompt(previous_summary: str, transcript: str, progress: str) -> str:
    return (
        "Write the running summary the tutor reads at the start of the student's next session "
        "(at most 150 words, third person, plain prose). Merge the previous summary with this session: what has "
        "been covered (with slide numbers), what the student understood well, what they still struggle with, "
        "and exactly where to resume. Drop details that no longer matter.\n\n"
        f"Previous summary:\n{previous_summary or '(first session)'}\n\n"
        f"Progress:\n{progress}\n\nThis session's conversation:\n{transcript}"
    )


FACT_CHECK_SYSTEM = (
    "You check claims from lecture slides against current, reliable sources found with web search. "
    "Be specific and brief."
)


def fact_check_prompt(claim: str, slide_text: str) -> str:
    return (
        f"Claim from a lecture slide: {claim}\n\nFull slide text for context:\n{slide_text or '(none)'}\n\n"
        "Search the web and decide whether the claim is still accurate today. Reply in exactly this format:\n"
        "VERDICT: supported | outdated | incorrect | unclear\n"
        "NOTE: one or two sentences giving the current, correct information (with numbers and dates when "
        "relevant)."
    )
