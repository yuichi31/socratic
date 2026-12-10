"""Phase 2: syllabus, calibration, checkpoints, grading, final exam, debrief context."""

import base64
import io
import json

import pytest
from reportlab.pdfgen import canvas
from sqlmodel import Session

from backend.agents.context import TurnContext, debrief_lines
from backend.curriculum.assignments import AssignmentGenerationError, GeneratedBlank, GeneratedItem, build_items
from backend.curriculum.grading import blank_matches, grade_fill_blank, verdict_for
from backend.curriculum.models import Answer, AssignmentItem, Blank
from backend.curriculum.service import CurriculumError, CurriculumService, ItemSubmission, Submission, exam_passed
from backend.curriculum.syllabus import ProposedChapter, normalize_chapters
from backend.ingestion import ingest_pdf
from backend.llm.providers import MockProvider
from backend.llm.providers.mock import reply
from backend.llm.router import ModelRouter
from backend.services import Services
from backend.state import SessionState, TutorMode
from tests.fakes import FakeSTT, FakeTTS

PNG = b"\x89PNG\r\n\x1a\nfake-sketch"


# --- pure rules ---------------------------------------------------------------


def test_normalize_chapters_repairs_gaps_overlaps_order_and_bounds():
    proposed = [
        ProposedChapter(title="Decode", first_slide=6, last_slide=9),
        ProposedChapter(title="Intro", first_slide=2, last_slide=4),  # gap before, out of order
        ProposedChapter(title="Dup", first_slide=6, last_slide=7),  # duplicate start: dropped
        ProposedChapter(title="Tail", first_slide=40, last_slide=50, key_concepts=[" KV cache ", ""]),  # past the end
    ]
    nodes = normalize_chapters(proposed, total_slides=10, depth="math")
    assert [(n.title, n.slide_range) for n in nodes] == [("Intro", (0, 4)), ("Decode", (5, 8)), ("Tail", (9, 9))]
    assert [n.chapter_id for n in nodes] == ["ch_1", "ch_2", "ch_3"]
    assert nodes[2].key_concepts == ["KV cache"] and all(n.depth == "math" for n in nodes)
    assert normalize_chapters([], 3)[0].slide_range == (0, 2)
    assert normalize_chapters(proposed, 0) == []


def test_fill_blank_items_must_match_blank_count():
    with pytest.raises(ValueError, match="2 '___' but 1 blanks"):
        AssignmentItem(id="x", kind="fill_blank", prompt="p", template="___ and ___", blanks=[Blank(id="b", answer="a")])
    with pytest.raises(ValueError, match="rubric"):
        AssignmentItem(id="x", kind="short_answer", prompt="p")
    assert AssignmentItem(id="w", kind="whiteboard", prompt="draw", rubric="r").hide_slide


def test_build_items_drops_bad_items_and_orders_by_difficulty():
    generated = [
        GeneratedItem(kind="short_answer", prompt="hard", difficulty=3, rubric="r"),
        GeneratedItem(kind="fill_blank", prompt="fb", difficulty=1, template="KV grows ___", blanks=[GeneratedBlank(answer="linearly")]),
        GeneratedItem(kind="fill_blank", prompt="broken", template="no gaps", blanks=[GeneratedBlank(answer="x")]),
        GeneratedItem(kind="teach_back", prompt="not allowed in a checkpoint", rubric="r"),
        GeneratedItem(kind="short_answer", prompt="mid", difficulty=9, rubric="r"),
    ]
    items, dropped = build_items(generated, {"short_answer", "fill_blank", "whiteboard"})
    assert [i.prompt for i in items] == ["fb", "hard", "mid"] and items[2].difficulty == 3
    assert len(dropped) == 2


@pytest.mark.parametrize(
    "given, expected, code, ok",
    [
        ("Linearly.", ["linearly"], False, True),
        ("  linearly ", ["Linearly"], False, True),
        ("quadratically", ["linearly"], False, False),
        ("1,000", ["1000"], False, True),
        ("0.50", ["0.5"], False, True),
        ("k  =  x @ W_k", ["k=x@W_k"], True, True),
        ("K = x @ W_k", ["k=x@W_k"], True, False),  # code is case-sensitive
        ("", ["anything"], False, False),
        ("lin", ["linearly", "lin"], False, True),  # accepted alternative
    ],
)
def test_blank_matching(given, expected, code, ok):
    assert blank_matches(given, expected, code) is ok


