"""Every prompt the curriculum uses, in one place so they can be tuned without
touching logic. Output shapes are enforced by the JSON schemas next to each
caller, not by wording here."""

from __future__ import annotations

CURRICULUM_SYSTEM = (
    "You design and grade study material for one student learning from their own slide deck. "
    "Be precise and technically correct. Prefer questions that test understanding (predict, explain why, "
    "spot the flaw) over recall of wording. Return only the JSON requested."
)

DEPTH_GUIDE = {
    "intuition": "intuition: mental models and analogies; no heavy maths or code",
    "implementation": "implementation: how it is built and used; code, algorithms, concrete numbers",
    "math": "math: derivations, formulas, complexity and proofs",
}


SYLLABUS_SYSTEM = (
    "You are the professor who will teach this deck one-on-one. Before teaching, you work out why it matters, "
    "what it assumes the student already knows, and what the student should be able to do afterwards. "
    "You are concrete and technically precise. Return only the JSON requested."
)


def syllabus_prompt(title: str, total: int, outline: str) -> str:
    return (
        f"Prepare to teach the deck \"{title}\" ({total} slides).\n\n"
        "BRIEF (the whole deck):\n"
        "- audience: who this is for and the level it assumes, in one sentence.\n"
        "- big_idea: the one sentence a student should remember.\n"
        "- why: one or two sentences on the concrete problem this material solves and what goes wrong without it. "
        "Use the deck's own motivation if it has one; otherwise supply the professor's.\n"
        "- hook: a specific scenario, puzzle or failure to open the first session with.\n"
        "- prerequisites: the 2-5 things the deck assumes the student already knows (not what it teaches). "
        "For each: why_needed (where the deck relies on it), refresher (what to recall, readable in 15 "
        "seconds), check_question (a quick question that reveals whether the student has it).\n"
        "- objectives: 3-5 measurable outcomes starting with a verb (explain, derive, compute, choose, design, "
        "diagnose); never 'understand' or 'learn about'.\n\n"
        "CHAPTERS: split the slides into 2-8 chapters of consecutive slides, each one coherent topic a student "
        "could be tested on, in order. For each: title; first_slide and last_slide (1-based, inclusive); a "
        "summary of at most 15 words; why (what it is needed for, at most 15 words); 2-3 objectives; prerequisites "
        "(what it builds on, from earlier chapters or the brief); misconceptions (the wrong beliefs students "
        "typically bring to this material, stated as the belief); 3-8 key_concepts: exact technical terms as "
        "written on the slides (also used to improve speech recognition); recap_after: in a chapter longer than "
        "8 slides, the 1-based slides after which a natural unit ends and a short recap quiz fits (otherwise []; "
        "the chapter's end always gets one).\n"
        "Administrative slides (logistics, grading, readings) belong to the chapter they sit in but are not "
        "concepts.\n\n"
        f"Slides:\n{outline}"
    )


def checkpoint_prompt(
    chapter_title: str, depth: str, slide_text: str, misconceptions: list[str], previous_prompts: list[str]
) -> str:
    lines = [
        f"Write a short chapter checkpoint for \"{chapter_title}\" at {DEPTH_GUIDE.get(depth, depth)} depth.",
        "Write 3 to 5 items of rising difficulty (difficulty 1, then 2, then 3):",
        "- at least one short_answer (rubric: the specific points a full-credit answer must make)",
        "- at least one fill_blank: a sentence, formula or code snippet with each gap written as ___ and one "
        "blanks entry per gap, in order (answer = exact expected text; accept = other correct spellings). "
        "Set code=true when the template is code. Gaps must have one short unambiguous answer.",
        "- one whiteboard item when the chapter has a structure worth drawing from memory (a pipeline, "
        "data flow, memory layout); rubric lists what the sketch must show",
        "Only use facts from the slides below or standard knowledge consistent with them.",
    ]
    if misconceptions:
        lines.append("Target these logged misconceptions directly:\n- " + "\n- ".join(misconceptions))
    if previous_prompts:
        lines.append("Do not repeat these earlier questions:\n- " + "\n- ".join(previous_prompts))
    lines.append(f"\nChapter slides:\n{slide_text}")
    return "\n".join(lines)


def recap_prompt(
    chapter_title: str, depth: str, first: int, last: int, n: int, key_concepts: list[str], slide_text: str,
    misconceptions: list[str], previous_prompts: list[str],
) -> str:
    lines = [
        f"Write a recap quiz of exactly {n} questions on slides {first + 1}-{last + 1} of \"{chapter_title}\", "
        f"at {DEPTH_GUIDE.get(depth, depth)} depth. The student has just been taught these slides.",
        "Purpose: check they can USE the ideas, not recall slide wording. Set every question in a NEW situation: "
        "a different system, dataset, company, experiment or physical setup, or new numbers, that does not "
        "appear on the slides. Prefer real-world scenarios. Never copy a slide's example. A question is at most 45 words, an option "
        "at most 12.",
        "Mix: about half `mcq`, the rest open-ended `short_answer`; difficulty rising from 1 to 3.",
        "- mcq: 4 options, exactly one correct (`correct` = its 0-based index; vary its position and don't make it "
        "the longest). Every wrong option is what a student holding one specific misconception would pick. Give, "
        "for every option in order, `explanations` (one sentence of at most 20 words with the reason itself) and "
        "`option_misconceptions` (the wrong belief that leads to it; \"\" for the correct option).",
        "- short_answer: predict, explain why, compute, compare or diagnose. `rubric` = the points a full-credit "
        "answer makes, including the numeric answer if there is one. Leave `options`, `explanations` and "
        "`option_misconceptions` empty and set `correct` to -1. For mcq, `rubric` is \"\".",
        "- concept: the key concept each question tests"
        + (f", using these names where they fit: {', '.join(key_concepts)}." if key_concepts else "."),
        "Compute every number you use and check it. Only use facts consistent with the slides or standard knowledge.",
    ]
    if misconceptions:
        lines.append("The student showed these misconceptions; target them directly:\n- " + "\n- ".join(misconceptions))
    if previous_prompts:
        lines.append("Do not repeat these earlier questions:\n- " + "\n- ".join(previous_prompts[-30:]))
    lines.append(f"\nSlides taught:\n{slide_text}")
    return "\n".join(lines)


