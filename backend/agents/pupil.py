"""Swapped seats: the student teaches, and the app plays a pupil who knows nothing but what they are told.

People learn a thing better when they have to teach it, and best when the pupil's own test shows what the teaching left
out ("teachable agents", such as Betty's Brain). So:

* The pupil comes in with a wrong idea: one the student had themselves when there is one, otherwise one that people
  usually bring to the chapter. It takes a reason to change its mind, not a "no".
* It then sits a short quiz it can only answer from what it was told. Every answer has to quote the teacher; a quote the
  teacher never said, or none, counts for nothing (``_was_said``), so the model can't let its own knowledge slip in.
* Its mark is the student's mark: it counts as evidence for the concept, and settles the wrong idea if that was theirs.
"""

from __future__ import annotations

import re
from typing import AsyncIterator, Literal, Optional, Sequence

from pydantic import BaseModel, Field

from backend.agents.sentences import SentenceSplitter
from backend.agents.teacher import SentenceEvent, TeacherTurnResult, TurnDone
from backend.curriculum.grading import verdict_for
from backend.curriculum.models import Verdict
from backend.curriculum.progress import concept_meant
from backend.llm.router import ModelRouter
from backend.llm.schemas import CanonicalMessage, TextDelta, TextPart
from backend.llm.structured import generate_json
from backend.state.models import ProjectState, PupilVisit

NAME = "Pip"
VOICE = "Leda"  # young; none of the tutor's voices
VOICE_STYLE = "A curious eleven-year-old thinking aloud: light, a little unsure, pausing before a guess."
QUESTIONS = 3
MAX_LINES = 40  # of a visit, in the model's context
MAX_LECTURE_CHARS = 6000
SAID_SHARE = 0.7  # of a quote's words the teacher must have said

ARRIVES = "[You sit down with your teacher. Say in one sentence what you think {concept} is about, then ask the thing that makes no sense to you.]"


def persona(visit: PupilVisit, topic: str) -> str:
    believes = (f'What you think is true, and act on until your teacher gives you a reason to drop it: "{visit.belief}"' if visit.belief
                else "You have only a rough guess, from what the words sound like.")
    return "\n".join([
        f'You are {NAME}, a bright pupil who is new to "{topic}". The person you talk to is teaching you {visit.concept}. You have seen no slides.',
        believes,
        "- One or two short spoken sentences, at most 30 words. No lists, no formatting.",
        "- You know everyday things and what your teacher has said in this conversation, nothing else. Never bring in the right "
        "explanation, a technical word or a number they haven't given you, even if you could.",
        "- Take what they say literally. Say back in your own words what you now think, with any mistake their words lead to, then ask "
        "about the one thing that still doesn't fit: a why, a what-if, or a small case where your idea and theirs disagree.",
        "- A bare 'no' or a bare fact doesn't change your mind: say what still bothers you. A reason does: then say what you had wrong, and "
        "try the new idea on a small case.",
        "- Once it makes sense, say so plainly instead of asking for more.",
        "- Don't praise your teacher, don't teach, and don't speak about yourself as a program.",
    ])


def visit_for(project: ProjectState, slide_index: int, met: Sequence[str] = ()) -> PupilVisit:
    """What to have the student teach here, and what the pupil gets wrong about it. ``met``: beliefs used before."""
    chapter = project.chapter_for_slide(slide_index)
    if chapter is None:
        return PupilVisit(name=NAME, concept=project.title or "this topic")

    def about(text: str) -> str:
        concept = concept_meant(chapter, text) if chapter.concepts else None
        return concept.name if concept else next((k for k in chapter.key_concepts if k.lower() in text.lower()), chapter.title)

    own = [m for m in reversed(project.misconceptions) if m.chapter_id == chapter.chapter_id and m.description not in met]
    own.sort(key=lambda m: m.status != "open")  # what is still open first; then what they once got wrong themselves
    if own:
        return PupilVisit(name=NAME, concept=about(own[0].concept), belief=own[0].description, chapter_id=chapter.chapter_id, misconception_id=own[0].id)
    usual = next((b for b in chapter.misconceptions if b.strip() and b not in met), "")
    if usual:
        return PupilVisit(name=NAME, concept=about(usual), belief=usual, chapter_id=chapter.chapter_id)
    weakest = min((c for c in chapter.concepts if c.attempts), key=lambda c: c.score, default=None)
    return PupilVisit(name=NAME, concept=weakest.name if weakest else (chapter.key_concepts or [chapter.title])[0], chapter_id=chapter.chapter_id)