def test_grade_fill_blank_partial_credit_and_feedback():
    item = AssignmentItem(
        id="q1", kind="fill_blank", prompt="p", template="KV grows ___ and attention is ___",
        blanks=[Blank(id="b1", answer="linearly"), Blank(id="b2", answer="quadratic")],
    )
    g = grade_fill_blank(item, Answer(blanks={"b1": "linearly", "b2": "linear"})).grade
    assert g.score == 0.5 and g.verdict == "partial" and 'blank 2: expected "quadratic"' in g.feedback
    assert verdict_for(0.8) == "correct" and verdict_for(0.39) == "incorrect"


def test_public_view_hides_answers_until_graded():
    item = AssignmentItem(id="q1", kind="fill_blank", prompt="p", template="___", blanks=[Blank(id="b1", answer="secret")])
    assert "secret" not in json.dumps(item.public()) and item.public()["blank_ids"] == ["b1"]
    assert item.public(reveal=True)["answers"] == {"b1": "secret"}


# --- service flows (scripted model) -------------------------------------------


def _pdf(n):
    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    for i in range(n):
        c.drawString(72, 700, f"Slide {i + 1}: {'KV cache grows linearly' if i < 2 else 'Batching shares weight reads'}")
        c.showPage()
    c.save()
    return buf.getvalue()


def by_prompt(*pairs):
    """Script item: answer with the JSON whose key phrase appears in the request."""

    def pick(req):
        text = " ".join(m.text for m in req.messages)
        for phrase, payload in pairs:
            if phrase in text:
                return reply(json.dumps(payload))
        raise AssertionError(f"no scripted answer for: {text[:200]}")

    return pick


SYLLABUS = {"chapters": [
    {"title": "KV cache", "first_slide": 1, "last_slide": 2, "summary": "s1", "key_concepts": ["KV cache"]},
    {"title": "Batching", "first_slide": 3, "last_slide": 4, "summary": "s2", "key_concepts": ["batching"]},
]}
CHECKPOINT = {"title": "t", "items": [
    {"kind": "whiteboard", "prompt": "Draw the KV cache layout", "difficulty": 3, "rubric": "per-layer K and V"},
    {"kind": "short_answer", "prompt": "Why does KV memory grow linearly?", "difficulty": 2, "rubric": "one K,V per token"},
    {"kind": "fill_blank", "prompt": "Complete", "difficulty": 1, "template": "KV memory grows ___ with length",
     "blanks": [{"answer": "linearly"}]},
]}


@pytest.fixture
def curriculum(settings):
    mock, stt = MockProvider(), FakeSTT(text="Each token adds one key and one value per layer.")
    svc = Services.from_settings(settings, router=ModelRouter(settings, {"mock": mock}), stt=stt, tts=FakeTTS())
    svc.state.create_project("deck", title="Inference")
    with Session(svc.engine) as db:
        ingest_pdf("local", "deck", _pdf(4), svc.storage, db)
        db.commit()
    return CurriculumService(svc), mock, svc, stt


@pytest.mark.anyio
async def test_syllabus_then_calibration(curriculum):
    cur, mock, svc, _ = curriculum
    mock.push(reply(json.dumps(SYLLABUS)))
    nodes = await cur.build_syllabus("deck")
    assert [n.slide_range for n in nodes] == [(0, 1), (2, 3)]
    assert "[Slide 1]" in mock.requests[0].messages[0].text and mock.requests[0].response_schema
    assert mock.requests[0].model == "mock-grader"  # planned like a professor, once per deck: the deep model
    project = cur.calibrate("deck", "implementation", "knows attention")
    assert project.target_depth == "implementation" and {c.depth for c in project.syllabus} == {"implementation"}
    cur.set_depth("deck", "ch_2", "math")
    assert svc.state.get_project("local", "deck").chapter("ch_2").depth == "math"
    with pytest.raises(CurriculumError):
        cur.set_depth("deck", "ch_9", "math")


@pytest.mark.anyio
async def test_syllabus_keeps_the_professors_brief_and_chapter_framing(curriculum):
    cur, mock, svc, _ = curriculum
    brief = {"audience": "ML engineers", "big_idea": "Decode is memory bound", "why": "Latency budgets",
             "hook": "Why does a 70B model stall at batch 1?", "objectives": ["Compute KV cache size"],
             "prerequisites": [{"concept": "Attention", "why_needed": "KV is its state",
                                "refresher": "softmax(QK^T)V", "check_question": "What is cached?"}]}
    chapters = [dict(c, why="w", objectives=["o"], prerequisites=["p"], misconceptions=["m"]) for c in SYLLABUS["chapters"]]
    mock.push(reply(json.dumps({"brief": brief, "chapters": chapters})))
    nodes = await cur.build_syllabus("deck")
    prompt = mock.requests[0].messages[0].text
    assert "prerequisites" in prompt and "never 'understand'" in prompt
    assert nodes[0].why == "w" and nodes[0].misconceptions == ["m"] and nodes[1].objectives == ["o"]
    stored = svc.state.get_project("local", "deck")
    assert stored.brief.prerequisites[0].check_question == "What is cached?" and stored.brief.why == "Latency budgets"