QUICK_CHECK_KINDS = {
    "mcq": "- One `mcq`: 3 or 4 options, exactly one correct (`correct` = its 0-based index; vary its position and "
    "don't make it the longest). Every wrong option is what a student holding one specific misconception would pick. "
    "Give, for every option in order, `explanations` (one sentence of at most 20 words with the reason itself; never open with "
    "'Correct' or 'Incorrect', the card already says so) and "
    "`option_misconceptions` (the wrong belief that leads to it; \"\" for the correct option). `rubric` is \"\".",
    "short_answer": "- One `short_answer` that a sentence or two can answer: predict, explain why, compute or "
    "diagnose. `rubric` = the points a full-credit answer makes. Leave `options`, `explanations` and "
    "`option_misconceptions` empty and set `correct` to -1.",
}


def quick_check_prompt(
    chapter_title: str, depth: str, first: int, last: int, kind: str, key_concepts: list[str], slide_text: str,
    misconceptions: list[str], previous_prompts: list[str],
) -> str:
    span = f"slide {first + 1}" if first == last else f"slides {first + 1}-{last + 1}"
    lines = [
        f"Write exactly 1 question on {span} of \"{chapter_title}\", at {DEPTH_GUIDE.get(depth, depth)} depth. It "
        "appears as a card in the middle of the lesson, right after the student was taught this.",
        "Purpose: find out whether the one idea that matters most here has landed, before moving on. Ask them to "
        "predict or apply it in a small NEW situation with new numbers, not to recall wording. It must be answerable "
        "in under a minute. The question is at most 35 words; each option at most 12 words.",
        QUICK_CHECK_KINDS[kind],
        "- concept: the key concept it tests"
        + (f", using one of these names if it fits: {', '.join(key_concepts)}." if key_concepts else "."),
        "Compute every number you use and check it. Only use facts consistent with the slides or standard knowledge.",
    ]
    if misconceptions:
        lines.append("The student showed these misconceptions; test one if it fits:\n- " + "\n- ".join(misconceptions))
    if previous_prompts:
        lines.append("Do not repeat these earlier questions:\n- " + "\n- ".join(previous_prompts[-20:]))
    lines.append(f"\nJust taught:\n{slide_text}")
    return "\n".join(lines)


def exam_prompt(deck_title: str, chapters: str, misconceptions: list[str], depth: str) -> str:
    lines = [
        f"Write the final exam for \"{deck_title}\" at {DEPTH_GUIDE.get(depth, depth)} depth.",
        "Write 4 to 6 items:",
        "- one short_answer aimed squarely at each logged misconception below (up to 3), asking the student to "
        "explain the correct idea",
        "- at least two short_answer synthesis questions that need ideas from two or more chapters together",
        "- exactly one teach_back item, last: the student explains one central concept aloud as if teaching "
        "it, while drawing it on a blank whiteboard; rubric lists what the explanation and drawing must cover",
        "Difficulty 2 or 3 throughout.",
        f"\nChapters:\n{chapters}",
    ]
    if misconceptions:
        lines.append("\nLogged misconceptions:\n- " + "\n- ".join(misconceptions))
    return "\n".join(lines)


def grade_text_prompt(question: str, rubric: str, answer: str, depth: str) -> str:
    return (
        f"Grade this answer at {DEPTH_GUIDE.get(depth, depth)} depth.\n\nQuestion: {question}\n\n"
        f"Rubric (what full credit needs): {rubric}\n\nStudent answer: {answer}\n\n"
        "score: 0 to 1 (1 = every rubric point, correctly; partial credit for partial coverage; 0 if wrong "
        "or empty). feedback: at most 2 short sentences (30 words) to the student: what was right, then exactly what was "
        "missing or wrong. If the answer reveals a specific wrong belief (not just a gap), name it in "
        "misconception_concept (2-5 words) and misconception_description (one sentence); otherwise leave both empty."
    )


def grade_sketch_prompt(question: str, rubric: str, depth: str) -> str:
    return (
        f"The attached image is the student's whiteboard sketch, drawn from memory, at "
        f"{DEPTH_GUIDE.get(depth, depth)} depth.\n\nTask: {question}\n\nRubric: {rubric}\n\n"
        "Check every element: boxes, labels, arrow directions, ordering. Rough drawing is fine; wrong "
        "structure is not. score 0 to 1; feedback of at most 2 short sentences naming exactly what is wrong or missing. "
        "Name a misconception only if the sketch shows a specific wrong belief."
    )


def grade_teach_back_prompt(question: str, rubric: str, transcript: str, depth: str) -> str:
    return (
        f"The student taught this concept aloud while drawing on a blank whiteboard (image attached), at "
        f"{DEPTH_GUIDE.get(depth, depth)} depth.\n\nTask: {question}\n\nRubric: {rubric}\n\n"
        f"Transcript of what they said:\n{transcript or '(nothing was said)'}\n\n"
        "Judge the explanation and the drawing together: correct, complete, in a sensible order, and clear "
        "enough that a newcomer would learn the idea. score 0 to 1; feedback of at most 2 short sentences; name a "
        "misconception only if they stated or drew something specifically wrong."
    )
