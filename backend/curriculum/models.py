"""Assignments: chapter checkpoints, recap quizzes and the final exam.

One flat item model with a ``kind`` field (rather than a class per kind) keeps
the JSON stored in ``ProjectState.assignments`` and sent to the browser simple.
Per-kind rules are enforced by ``AssignmentItem``'s validator.

Item kinds (each maps to one frontend widget):
  short_answer  free text: intuition checks, derivations, edge cases (LLM-graded)
  fill_blank    template with ___ blanks, optionally a code block (graded by exact rules)
  whiteboard    sketch a concept from memory, slide hidden (vision-graded)
  teach_back    explain aloud + blank whiteboard (final exam; STT + vision-graded)
  mcq           one correct option; each wrong option encodes a specific misconception (graded by rule)

Assignment kinds: ``checkpoint`` (on demand, per chapter), ``recap`` (5-10 questions at a breakpoint,
covering ``slide_range``, set in new situations), ``quick_check`` (one question on the slides just taught,
shown as a card in the conversation), ``final_exam``, ``skill_test`` (three questions on one skill of a tree)
and ``practice`` (a few across a tree), both kept with the tree: ``backend/skills``.

Hidden from the student until graded: ``rubric``, blank answers, the correct option and the per-option
explanations and misconceptions.
"""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field, model_validator

ItemKind = Literal["short_answer", "fill_blank", "whiteboard", "teach_back", "mcq"]
Verdict = Literal["correct", "partial", "incorrect"]
AssignmentKind = Literal["checkpoint", "recap", "quick_check", "final_exam", "skill_test", "practice"]
MIN_MCQ_OPTIONS, MAX_MCQ_OPTIONS = 3, 5
HIDDEN_FIELDS = {"rubric", "blanks", "correct", "explanations", "option_misconceptions"}

BLANK = "___"


class Blank(BaseModel):
    id: str
    answer: str
    accept: list[str] = Field(default_factory=list)  # other answers that also count


class AssignmentItem(BaseModel):
    id: str
    kind: ItemKind
    prompt: str
    difficulty: int = Field(default=1, ge=1, le=3)
    rubric: str = ""  # what a full-credit answer must contain (hidden)
    template: str = ""  # fill_blank: text containing one BLANK per entry in ``blanks``
    blanks: list[Blank] = Field(default_factory=list)  # fill_blank answers (hidden)
    code: bool = False  # fill_blank: render the template as a code block
    hide_slide: bool = False  # whiteboard / teach_back: answer from memory
    concept: str = ""  # the key concept this item tests (feeds the concept heatmap)
    options: list[str] = Field(default_factory=list)  # mcq: the choices, in display order
    correct: Optional[int] = None  # mcq: index of the correct option (hidden)
    explanations: list[str] = Field(default_factory=list)  # mcq: why each option is right or wrong (hidden)
    option_misconceptions: list[str] = Field(default_factory=list)  # mcq: wrong belief behind each option (hidden)

    @model_validator(mode="after")
    def _check_kind(self) -> "AssignmentItem":
        if self.kind == "mcq":
            options = [o.strip() for o in self.options]
            if not MIN_MCQ_OPTIONS <= len(options) <= MAX_MCQ_OPTIONS or not all(options):
                raise ValueError(f"mcq {self.id}: needs {MIN_MCQ_OPTIONS}-{MAX_MCQ_OPTIONS} non-empty options")
            if len({o.lower() for o in options}) != len(options):
                raise ValueError(f"mcq {self.id}: options repeat")
            if self.correct is None or not 0 <= self.correct < len(options):
                raise ValueError(f"mcq {self.id}: correct must index one of the options")
            self.options = options
            self.explanations = (self.explanations + [""] * len(options))[: len(options)]
            self.option_misconceptions = (self.option_misconceptions + [""] * len(options))[: len(options)]
            self.option_misconceptions[self.correct] = ""
            return self
        if self.kind == "fill_blank":
            if not self.blanks or self.template.count(BLANK) != len(self.blanks):
                raise ValueError(
                    f"fill_blank {self.id}: template has {self.template.count(BLANK)} '{BLANK}' "
                    f"but {len(self.blanks)} blanks"
                )
        elif not self.rubric:
            raise ValueError(f"{self.kind} {self.id}: a rubric is required")
        if self.kind in ("whiteboard", "teach_back"):
            self.hide_slide = True
        return self

    def public(self, reveal: bool = False) -> dict:
        """What the browser may see. Answers and rubric only after grading."""
        data = self.model_dump(exclude=HIDDEN_FIELDS)
        data["blank_ids"] = [b.id for b in self.blanks]
        if reveal:
            data["rubric"] = self.rubric
            data["answers"] = {b.id: b.answer for b in self.blanks}
            if self.kind == "mcq":
                data["correct"] = self.correct
                data["explanations"] = self.explanations
        return data


class Answer(BaseModel):
    """The student's answer to one item. Which fields apply depends on the kind."""

    text: str = ""  # short_answer
    blanks: dict[str, str] = Field(default_factory=dict)  # fill_blank: blank id -> answer
    image_key: Optional[str] = None  # whiteboard / teach_back: PNG in StorageBackend
    transcript: str = ""  # teach_back: transcribed spoken explanation
    choice: Optional[int] = None  # mcq: index of the chosen option


class ItemGrade(BaseModel):
    item_id: str
    score: float = Field(ge=0, le=1)
    verdict: Verdict
    feedback: str
    misconception_id: Optional[str] = None


class Assignment(BaseModel):
    assignment_id: str
    kind: AssignmentKind
    chapter_id: Optional[str] = None  # None for the final exam
    slide_range: Optional[tuple[int, int]] = None  # recap, quick_check: the slides it covers (0-based, inclusive)
    title: str
    items: list[AssignmentItem]
    status: Literal["open", "graded"] = "open"
    answers: dict[str, Answer] = Field(default_factory=dict)
    grades: list[ItemGrade] = Field(default_factory=list)
    score: Optional[float] = None
    created_at: str
    graded_at: Optional[str] = None

    def item(self, item_id: str) -> Optional[AssignmentItem]:
        return next((i for i in self.items if i.id == item_id), None)

    def grade(self, item_id: str) -> Optional[ItemGrade]:
        return next((g for g in self.grades if g.item_id == item_id), None)

    @property
    def mistakes(self) -> list[tuple[AssignmentItem, Answer, ItemGrade]]:
        """Items not fully correct, in order, with the answer and grade."""
        out = []
        for g in self.grades:
            item = self.item(g.item_id)
            if item and g.verdict != "correct":
                out.append((item, self.answers.get(item.id, Answer()), g))
        return out

    def public(self) -> dict:
        graded = self.status == "graded"
        data = self.model_dump(exclude={"items", "answers"})
        data["items"] = [i.public(reveal=graded) for i in self.items]
        data["answers"] = {k: v.model_dump(exclude={"image_key"}) for k, v in self.answers.items()}
        return data