def test_tutor_context_carries_brief_chapter_framing_and_teaching_notes():
    from backend.state.models import CourseBrief, Prerequisite, ProjectState, SyllabusNode

    project = ProjectState(
        project_id="p", title="Caching", total_slides=4,
        brief=CourseBrief(why="Databases melt at peak.", big_idea="Hit rate decides",
                          prerequisites=[Prerequisite(concept="Latency", check_question="Latency vs throughput?")],
                          objectives=["Compute break-even hit rate"]),
        syllabus=[SyllabusNode(chapter_id="ch_1", title="Economics", slide_range=(0, 3), why="It pays off only sometimes",
                               objectives=["compute h*"], prerequisites=["latency"],
                               misconceptions=["any cache is faster"])],
    )
    session = SessionState(session_id="s", project_id="p", mode=TutorMode.CALIBRATE)
    prompt = TurnContext(project, session, [], "slide text", teaching_notes="Check question: what is h*?").system_prompt("CALIBRATE")
    for expected in ("Why this course matters: Databases melt at peak.", "Latency (check: Latency vs throughput?)",
                     "By the end the student can: Compute break-even hit rate", "Why this chapter matters",
                     "Misconceptions students typically bring here: any cache is faster",
                     "Your teaching notes for this slide (not visible to the student): Check question: what is h*?",
                     "check questions"):
        assert expected in prompt
    bare = TurnContext(ProjectState(project_id="q"), SessionState(session_id="s", project_id="q"), []).system_prompt("EXPLAIN")
    assert "Why this course matters" not in bare and "teaching notes" not in bare


@pytest.mark.anyio
async def test_invalid_json_is_retried_once(curriculum):
    cur, mock, _, _ = curriculum
    mock.push(reply("not json"), reply(json.dumps(SYLLABUS)))
    await cur.build_syllabus("deck")
    assert "invalid" in mock.requests[1].messages[-1].text


async def _with_checkpoint(cur, mock):
    mock.push(reply(json.dumps(SYLLABUS)))
    await cur.build_syllabus("deck")
    mock.push(reply(json.dumps(CHECKPOINT)))
    return await cur.create_checkpoint("deck", "ch_1")


@pytest.mark.anyio
async def test_checkpoint_generation_is_escalating_and_hides_answers(curriculum):
    cur, mock, svc, _ = curriculum
    a = await _with_checkpoint(cur, mock)
    assert [i.kind for i in a.items] == ["fill_blank", "short_answer", "whiteboard"]
    assert mock.requests[-1].model == "mock-grader" and "KV cache grows linearly" in mock.requests[-1].messages[0].text
    public = json.dumps(a.public())
    assert "per-layer K and V" not in public and '"linearly"' not in public
    assert svc.state.get_project("local", "deck").assignments[0].assignment_id == a.assignment_id


@pytest.mark.anyio
async def test_checkpoint_without_required_kinds_is_rejected(curriculum):
    cur, mock, _, _ = curriculum
    mock.push(reply(json.dumps(SYLLABUS)))
    await cur.build_syllabus("deck")
    only_text = {"title": "t", "items": [{"kind": "short_answer", "prompt": f"q{i}", "difficulty": 1, "rubric": "r"} for i in range(3)]}
    mock.push(reply(json.dumps(only_text)))
    with pytest.raises(AssignmentGenerationError, match="fill_blank"):
        await cur.create_checkpoint("deck", "ch_1")