class PupilAgent:
    def __init__(self, router: ModelRouter, role: str = "teacher_fast") -> None:
        self.router = router
        self.role = role

    async def stream_turn(self, visit: PupilVisit, topic: str, said: Optional[str], turn_id: str) -> AsyncIterator[SentenceEvent | TurnDone]:
        """The pupil's reply, sentence by sentence, as the tutor's is. ``said`` None: it has just arrived."""
        if said is not None:
            visit.lines.append(("teacher", said))
        messages = [CanonicalMessage(role="user", parts=[TextPart(text=ARRIVES.format(concept=visit.concept))])]
        for who, text in visit.lines[-MAX_LINES:]:
            messages.append(CanonicalMessage(role="user" if who == "teacher" else "assistant", parts=[TextPart(text=text)]))
        splitter, spoken = SentenceSplitter(), []
        finished = False
        try:
            async for event in self.router.stream(self.role, messages, system=persona(visit, topic), purpose="pupil.reply"):  # type: ignore[arg-type]
                if isinstance(event, TextDelta):
                    for sentence in splitter.feed(event.text):
                        spoken.append(sentence)
                        yield SentenceEvent(turn_id, len(spoken) - 1, sentence)
            for sentence in splitter.flush():
                spoken.append(sentence)
                yield SentenceEvent(turn_id, len(spoken) - 1, sentence)
            finished = True
        finally:
            if spoken:
                visit.lines.append(("pupil", " ".join(spoken)))
            elif said is not None and not finished:
                visit.lines.pop()  # nothing came back, so the student can say it again
        yield TurnDone(TeacherTurnResult(turn_id, " ".join(spoken), "PUPIL", model_calls=1))


# --- the quiz ---


class PupilAnswer(BaseModel):
    question: str
    answer: str
    heard: str = ""  # the teacher's words it comes from
    verdict: Verdict
    note: str = ""  # what in the teaching did it, or was missing


class PupilPaper(BaseModel):
    """The marked quiz."""

    concept: str
    belief: str = ""
    changed: bool = False  # the wrong idea it came with is gone
    score: float
    answers: list[PupilAnswer]


class PaperQuestion(BaseModel):
    question: str
    rubric: str


class _Questions(BaseModel):
    questions: list[PaperQuestion] = Field(default_factory=list)


class _Answer(BaseModel):
    heard: str = ""
    answer: str


class _Answers(BaseModel):
    answers: list[_Answer] = Field(default_factory=list)


class _Mark(BaseModel):
    score: float
    note: str = ""


class _Marks(BaseModel):
    marks: list[_Mark] = Field(default_factory=list)


def _list_schema(name: str, **fields: str) -> dict:
    item = {"type": "object", "properties": {k: {"type": t} for k, t in fields.items()}, "required": list(fields)}
    return {"type": "object", "properties": {name: {"type": "array", "items": item}}, "required": [name]}


async def write_questions(router: ModelRouter, visit: PupilVisit, topic: str, lecture: str) -> list[PaperQuestion]:
    belief = f'The first question decides whether this wrong idea is gone: "{visit.belief}". ' if visit.belief else ""
    prompt = (
        f'A pupil is being taught {visit.concept} (from a lecture on "{topic}") in a conversation of a few minutes. Write {QUESTIONS} short '
        f"questions for the quiz afterwards. {belief}The others ask for the reason behind it, and for what happens in a small new case.\n"
        "Each can be answered in one or two sentences by someone who was taught this one idea well, without any fact the lecture doesn't "
        "give. At most 25 words each, in words an eleven-year-old follows. `rubric`: what a full answer says, in at most 25 words.\n\n"
        f"The lecture:\n{lecture[:MAX_LECTURE_CHARS] or visit.concept}")
    reply = await generate_json(router, "scribe_fast", [TextPart(text=prompt)], _list_schema("questions", question="string", rubric="string"), _Questions,
                                system="You write fair, concrete questions. Return only the JSON requested.", purpose="pupil.questions")
    if not reply.questions:
        raise ValueError("no quiz questions were written")
    return reply.questions[:QUESTIONS]


