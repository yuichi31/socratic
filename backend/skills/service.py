"""The I/O around skill trees: plan one and change it, place the student in it, test a skill, run practice, and hand a
skill's lecture to the builder."""

from __future__ import annotations

import asyncio
import logging
import uuid
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Optional

from pydantic import BaseModel

from backend.curriculum.assignments import recap_text
from backend.curriculum.grading import grade_assignment
from backend.curriculum.models import Answer, Assignment, ItemGrade
from backend.curriculum.progress import record_concept_evidence
from backend.knowledge.graph import record
from backend.knowledge.service import read_map
from backend.skills import placement
from backend.skills.planner import (
    Ahead, grow_on, lecture_request, look_ahead, place_skill, plan_tree, write_practice, write_probes, write_test,
)
from backend.skills.practice import pick
from backend.skills.standing import TreeView, latest_graded, open_test, read_tree
from backend.knowledge.names import same_concept
from backend.skills.tree import MAX_GROWN, MAX_GIST_CHARS, MAX_NAME_CHARS, MIN_SKILLS, Check, Skill, SkillTree, carry_over, without
from backend.state.manager import ProjectNotFound
from backend.telemetry import tag

if TYPE_CHECKING:  # the services container holds the store, which this package defines
    from backend.services import Services

log = logging.getLogger(__name__)

MAX_KEPT_TESTS = 6  # per skill
MAX_KEPT_CHECKS = 24
MAX_KEPT_ROUNDS = 4


class SkillError(ValueError):
    """Something that can't be done with the tree as it is (maps to HTTP 409)."""


class UnknownSkill(KeyError):
    pass


class PlacementQuestion(BaseModel):
    skill_id: str
    name: str
    prompt: str
    options: list[str]
    number: int  # this is the nth question
    at_most: int


class PlacementAnswer(BaseModel):
    right: bool
    correct: int
    why: str