@pytest.mark.anyio
async def test_submit_grades_logs_misconceptions_and_updates_mastery(curriculum):
    cur, mock, svc, _ = curriculum
    a = await _with_checkpoint(cur, mock)
    fb, sa, wb = a.items
    mock.push(
        by_prompt(("Why does KV memory grow linearly?", {"score": 0.2, "feedback": "It grows linearly, not quadratically.",
                                                          "misconception_concept": "KV cache scaling",
                                                          "misconception_description": "Thinks KV memory is quadratic."})),
        by_prompt(("whiteboard sketch", {"score": 0.9, "feedback": "Good layout."})),
    )
    sub = Submission(answers={
        fb.id: ItemSubmission(blanks={fb.blanks[0].id: "Linearly"}),
        sa.id: ItemSubmission(text="Because attention is n squared."),
        wb.id: ItemSubmission(png=base64.b64encode(PNG).decode()),
    })
    graded = await cur.submit("deck", a.assignment_id, sub)
    verdicts = {g.item_id: g.verdict for g in graded.grades}
    assert verdicts == {fb.id: "correct", sa.id: "incorrect", wb.id: "correct"}
    assert graded.score == pytest.approx((1 + 0.2 + 0.9) / 3)
    project = svc.state.get_project("local", "deck")
    assert project.misconceptions[0].concept == "KV cache scaling" and project.misconceptions[0].chapter_id == "ch_1"
    assert graded.grade(sa.id).misconception_id == project.misconceptions[0].id
    assert project.chapter("ch_1").mastery_status == "in_progress"
    assert svc.storage.load_bytes(graded.answers[wb.id].image_key) == PNG
    vision = [r for r in mock.requests if r.model == "mock-vision"]
    assert len(vision) == 1 and vision[0].messages[0].images[0].data == PNG
    with pytest.raises(CurriculumError, match="already graded"):
        await cur.submit("deck", a.assignment_id, sub)
    # once revealed, the public view shows answers and rubric
    assert "per-layer K and V" in json.dumps(project.assignment(a.assignment_id).public())


@pytest.mark.anyio
async def test_empty_answers_are_incorrect_without_model_calls(curriculum):
    cur, mock, svc, _ = curriculum
    a = await _with_checkpoint(cur, mock)
    calls = len(mock.requests)
    graded = await cur.submit("deck", a.assignment_id, Submission(answers={}))
    assert len(mock.requests) == calls and {g.verdict for g in graded.grades} == {"incorrect"}


@pytest.mark.anyio
async def test_high_score_masters_chapter_and_exam_unlocks(curriculum):
    cur, mock, svc, stt = curriculum
    mock.push(reply(json.dumps(SYLLABUS)))
    await cur.build_syllabus("deck")
    with pytest.raises(CurriculumError, match="unlocks"):
        await cur.create_exam("deck")

    for chapter in ("ch_1", "ch_2"):
        mock.push(reply(json.dumps(CHECKPOINT)))
        a = await cur.create_checkpoint("deck", chapter)
        fb, sa, wb = a.items
        mock.push(by_prompt(("Why does", {"score": 1, "feedback": "Right."})), by_prompt(("sketch", {"score": 1, "feedback": "Right."})))
        await cur.submit("deck", a.assignment_id, Submission(answers={
            fb.id: ItemSubmission(blanks={fb.blanks[0].id: "linearly"}), sa.id: ItemSubmission(text="one K,V per token"),
            wb.id: ItemSubmission(png=base64.b64encode(PNG).decode())}))
    assert svc.state.get_project("local", "deck").all_chapters_mastered

    exam_json = {"title": "Final", "items": [
        {"kind": "teach_back", "prompt": "Teach the KV cache", "difficulty": 3, "rubric": "K,V per token per layer"},
        {"kind": "short_answer", "prompt": "Why does batching help decode?", "difficulty": 2, "rubric": "shared weight reads"},
        {"kind": "short_answer", "prompt": "Link KV size to batch size", "difficulty": 3, "rubric": "linear in both"},
    ]}
    mock.push(reply(json.dumps(exam_json)))
    exam = await cur.create_exam("deck")
    assert exam.kind == "final_exam" and exam.items[-1].kind == "teach_back"

    tb = exam.items[-1]
    mock.push(*[by_prompt(("taught this concept", {"score": 0.9, "feedback": "Clear."}),
                          ("batching help", {"score": 0.9, "feedback": "Good."}),
                          ("Link KV size", {"score": 0.9, "feedback": "Good."})) for _ in range(3)])
    graded = await cur.submit("deck", exam.assignment_id, Submission(answers={
        tb.id: ItemSubmission(png=base64.b64encode(PNG).decode(), audio=base64.b64encode(b"webm").decode()),
        exam.items[0].id: ItemSubmission(text="shared reads"), exam.items[1].id: ItemSubmission(text="linear")}))
    assert stt.calls and stt.calls[0][1] == "audio/webm"
    assert graded.answers[tb.id].transcript.startswith("Each token")
    teach = next(r for r in mock.requests if "taught this concept" in r.messages[0].text)
    assert "Each token adds one key" in teach.messages[0].text and teach.messages[0].images[0].data == PNG
    assert exam_passed(graded)