def _was_said(quote: str, lines: Sequence[str]) -> bool:
    """A quote may join things said at different moments, but each sentence of it has to come from one of them."""
    told = [set(re.findall(r"\w+", line.lower())) for line in lines]
    pieces = [re.findall(r"\w+", piece) for piece in re.split(r"[.!?;\u2026\n]+", quote.lower())]
    said = sum(max((sum(w in line for w in words) for line in told), default=0) for words in pieces
               if any(sum(w in line for w in words) >= SAID_SHARE * len(words) for line in told))
    total = sum(map(len, pieces))
    return total > 0 and said >= SAID_SHARE * total


async def sit_quiz(router: ModelRouter, visit: PupilVisit, topic: str, questions: Sequence[PaperQuestion]) -> PupilPaper:
    taught = [text for who, text in visit.lines if who == "teacher"]
    numbered = "\n".join(f"{i}. {q.question}" for i, q in enumerate(questions, 1))
    prompt = (
        "Everything your teacher told you, word for word:\n" + "\n".join(f'- "{t}"' for t in taught) +
        f"\n\nNow you sit a quiz, alone. Answer all {len(questions)} questions in order:\n{numbered}\n\n"
        "`heard`: copy the words of your teacher that your answer rests on, exactly as they said them. If nothing they said helps, leave it empty.\n"
        "`answer`: your answer in at most 25 words, in your own voice, going only as far as those words take you. With nothing heard, fall back "
        "on what you thought before, or say you don't know.")
    reply = await generate_json(router, "teacher_fast", [TextPart(text=prompt)], _list_schema("answers", heard="string", answer="string"), _Answers,
                                system=persona(visit, topic), purpose="pupil.answers")
    answers: list[_Answer] = []
    for i in range(len(questions)):
        given = reply.answers[i] if i < len(reply.answers) else _Answer(answer="")
        if given.heard.strip() and not _was_said(given.heard, taught):
            given = _Answer(answer="I don't know. We didn't get to that.")  # it knew that from somewhere else
        answers.append(given if given.answer.strip() else _Answer(answer="I don't know."))

    sheet = "\n\n".join(f"Question {i}: {q.question}\nA full answer: {q.rubric}\n{NAME}'s answer: {a.answer}\nIt rests on: "
                        + (f'"{a.heard}"' if a.heard.strip() else "nothing the teacher said")
                        for i, (q, a) in enumerate(zip(questions, answers), 1))
    marks = await generate_json(
        router, "deep_grader",
        [TextPart(text=f"{NAME} was taught {visit.concept} by a student and then sat this quiz. Mark every answer, in order.\n\n{sheet}\n\n"
                       "`score`: 0 to 1 (1 = says what a full answer says, in whatever words; partial credit for part of it; 0 for wrong, don't know, "
                       "or resting on nothing the teacher said).\n"
                       "`note`: to the student who did the teaching, at most 16 words, as \"you\": which of your words did it, or exactly what you left "
                       "out or said wrong.")],
        _list_schema("marks", score="number", note="string"), _Marks,
        system="You mark strictly and kindly. Return only the JSON requested.", purpose="pupil.marks")
    out = []
    for i, (q, a) in enumerate(zip(questions, answers)):
        mark = marks.marks[i] if i < len(marks.marks) else _Mark(score=0)
        if not a.heard.strip():
            mark.score = 0  # right or not, the teaching didn't do it
        out.append(PupilAnswer(question=q.question, answer=a.answer, heard=a.heard.strip(), verdict=verdict_for(max(0.0, min(1.0, mark.score))), note=mark.note.strip()))
    worth: dict[Literal["correct", "partial", "incorrect"], float] = {"correct": 1, "partial": 0.5, "incorrect": 0}
    return PupilPaper(concept=visit.concept, belief=visit.belief, changed=bool(visit.belief) and out[0].verdict != "incorrect",
                      score=sum(worth[a.verdict] for a in out) / len(out), answers=out)