class SkillService:
    def __init__(self, services: "Services", user_id: str = "local") -> None:
        self.s = services
        self.user_id = user_id

    def _tree(self, tree_id: str) -> SkillTree:
        return self.s.trees.get(self.user_id, tree_id)

    def _update(self, tree_id: str, change):
        return self.s.trees.update(self.user_id, tree_id, change)

    def view(self, tree: SkillTree) -> TreeView:
        return read_tree(tree, read_map(self.s, self.user_id))

    def list(self) -> list[TreeView]:
        knowledge = read_map(self.s, self.user_id)
        return [read_tree(t, knowledge) for t in self.s.trees.list(self.user_id)]

    # planning

    async def plant(self, goal: str) -> TreeView:
        with tag(purpose="skills.plan"):
            title, skills = await plan_tree(self.s.router, goal, record(read_map(self.s, self.user_id)))
        tree = SkillTree(tree_id=f"tree_{uuid.uuid4().hex[:8]}", goal=goal, title=title, skills=skills,
                         created_at=datetime.now(timezone.utc).isoformat(timespec="seconds"))
        self.s.trees.add(self.user_id, tree)
        return self.view(tree)

    async def adjust(self, tree_id: str, change: str) -> TreeView:
        """Plan it again with the student's words. Skills that stay keep their tests and lectures."""
        now = self._tree(tree_id)
        title, skills = await plan_tree(self.s.router, now.goal, record(read_map(self.s, self.user_id)), now.skills, change)

        def store(tree: SkillTree) -> None:
            carry_over(tree.skills, skills)
            tree.title, tree.skills = title, skills

        return self.view(self._update(tree_id, store)[0])

    # changing it by hand

    def rename(self, tree_id: str, title: str) -> TreeView:
        return self.view(self._update(tree_id, lambda t: setattr(t, "title", title))[0])

    async def add_skill(self, tree_id: str, wanted: str) -> tuple[TreeView, str]:
        """``wanted``: a skill in the student's words. The model says where it belongs; also returns its id."""
        async with self.s.tree_locks.setdefault(f"{tree_id}/grow", asyncio.Lock()):
            tree = self._tree(tree_id)
            twin = next((s for s in tree.skills if same_concept(s.name, wanted)), None)
            if twin is not None:
                raise SkillError(f"{twin.name} is in the tree already.")
            if len(tree.skills) >= MAX_GROWN:
                raise SkillError("This tree is full. Start a new one for this.")
            skills, made = await place_skill(self.s.router, tree, wanted)
            return self.view(self._regrow(tree_id, skills)), made

    def _regrow(self, tree_id: str, skills: list[Skill], title: Optional[str] = None, goal: Optional[str] = None) -> SkillTree:
        def store(tree: SkillTree) -> None:
            carry_over(tree.skills, skills)  # something may have been answered while the model was thinking
            tree.skills, tree.title, tree.goal = skills, title or tree.title, goal or tree.goal

        return self._update(tree_id, store)[0]

    def edit_skill(self, tree_id: str, skill_id: str, *, name: Optional[str] = None, gist: Optional[str] = None, waived: Optional[bool] = None,
                   project_id: Optional[str] = None) -> TreeView:
        """``project_id``: a topic they have that teaches it; "" takes it off again."""
        if project_id:
            self.s.state.get_project(self.user_id, project_id)

        def store(tree: SkillTree) -> None:
            skill = self._skill(tree, skill_id)
            if name is not None:
                skill.name = name[:MAX_NAME_CHARS]
            if gist is not None:
                skill.gist = gist[:MAX_GIST_CHARS]
            if waived is not None:
                skill.waived = waived
            if project_id is not None:
                skill.project_id = project_id or None

        return self.view(self._update(tree_id, store)[0])

    def remove_skill(self, tree_id: str, skill_id: str) -> TreeView:
        def store(tree: SkillTree) -> None:
            skill = self._skill(tree, skill_id)
            if skill is tree.skills[-1]:
                raise SkillError("That is the goal itself.")
            if len(tree.skills) <= MIN_SKILLS:
                raise SkillError("A tree needs at least that many skills.")
            tree.skills = without(tree, skill_id)

        return self.view(self._update(tree_id, store)[0])

    # beyond the goal

    async def ahead(self, tree_id: str) -> list[Ahead]:
        return await look_ahead(self.s.router, self._tree(tree_id))

    async def grow_on(self, tree_id: str, goal: str) -> TreeView:
        async with self.s.tree_locks.setdefault(f"{tree_id}/grow", asyncio.Lock()):
            tree = self._tree(tree_id)
            if len(tree.skills) >= MAX_GROWN:
                raise SkillError("This tree is full. Start a new one for this.")
            title, skills = await grow_on(self.s.router, tree, goal)
            return self.view(self._regrow(tree_id, skills, title, goal))

    # practice

    async def practise(self, tree_id: str) -> Assignment:
        """A few questions across what the student has met, or the round that is still open."""
        async with self.s.tree_locks.setdefault(f"{tree_id}/practice", asyncio.Lock()):
            tree = self._tree(tree_id)
            if tree.rounds and tree.rounds[-1].practice.status == "open":
                return tree.rounds[-1].practice
            picks = [s for s in (tree.skill(i) for i in pick(self.view(tree))) if s is not None]
            if not picks:
                raise SkillError("Learn a skill first: there is nothing to practise yet.")
            made = await write_practice(self.s.router, tree, picks)
            self._update(tree_id, lambda t: setattr(t, "rounds", [*t.rounds, made][-MAX_KEPT_ROUNDS:]))
            return made.practice

    async def submit_practice(self, tree_id: str, assignment_id: str, answers: dict[str, Answer]) -> tuple[Assignment, dict[str, str], TreeView]:
        """The graded round, which question was about which skill, and the tree after it."""
        made = next((r for r in self._tree(tree_id).rounds if r.practice.assignment_id == assignment_id), None)
        if made is None:
            raise SkillError("that practice isn't here any more")
        if made.practice.status == "graded":
            raise SkillError("that practice was already graded; start a new one")
        graded = await grade_assignment(self.s.router, made.practice, answers, {}, "intuition")

        def store(tree: SkillTree) -> tuple[Assignment, bool]:
            mine = next(r for r in tree.rounds if r.practice.assignment_id == assignment_id).practice
            if mine.status != "open":
                return mine, False
            _mark(mine, answers, [g.grade for g in graded])
            for skill in tree.skills:  # asked twice in one round: one answer, as good as the two together
                scores = [g.score for g in mine.grades if made.skills.get(g.item_id) == skill.id]
                if scores and mine.graded_at:
                    skill.checks = [*skill.checks, Check(at=mine.graded_at, score=sum(scores) / len(scores))][-MAX_KEPT_CHECKS:]
            return mine, True

        tree, (done, first) = self._update(tree_id, store)
        if first:
            for grade in done.grades:
                skill = tree.skill(made.skills.get(grade.item_id, ""))
                if skill is not None and skill.project_id:
                    self._tell_lecture(skill.project_id, [([skill.name, *skill.concepts], grade.score)])
        return done, made.skills, self.view(tree)

    # placement

    def _shown(self, tree: SkillTree) -> set[str]:
        """What the student already shows somewhere, so there is no need to ask."""
        return {v.id for v in self.view(tree).skills if v.tier in ("growing", "solid")}

    async def prepare(self, tree_id: str) -> None:
        """Write the placement questions that are missing. Two requests at once write them once."""
        async with self.s.tree_locks.setdefault(tree_id, asyncio.Lock()):
            tree = self._tree(tree_id)
            without = [s for s in tree.skills if s.probe is None and s.probed is None]
            if not without:
                return
            probes = await write_probes(self.s.router, tree.goal, without)

            def store(stored: SkillTree) -> None:
                for skill in stored.skills:
                    if skill.probe is None:
                        skill.probe = probes.get(skill.id)

            self._update(tree_id, store)

    async def question(self, tree_id: str) -> Optional[PlacementQuestion]:
        await self.prepare(tree_id)
        return self._question(self._tree(tree_id))

    def _question(self, tree: SkillTree) -> Optional[PlacementQuestion]:
        known = self._shown(tree)
        skill = placement.next_question(tree, known)
        if skill is None or skill.probe is None:
            return None
        return PlacementQuestion(skill_id=skill.id, name=skill.name, prompt=skill.probe.prompt, options=skill.probe.options,
                                 number=placement.asked(tree) + 1, at_most=placement.MAX_QUESTIONS)

    def answer(self, tree_id: str, skill_id: str, choice: Optional[int]) -> tuple[PlacementAnswer, TreeView, Optional[PlacementQuestion]]:
        """``choice`` None: "I don't know", which is an answer too."""

        def store(tree: SkillTree) -> PlacementAnswer:
            skill = self._skill(tree, skill_id)
            if skill.probe is None:
                raise SkillError("there is no question for this skill")
            if skill.probed is None:  # answered twice (two tabs, a double click): the first one counts
                skill.probed = choice == skill.probe.correct
            assert skill.probe.correct is not None
            return PlacementAnswer(right=skill.probed, correct=skill.probe.correct, why=skill.probe.explanations[skill.probe.correct])

        tree, said = self._update(tree_id, store)
        return said, self.view(tree), self._question(tree)

    # tests

    @staticmethod
    def _skill(tree: SkillTree, skill_id: str) -> Skill:
        skill = tree.skill(skill_id)
        if skill is None:
            raise UnknownSkill(skill_id)
        return skill

    async def test(self, tree_id: str, skill_id: str) -> Assignment:
        """The open test of a skill, or a new one."""
        async with self.s.tree_locks.setdefault(f"{tree_id}/{skill_id}", asyncio.Lock()):
            tree = self._tree(tree_id)
            skill = self._skill(tree, skill_id)
            waiting = open_test(skill)
            if waiting is not None:
                return waiting
            made = await write_test(self.s.router, tree, skill, self._lecture_text(skill))

            def store(stored: SkillTree) -> None:
                into = self._skill(stored, skill_id)
                into.tests = [*into.tests, made][-MAX_KEPT_TESTS:]

            self._update(tree_id, store)
            return made

    def _lecture_text(self, skill: Skill) -> str:
        if not skill.project_id:
            return ""
        slides = self.s.slides.list(self.user_id, skill.project_id)
        return recap_text(slides, 0, len(slides)) if slides else ""

    async def submit(self, tree_id: str, skill_id: str, assignment_id: str, answers: dict[str, Answer]) -> tuple[Assignment, TreeView]:
        skill = self._skill(self._tree(tree_id), skill_id)
        test = next((t for t in skill.tests if t.assignment_id == assignment_id), None)
        if test is None:
            raise SkillError("that test isn't here any more")
        if test.status == "graded":
            raise SkillError("that test was already graded; start a new one")
        graded = await grade_assignment(self.s.router, test, answers, {}, "intuition")

        def store(tree: SkillTree) -> Assignment:
            mine = next(t for t in self._skill(tree, skill_id).tests if t.assignment_id == assignment_id)
            if mine.status == "open":
                _mark(mine, answers, [g.grade for g in graded])
            return mine

        tree, done = self._update(tree_id, store)
        if skill.project_id:
            self._tell_lecture(skill.project_id, [([about.concept], g.score) for g in done.grades if (about := done.item(g.item_id)) and about.concept])
        return done, self.view(tree)

    def _tell_lecture(self, project_id: str, shown: list[tuple[list[str], float]]) -> None:
        """What a test or practice showed counts in the skill's lecture too, and with it on the knowledge map. ``shown``:
        the names an answer's idea may go by there, and how it went."""

        def store(project) -> None:
            for names, score in shown:
                any(record_concept_evidence(project, chapter.chapter_id, name, score)["status"] == "updated" for name in names for chapter in project.syllabus)

        try:
            self.s.state.update_project(self.user_id, project_id, store)
        except ProjectNotFound:
            pass  # the lecture was deleted; the test still counts in the tree

    # lectures

    def lecture_for(self, tree_id: str, skill_id: str) -> tuple[str, str, str]:
        """Title, topic and what is known of the student, for the lecture builder."""
        tree = self._tree(tree_id)
        skill = self._skill(tree, skill_id)
        prompt, student = lecture_request(tree, skill, _missed(skill))
        return skill.name, prompt, student

    def attach(self, tree_id: str, skill_id: str, project_id: str) -> None:
        def store(tree: SkillTree) -> None:
            self._skill(tree, skill_id).project_id = project_id

        self._update(tree_id, store)

    def home_of(self, project_id: str) -> Optional[tuple[SkillTree, Skill]]:
        """The tree and skill a lecture was made for."""
        for tree in self.s.trees.list(self.user_id):
            skill = next((s for s in tree.skills if s.project_id == project_id), None)
            if skill is not None:
                return tree, skill
        return None


def _mark(assignment: Assignment, answers: dict[str, Answer], grades: list[ItemGrade]) -> None:
    assignment.answers = {i.id: answers.get(i.id, Answer()) for i in assignment.items}
    assignment.grades = grades
    assignment.score = sum(g.score for g in grades) / len(grades)
    assignment.status, assignment.graded_at = "graded", datetime.now(timezone.utc).isoformat(timespec="seconds")


def _missed(skill: Skill) -> str:
    """What went wrong in the last test or the placement question: where the lecture should spend its time."""
    test = latest_graded(skill)
    if test is not None and test.mistakes:
        return " ".join(f'Asked "{item.prompt}", they went wrong: {grade.feedback}' for item, _, grade in test.mistakes)
    if skill.probe is not None and skill.probed is False:
        return f'They could not answer this: "{skill.probe.prompt}"'
    return ""