@pytest.mark.anyio
async def test_force_exam_before_mastery(curriculum):
    cur, mock, _, _ = curriculum
    mock.push(reply(json.dumps(SYLLABUS)))
    await cur.build_syllabus("deck")
    mock.push(reply(json.dumps({"title": "F", "items": [
        {"kind": "short_answer", "prompt": f"q{i}", "difficulty": 2, "rubric": "r"} for i in range(3)]})))
    with pytest.raises(AssignmentGenerationError, match="teach_back"):
        await cur.create_exam("deck", force=True)


# --- debrief context -----------------------------------------------------------


@pytest.mark.anyio
async def test_debrief_context_lists_exact_mistakes_worst_first(curriculum):
    cur, mock, svc, _ = curriculum
    a = await _with_checkpoint(cur, mock)
    fb, sa, wb = a.items
    mock.push(by_prompt(("Why does", {"score": 0.5, "feedback": "Half right."})), by_prompt(("sketch", {"score": 0.1, "feedback": "Arrows reversed."})))
    graded = await cur.submit("deck", a.assignment_id, Submission(answers={
        fb.id: ItemSubmission(blanks={fb.blanks[0].id: "quadratically"}), sa.id: ItemSubmission(text="tokens"),
        wb.id: ItemSubmission(png=base64.b64encode(PNG).decode())}))
    lines = debrief_lines(graded)
    assert "3 item(s) to debrief" in lines[0]
    assert lines[1].startswith("Mistake 1 (incorrect)") and "blank 1: quadratically" in lines[1]  # score 0 first
    assert "Arrows reversed." in lines[2] and "(a sketch)" in lines[2]

    project = svc.state.get_project("local", "deck")
    session = SessionState(session_id="s", project_id="deck", mode=TutorMode.ASSIGNMENT_DEBRIEF, debrief_assignment_id=a.assignment_id)
    prompt = TurnContext(project, session, []).system_prompt("ASSIGNMENT_DEBRIEF")
    assert "[DIRECTIVE: ASSIGNMENT_DEBRIEF]" in prompt and "Arrows reversed." in prompt
    session.mode = TutorMode.EXPLAIN
    assert "Arrows reversed." not in TurnContext(project, session, []).system_prompt("EXPLAIN")


@pytest.mark.anyio
async def test_curriculum_calls_record_project_usage_and_guard_double_submit(settings):
    from backend.llm.schemas import ModelResponse, TokenUsage

    mock = MockProvider()
    priced_settings = settings.model_copy(update={
        "scribe_fast_model": "gemini-3.5-flash-lite",
        "deep_grader_model": "gemini-4-neon",
    })
    svc = Services.from_settings(priced_settings, router=ModelRouter(priced_settings, {"mock": mock}),
                               stt=FakeSTT(text="explained"), tts=FakeTTS())
    svc.state.create_project("deck", title="Inference")
    with Session(svc.engine) as db:
        ingest_pdf("local", "deck", _pdf(4), svc.storage, db)
        db.commit()
    cur = CurriculumService(svc)
    mock.push(
        ModelResponse(message=reply(json.dumps(SYLLABUS)).message, tokens=TokenUsage(input_tokens=500, output_tokens=100)),
        ModelResponse(message=reply(json.dumps(CHECKPOINT)).message, tokens=TokenUsage(input_tokens=600, output_tokens=200)),
        ModelResponse(message=reply(json.dumps({"score": 1.0, "feedback": "Good"})).message,
                      tokens=TokenUsage(input_tokens=400, output_tokens=50)),
    )
    await cur.build_syllabus("deck")
    a = await cur.create_checkpoint("deck", "ch_1")
    fb, sa, _ = a.items
    await cur.submit("deck", a.assignment_id, Submission(answers={
        fb.id: ItemSubmission(blanks={fb.blanks[0].id: "linearly"}),
        sa.id: ItemSubmission(text="one K,V per token"),
    }))
    usage = svc.usage.project_usage("deck")
    assert usage["calls"] == 3 and usage["cost_usd"] > 0

    # Double-submit guard inside store() catches concurrent second submission even if initial read saw open.
    a2 = await _with_checkpoint_open_only(cur, mock, svc)
    svc.state.update_project("local", "deck", lambda p: setattr(p.assignment(a2.assignment_id), "status", "graded"))
    # Even if we call submit directly after status changed, CurriculumError is raised cleanly.
    with pytest.raises(CurriculumError, match="already graded"):
        await cur.submit("deck", a2.assignment_id, Submission(answers={}))


async def _with_checkpoint_open_only(cur, mock, svc):
    mock.push(reply(json.dumps(CHECKPOINT)))
    return await cur.create_checkpoint("deck", "ch_1")
