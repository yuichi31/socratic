// The study screen. It owns what is open and wires the pieces together; each piece draws itself.
//
//   session/useTutorSession   the live connection, voice, and the lesson thread
//   useQuickChecks            quiz cards inside the thread
//   useRecapGate              chapter quizzes, and waiting for slides still being drawn
//   Stage / Thread / Composer the slide, the conversation, the student's side
//
// One lesson, three layouts (settings.layout): "split" puts the slide beside the thread, "chat" puts slides
// inside it, "slides" shows the slide large with the tutor's words under it.

import {
  lazy, Suspense, useCallback, useEffect, useRef, useState, type CSSProperties,
} from "react";
import { api, type Depth, type ExtraSlideInfo, type Health, type ItemSubmission, type ReviewSummary } from "../api";
import { AssignmentPanel } from "../components/assignment/AssignmentPanel";
import { ReviewSession } from "../components/ReviewSession";
import { WhiteboardDrawer } from "../components/WhiteboardDrawer";
import { IconX } from "../components/Icons";
import { BUILD_POLL_MS, buildLine, isPending, shouldPollBuild } from "../progressive";
import { jobLabel } from "../session/jobs";
import { answeredQuestions, openQuestion, type TranscriptEntry } from "../session/transcript";
import { useProject } from "../session/useProject";
import { useTutorSession } from "../session/useTutorSession";
import { useSettings } from "../settings/SettingsContext";
import { Dialog, Sheet } from "../ui/controls";
import { Leaving } from "../ui/Leaving";
import { StatusBar } from "../ui/StatusBar";
import { Caption, saidNothingHere } from "./Caption";
import { CommandPalette } from "./CommandPalette";
import { PUPIL, shortcutKeys, studyCommands, type Modal, type Panel } from "./commands";
import { Composer } from "./Composer";
import { Divider, useSplit } from "./Divider";
import { knownOf } from "./known";
import { LessonStone } from "./LessonStone";
import { OutlinePanel } from "./OutlinePanel";
import { askAbout, PupilBar, PupilQuiz } from "./Pupil";
import { QuestionActions } from "./QuestionActions";
import { askAboutLine } from "./refs";
import { QuizCard } from "./QuizCard";
import { AllSlidesDialog, DownloadDialog, SlideRequestDialog } from "./SlideDialogs";
import { SlideMenu } from "./SlideMenu";
import { SlideNotes } from "./SlideNotes";
import { SlideStrip, spansOf } from "./SlideStrip";
import { slideSrc, SlideControls, Stage } from "./Stage";
import { StudyHeader } from "./StudyHeader";
import { chapterAt, slideHeadline, topicTitle } from "./text";
import { Thread } from "./Thread";
import { useDrawing } from "./useDrawing";
import { useQuickChecks } from "./useQuickChecks";
import { useRecapGate } from "./useRecapGate";
import { useShortcuts } from "./useShortcuts";
import { useSlideBuilds } from "./useSlideBuilds";
import { WrapUp } from "./WrapUp";
import { shareOf } from "../home/parts";
import { useMedia } from "../ui/useMedia";
import { useView, useWorld } from "../world/World";

const NotesPanel = lazy(() => import("./NotesPanel").then((m) => ({ default: m.NotesPanel }))); // Markdown is only needed here

const NOTICE_MS = 10_000;
const RIGHT = 0.8; // of a quiz card, as in WrapUp
const STRUCK = 3; // pieces that come off for one right answer
const HINTS = ["hint", "explain", "quiz", "type", "outline"]; // the commands worth a place on the status bar, four at most

interface Props {
  projectId: string;
  /** Coming from the knowledge map: the slide to open, and what to ask there. */
  arrival?: { slide: number; ask?: string } | null;
  health: Health | null;
  settingsOpen: boolean;
  onOpenSettings: (open: boolean) => void;
  onLeave: () => void;
  /** Where the lesson was opened from, which is not always home. */
  onBack: () => void;
  backTo: string;
  /** Go to a skill tree: its id, or "id/skill/test" to be tested on that skill. */
  onTree: (at: string) => void;
  /** The topic in the address doesn't exist. */
  onMissing: () => void;
}

export function StudyView({ projectId, arrival, health, settingsOpen, onOpenSettings, onLeave, onBack, backTo, onTree, onMissing }: Props) {
  const { settings, update, dark } = useSettings();
  const { layout, tools, voice, quizzes, tutor } = settings;
  const canAsk = Boolean(health?.llm_configured);

  const [panel, setPanel] = useState<Panel | null>(null);
  const [modal, setModal] = useState<Modal | null>(null);
  const [assignmentId, setAssignmentId] = useState<string | null>(null);
  const [covered, setCovered] = useState(false); // answering from memory
  const [recording, setRecording] = useState(false); // a teach-back is being recorded
  const [writingNotes, setWritingNotes] = useState(false);
  const [notes, setNotes] = useState<Record<string, string[]> | null>(null); // edits not yet confirmed
  const [renamed, setRenamed] = useState<string | null>(null);
  const [versions, setVersions] = useState<Record<number, number>>({}); // redrawn slides
  const [openExtraId, setOpenExtraId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [quote, setQuote] = useState<{ text: string } | null>(null); // from the margin into the message box
  const [dueCards, setDueCards] = useState(0);
  const startedAt = useRef(Date.now());
  const visited = useRef(new Set<number>());
  const textRef = useRef<HTMLTextAreaElement>(null);

  const course = useProject(projectId);
  const { project, refresh, assignments } = course;
  const chapters = project?.syllabus ?? [];
  useEffect(() => {
    if (course.missing) onMissing();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when it turns out to be missing
  }, [course.missing]);

  // --- the live session ---------------------------------------------------------------------------------

  const holdRef = useRef<(from: number) => boolean>(() => false);
  const [handsFull, setHandsFull] = useState(false); // drawing or answering a quiz card keeps the lesson where it is
  const session = useTutorSession(projectId, {
    settings,
    update,
    llmConfigured: canAsk,
    autoFlipPaused: settingsOpen || modal !== null || panel === "assignment" || writingNotes || handsFull,
    holdForward: useCallback((from: number) => holdRef.current(from), []),
  });
  const { view, goToSlide, setMode, stopMic } = session;
  const { slideIndex, totalSlides, transcript } = view;
  const talking = view.thinking || view.replying || session.speaking;
  const question = openQuestion(transcript);
  const title = topicTitle(renamed ?? view.title);
  const chapter = chapterAt(chapters, slideIndex);
  const slideMeta = project?.slides.find((s) => s.index === slideIndex);
  const headlineOf = useCallback(
    (i: number) => slideHeadline(project?.slides.find((s) => s.index === i)?.text), [project?.slides]);
  const pending = isPending(slideIndex, project?.pending_slides);

  const quietRefresh = useCallback(() => void refresh().catch(() => undefined), [refresh]);
  useEffect(() => {
    if (view.turnsCompleted > 0 || view.jobsFinished > 0) quietRefresh();
  }, [view.turnsCompleted, view.jobsFinished, quietRefresh]);
  const building = shouldPollBuild(project);
  useEffect(() => {
    if (!building) return;
    const timer = window.setInterval(quietRefresh, BUILD_POLL_MS);
    return () => window.clearInterval(timer);
  }, [building, quietRefresh]);
  useEffect(() => void (view.connected && visited.current.add(slideIndex)), [slideIndex, view.connected]);

  // --- quizzes -------------------------------------------------------------------------------------------

  const openAssignment = useCallback((id: string) => {
    setAssignmentId(id);
    setPanel("assignment");
  }, []);
  const gate = useRecapGate({
    projectId, enabled: quizzes.where === "chapter", project, assignments, jobs: view.jobs, slideIndex, totalSlides,
    turnsCompleted: view.turnsCompleted, busy: talking, autoAdvance: voice.advance, goToSlide, refresh, open: openAssignment,
  });
  holdRef.current = gate.hold;
  const checks = useQuickChecks({
    projectId, quizzes, enabled: canAsk && !view.pupil, chapters, taughtSlide: view.taughtSlide, turnsCompleted: view.turnsCompleted,
    busy: talking || view.pupil !== null || question !== null || panel === "assignment", editThread: session.editThread, onGraded: quietRefresh,
  });
  const assignment = assignments.find((a) => a.assignment_id === assignmentId);

  const submitAssignment = async (answers: Record<string, ItemSubmission>) => {
    if (!assignment) return;
    const graded = await api.submit(projectId, assignment.assignment_id, answers);
    await refresh();
    if (graded.kind === "recap") return; // stays open with its feedback
    setPanel(null);
    await session.debrief(graded.assignment_id);
  };
  const closeAssignment = () => {
    setPanel(null);
    setAssignmentId(null);
    setCovered(false);
    setRecording(false);
    gate.dismiss();
  };

  // --- swapped seats: the student teaches ------------------------------------------------------------------

  const teach = canAsk && tools.pupil && view.connected && !view.pupil ? () => void session.askPupil("call") : undefined;
  const taught = transcript.slice(transcript.map((e) => e.role).lastIndexOf("aside") + 1).some((e) => e.role === "student");
  const pupilBar = view.pupil && <PupilBar {...view.pupil} taught={taught && !talking} onQuiz={() => void session.askPupil("quiz")} onLeave={() => void session.askPupil("leave")} />;
  const pupilQuiz = (entry: TranscriptEntry) => entry.paper && (
    <PupilQuiz
      name={entry.pupil ?? PUPIL} paper={entry.paper} latest={!view.pupil && transcript.filter((e) => e.role !== "slide").at(-1)?.id === entry.id} onAgain={teach}
      onAsk={(question) => void session.sendText(askAbout(entry.paper!, question, entry.pupil ?? PUPIL))}
    />
  );

  const score = knownOf(chapters), knownBefore = useRef<number | null>(null);
  if (project && knownBefore.current === null) knownBefore.current = score;
  const right = answeredQuestions(transcript).filter((q) => q.outcome === "correct").length + Object.values(checks.cards).filter((c) => (c.assignment?.score ?? 0) >= RIGHT).length;
  // Its sculpture: the camera stands before it, and what you get right breaks stone off.
  const world = useWorld(), staged = useMedia("(min-width: 64rem) and (min-height: 35rem)") && world !== null, slips = project?.misconceptions ?? [], open = slips.filter((m) => m.status === "open").length;
  useView({ kind: "close", id: projectId });
  useEffect(() => { if (project) world?.meet({ id: projectId, title, tree: false, share: shareOf(score), open, mended: slips.length - open }); }, [world, project !== null, projectId, title, score, open, slips.length]); // eslint-disable-line react-hooks/exhaustive-deps -- only what is shown
  useEffect(() => { if (right > 0) world?.strike(projectId, 0, STRUCK); }, [world, projectId, right]);
  useEffect(() => { world?.promise(projectId, view.thinking ? 0.5 : 0); }, [world, projectId, view.thinking]);
  const card = (entry: TranscriptEntry) => {
    const check = checks.cards[entry.id];
    if (!check) return null;
    const isLast = [...transcript].reverse().find((e) => e.role === "check")?.id === entry.id;
    return (
      <QuizCard
        card={check} active={checks.openId === entry.id}
        onContinue={isLast && check.span.slide === slideIndex && slideIndex < totalSlides - 1 ? () => goToSlide(slideIndex + 1) : undefined}
        onSubmit={(answer) => void checks.submit(entry.id, answer)}
        onSkip={(skipped) => checks.skip(entry.id, skipped)}
        onRetry={() => checks.retry(entry.id)}
        onDiscuss={() => check.assignment && void session.debrief(check.assignment.assignment_id)}
        onTeach={isLast ? teach : undefined}
      />
    );
  };

  // --- slides made during the lesson ---------------------------------------------------------------------

  const openExtra = project?.extra_slides?.find((e) => e.extra_id === openExtraId) ?? null;
  useEffect(() => {
    if (openExtra && openExtra.after_index !== slideIndex) setOpenExtraId(null);
  }, [openExtra, slideIndex]);
  const { viewExtra } = session;
  const showExtra = useCallback((id: string | null) => {
    setOpenExtraId(id);
    viewExtra(id);
  }, [viewExtra]);
  const { latestExtra } = view;
  useEffect(() => {
    if (!latestExtra) return;
    void refresh().then(() => {
      if (latestExtra.afterIndex === slideIndex) showExtra(latestExtra.extraId);
    }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reacts to new slides only, not to later moves
  }, [latestExtra]);
  const builds = useSlideBuilds(projectId, {
    onExtra: (extra: ExtraSlideInfo | undefined) => {
      quietRefresh();
      if (extra && extra.after_index === slideIndex) showExtra(extra.extra_id);
      else if (extra) setNotice(`Your new slide is ready after slide ${extra.after_index + 1}.`);
    },
    onRedrawn: (index) => {
      setVersions((v) => ({ ...v, [index]: (v[index] ?? 0) + 1 }));
      quietRefresh();
    },
    onError: setNotice,
  });

  // --- notes ---------------------------------------------------------------------------------------------

  const slideNotes = notes ?? project?.slide_notes ?? {};
  useEffect(() => setNotes(null), [project]);
  const saveNotes = async (bullets: string[]) => {
    setNotes({ ...slideNotes, [String(slideIndex)]: bullets });
    try {
      setNotes((await api.saveSlideNotes(projectId, slideIndex, bullets)).slide_notes);
      quietRefresh();
    } catch (err) {
      setNotes(null);
      setNotice(`That note wasn't saved. ${err instanceof Error ? err.message : ""}`);
    }
  };
  // Who writes notes is one setting for every topic; the server stores it per topic.
  const notesMode = tools.notes && tools.autoNotes ? "auto" : "manual";
  const { setNotesModePreference } = session;
  useEffect(() => {
    if (view.connected && project && project.notes_mode !== notesMode) {
      setNotesModePreference(notesMode);
      void api.setNotesMode(projectId, notesMode).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when the setting or the topic changes
  }, [view.connected, project?.project_id, notesMode]);

  // --- drawing -------------------------------------------------------------------------------------------

  const drawing = useDrawing(setMode, tools, view.pendingDiagrams.length);
  const { boardOpen, annotating, closeBoard, toggleAnnotating } = drawing;
  useEffect(() => setHandsFull(checks.openId !== null || boardOpen || annotating), [checks.openId, boardOpen, annotating]);

  // --- a tool that was switched off closes ---------------------------------------------------------------

  useEffect(() => {
    if ((!tools.outline && panel === "outline") || (!tools.notes && panel === "notes")) setPanel(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the tools change
  }, [tools.outline, tools.notes]);
  useEffect(() => {
    if (voice.input !== "handsfree") void stopMic();
  }, [voice.input, stopMic]);

  // --- actions -------------------------------------------------------------------------------------------

  const togglePanel = (name: Panel) => setPanel((p) => (p === name ? null : name));
  const ask = (prompt: string, slide?: number) => {
    if (typeof slide === "number" && slide !== slideIndex) goToSlide(slide);
    if (window.innerWidth < 1100) setPanel(null);
    void session.sendText(prompt);
  };
  const arrived = useRef(false);
  useEffect(() => {
    if (!arrival || arrived.current || !view.connected) return;
    arrived.current = true;
    if (arrival.slide < totalSlides && arrival.slide !== slideIndex) goToSlide(arrival.slide);
    if (arrival.ask && canAsk) void session.sendText(arrival.ask);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as soon as the lesson is connected
  }, [view.connected]);
  const finish = async () => {
    session.stopSpeaking();
    try {
      const summary: ReviewSummary = await api.reviewSummary();
      setDueCards(summary.by_project[projectId] ?? 0);
    } catch {
      setDueCards(0);
    }
    setModal("finish");
  };
  const quizMe = () => checks.askNow(slideIndex);

  const split = useSplit(settings.splitPct, (splitPct) => update({ splitPct }));
  const commands = studyCommands({
    layout, tools, voice, dark, canAsk, slideIndex, totalSlides, canRedraw: Boolean(slideMeta?.has_html),
    questionOpen: question !== null, cardOpen: checks.openId !== null,
    explain: session.narrateCurrentSlide, quiz: quizMe, teach, hint: () => void session.askForHelp("hint"), goToSlide,
    type: () => textRef.current?.focus(), open: setModal, panel: togglePanel, sketchpad: drawing.toggleBoard, markup: drawing.toggleAnnotating,
    setAdvance: session.setAutoFlip, mic: () => void session.toggleMic(), update, settings: () => onOpenSettings(!settingsOpen),
    finish: () => void finish(), leave: onLeave,
  });
  useShortcuts({
    keys: { ...shortcutKeys(commands), "?": () => setModal("palette") },
    talk: voice.input !== "off" && view.connected && !recording
      ? { start: () => void session.startPushToTalk(), stop: () => void session.stopPushToTalk(), cancel: session.cancelPushToTalk, held: session.isPttHeld }
      : undefined,
    onPalette: () => setModal("palette"),
    onEscape: () => {
      if (settingsOpen) onOpenSettings(false);
      else if (annotating) toggleAnnotating();
      else if (boardOpen) closeBoard();
      else if (panel === "assignment") return; // answers would be lost: close it with its own button
      else setPanel(null);
    },
    blocked: boardOpen,
  });

  const hints = (view.pupil ? ["type"] : HINTS).flatMap((id) => commands.filter((c) => c.id === id && c.keys).map((c) => ({ keys: c.keys!, label: c.label, run: c.run }))).slice(0, 4);

  // --- pieces the layouts share --------------------------------------------------------------------------

  const strip = <SlideStrip chapters={spansOf(chapters)} index={slideIndex} total={totalSlides} onGo={goToSlide} />;
  const nobodySpoke = !transcript.some((e) => e.role !== "slide") && !view.thinking; // how to begin is offered where they will talk
  const controls = (side: "up" | "down") => (
    <SlideControls index={slideIndex} total={totalSlides} strip={side === "up" && strip} onGo={goToSlide} explain={!nobodySpoke && !(layout === "slides" && !asked && saidNothingHere(transcript))} canExplain={canAsk && !pending && view.connected && !view.pupil}
      onExplain={session.narrateCurrentSlide} onFinish={() => void finish()}>
      <SlideMenu
        side={side} canAsk={canAsk} canDraw={tools.markup && layout !== "chat"} htmlUrl={slideMeta?.has_html ? api.slideHtmlUrl(projectId, slideIndex) : null}
        onQuiz={quizMe} onTeach={teach} onDraw={toggleAnnotating} onOpen={setModal}
      />
    </SlideControls>
  );
  const stage = (
    <Stage
      projectId={projectId} index={slideIndex} total={totalSlides} versions={versions} headline={headlineOf(slideIndex)}
      live={slideMeta?.live ?? false} moved={view.slideMove?.slide === slideIndex ? view.slideMove : null}
      onExplored={session.explored} onGuess={(g) => canAsk && void session.sendGuess(g)}
      pending={pending} covered={covered} extras={project?.extra_slides ?? []} openExtra={openExtra}
      onOpenExtra={showExtra} onCloseExtra={() => showExtra(null)}
      annotations={tools.tutorMarks ? view.slideAnnotations[slideIndex] ?? [] : []}
      onClearAnnotations={() => session.clearProfessorAnnotations(slideIndex)}
      annotating={annotating} onStopAnnotating={toggleAnnotating} onSendAnnotation={session.sendWhiteboard}
      countdown={slideIndex < totalSlides - 1 ? session.autoFlipCountdown : null} onStay={session.cancelAutoFlip} onAdvance={session.advanceNow}
    />
  );
  const questionActions = canAsk && (
    <QuestionActions attempt={view.probeAttempts} tries={tutor.patience} disabled={talking && !session.speaking}
      onHint={() => void session.askForHelp("hint")} onExplain={() => void session.askForHelp("explain")} />
  );
  const starters = canAsk && (
    <div className="starters">
      <button type="button" className="btn" disabled={!view.connected || pending} onClick={session.narrateCurrentSlide}>Explain this slide</button>
      <button type="button" className="btn" disabled={!view.connected || pending} onClick={quizMe}>Ask me something first</button>
    </div>
  );
  const begin = (
    <div className="begin">
      <p>{project?.brief?.hook && slideIndex === 0 ? project.brief.hook : `We're on slide ${slideIndex + 1}${chapter ? `, in “${chapter.title}”` : ""}. Where would you like to start?`}</p>
      {starters}
    </div>
  );
  const opening = (
    <>
      {project?.rolling_summary && (
        <details className="last-time">
          <summary>Last time</summary>
          <p>{project.rolling_summary}</p>
        </details>
      )}
      {nobodySpoke && layout !== "chat" && begin}
    </>
  );
  const threadSlide = (entry: TranscriptEntry, latest: boolean) => {
    const i = entry.slideIndex ?? 0;
    if (layout !== "chat") return <p className="slide-marker"><button type="button" onClick={() => goToSlide(i)}>Slide {i + 1}</button> <span>{headlineOf(i)}</span></p>;
    if (!latest) {
      return (
        <button type="button" className="past-slide" onClick={() => goToSlide(i)} aria-label={`Back to slide ${i + 1}`}>
          <img src={slideSrc(projectId, i, versions)} alt="" loading="lazy" />
          <span>Slide {i + 1}<span className="muted">{headlineOf(i)}</span></span>
        </button>
      );
    }
    return (
      <div className="thread-slide">
        {stage}
        {controls("down")}
        {nobodySpoke && starters}
      </div>
    );
  };
  const thread = (
    <Thread
      entries={transcript} openQuestionId={question?.id ?? null} thinking={view.thinking} opening={opening} questionActions={questionActions}
      renderSlide={threadSlide} renderCheck={card} renderPaper={pupilQuiz} onGoToSlide={goToSlide}
      onAskAbout={(text) => setQuote({ text: askAboutLine(text) })}
      onPinDiagram={tools.sketchpad ? (d) => void session.showDiagram(d.format, d.source, d.title, d.caption) : undefined}
    />
  );
  const composer = (
    <Composer
      input={voice.input} mic={view.mic} ptt={session.ptt} pttHint={session.pttHint} speaking={session.speaking}
      disabled={!view.connected || view.pupil?.quiz === true} answering={question !== null} pupil={view.pupil?.name} textRef={textRef} quote={quote}
      onToggleMic={() => void session.toggleMic()} onStartPtt={() => void session.startPushToTalk()} onStopPtt={() => void session.stopPushToTalk()}
      onCancelPtt={session.cancelPushToTalk} onStopSpeaking={session.stopSpeaking} onSend={(t) => void session.sendText(t)}
    />
  );
  const openCheck = checks.openId && transcript.find((e) => e.id === checks.openId);
  const lastCheck = [...transcript].reverse().find((e) => e.role === "check" || e.role === "paper" || e.role === "tutor" || e.role === "slide");
  const captionCheck = openCheck || (lastCheck?.role === "check" || lastCheck?.role === "paper" ? lastCheck : null);

  const asked = captionCheck && (captionCheck.role === "paper" ? pupilQuiz(captionCheck) : card(captionCheck));

  // --- status, in words, only when there is something to say -----------------------------------------------

  const line = project && buildLine(project);
  const job = [...view.jobs].reverse().find((j) => j.status === "dispatched");
  const status = gate.waitingSlide !== null
    ? `Slide ${gate.waitingSlide + 1} is still being drawn.`
    : builds.running[0]?.label ?? (line && line.state !== "none" ? line.text : job ? jobLabel(job).replace(/…$/, "") : null);
  const error = view.errors.at(-1) ?? course.error ?? notice;
  const dismissError = () => {
    session.dismissErrors();
    course.clearError();
    setNotice(null);
  };
  // Nothing to do about it: it goes by itself. With a "Try again" it waits.
  useEffect(() => {
    if (!error || view.retryText) return;
    const timer = window.setTimeout(dismissError, NOTICE_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per message
  }, [error, view.retryText]);

  return (
    <div className={`study layout-${layout}${world ? " hall" : ""}`} style={{ "--split": `${split.pct}%` } as CSSProperties}>
      <StudyHeader
        title={title} chapter={chapter?.title ?? null} status={status} connected={view.connected} offline={view.lost} stats={view.stats}
        layout={layout} tools={tools} panel={panel} boardOpen={boardOpen} settingsOpen={settingsOpen}
        onBack={onBack} backTo={backTo} onOpen={setModal} onFinish={() => void finish()} onReconnect={session.reconnect} onLayout={(next) => update({ layout: next })}
        onPanel={togglePanel} onBoard={drawing.toggleBoard} onSettings={() => onOpenSettings(!settingsOpen)}
      />

      {health && !canAsk && (
        <p className="key-notice">The tutor needs a Gemini key: add <code>GEMINI_API_KEY</code> to <code>.env</code> and restart. Slides, notes and the sketchpad work without it.</p>
      )}

      <main>
        {layout === "split" && (
          <>
            <section className="slide-side" aria-label="Slide">
              {stage}
              {controls("up")}
              {tools.notes && tools.notesUnderSlide && !covered && (
                <SlideNotes slideIndex={slideIndex} bullets={slideNotes[String(slideIndex)] ?? []} onSave={saveNotes} onEditing={setWritingNotes} />
              )}
              {staged && project && <LessonStone id={projectId} score={score} />}
            </section>
            <Divider {...split} />
            <section className="talk-side" aria-label="Conversation">{thread}{pupilBar}{composer}</section>
          </>
        )}
        {layout === "chat" && <section className="talk-side" aria-label="Conversation">{thread}{pupilBar}{composer}</section>}
        {layout === "slides" && (
          <section className={staged ? "slide-side staged" : "slide-side"} aria-label="Slide">
            <div className="slide-and-say">
              <div className={asked && !staged ? "slide-row with-card" : "slide-row"}>
                {stage}
                {asked && !staged && <div className="slide-card">{asked}</div>}
              </div>
              {asked && staged ? <div className="stage-card">{asked}</div>
                : !openCheck && <Caption entries={transcript} openQuestionId={question?.id ?? null} thinking={view.thinking} idle={staged ? begin : starters} actions={questionActions} />}
            </div>
            {staged && <LessonStone id={projectId} score={score} />}
            {pupilBar}
            <div className="slides-foot">{controls("up")}{composer}</div>
          </section>
        )}
        {(tools.sketchpad || boardOpen) && (
          <WhiteboardDrawer open={boardOpen} onClose={closeBoard} onSend={(png) => session.sendWhiteboard(png)} pending={view.pendingDiagrams} onPlaced={session.diagramsPlaced} />
        )}
      </main>
      <StatusBar keys={[...hints, { keys: "?", label: "All commands", run: () => setModal("palette") }]}>
        {!view.connected ? (view.lost ? "Offline" : "Connecting") : view.pupil ? `Teaching ${view.pupil.name}` : <>Slide <span className="num">{slideIndex + 1}</span> of <span className="num">{totalSlides}</span>{chapter && `, ${chapter.title}`}</>}
      </StatusBar>

      {panel === "outline" && project && !settingsOpen && (
        <Sheet title="Outline" onClose={() => setPanel(null)}>
          <OutlinePanel
            project={project} assignments={assignments} slideIndex={slideIndex} busy={course.busy} canAsk={canAsk && view.connected}
            onBuildOutline={() => void course.run("outline", () => api.buildSyllabus(projectId))}
            onSetDepth={(id, depth: Depth) => void course.run("depth", () => api.setDepth(projectId, id, depth))}
            onGoToSlide={goToSlide} onOpenAssignment={openAssignment} onAsk={ask}
            onCheckpoint={async (id) => {
              const made = await course.run(`checkpoint:${id}`, () => api.createCheckpoint(projectId, id));
              if (made) openAssignment(made.assignment_id);
            }}
            onExam={async (force) => {
              const made = await course.run("exam", () => api.createExam(projectId, force));
              if (made) openAssignment(made.assignment_id);
            }}
            onResolve={async (id, resolved) => {
              await api.resolveMisconception(projectId, id, resolved).catch((e) => setNotice(String(e)));
              await refresh();
            }}
          />
        </Sheet>
      )}
      {panel === "notes" && project && !settingsOpen && (
        <Sheet title="Notes" onClose={() => { setPanel(null); setWritingNotes(false); }}>
          <Suspense fallback={<span className="spinner" />}>
            <NotesPanel
              projectId={projectId} slideIndex={slideIndex} slideNotes={slideNotes} notes={project.notes_markdown ?? ""} citations={project.citations ?? []}
              diagrams={project.diagrams ?? []} auto={tools.autoNotes} onSaveSlide={saveNotes} onEditing={setWritingNotes} onGoToSlide={goToSlide}
      onPinDiagram={tools.sketchpad ? (d) => void session.showDiagram(d.format, d.source, d.title, d.caption) : undefined}
            />
          </Suspense>
        </Sheet>
      )}
      {((panel === "assignment" && assignment) || gate.waitingFor !== null) && (
        <Sheet title={assignment?.kind === "final_exam" ? "Final exam" : assignment?.kind === "checkpoint" ? "Chapter test" : "Recap"} onClose={closeAssignment}>
          {assignment ? (
            <AssignmentPanel
              key={assignment.assignment_id + assignment.status} assignment={assignment} onSubmit={submitAssignment}
              onDebrief={() => { setPanel(null); void session.debrief(assignment.assignment_id); }} onClose={closeAssignment} onHideSlide={setCovered}
              onRecordingChange={(on) => { setRecording(on); if (on) void stopMic(); }}
            />
          ) : gate.error ? (
            <div className="panel-empty">
              <p className="error-text">{gate.error}</p>
              <button type="button" className="btn" onClick={() => void gate.retry()}>Try again</button>
            </div>
          ) : (
            <p className="panel-empty" role="status"><span className="spinner" /> Writing your questions</p>
          )}
        </Sheet>
      )}

      {modal === "slides" && <AllSlidesDialog projectId={projectId} total={totalSlides} index={slideIndex} chapters={chapters} extras={project?.extra_slides ?? []} pending={project?.pending_slides} versions={versions} onGo={goToSlide} onOpenExtra={(e) => showExtra(e.extra_id)} onClose={() => setModal(null)} />}
      {(modal === "add" || modal === "redraw") && <SlideRequestDialog kind={modal} onClose={() => setModal(null)} onSubmit={(request) => void (modal === "add" ? builds.add : builds.redraw)(slideIndex, request)} />}
      {modal === "download" && <DownloadDialog projectId={projectId} index={slideIndex} total={totalSlides} hasPdf={project?.has_pdf} slide={slideMeta} onClose={() => setModal(null)} />}
      {modal === "palette" && <CommandPalette commands={commands} onClose={() => setModal(null)} />}
      {modal === "review" && <ReviewSession projectId={projectId} title={title} onClose={() => setModal(null)} />}
      {modal === "rename" && (
        <RenameDialog title={title} onClose={() => setModal(null)} onRename={async (next) => {
          setRenamed(next);
          await api.renameProject(projectId, next).catch((e) => { setRenamed(null); setNotice(String(e)); });
        }} />
      )}
      {modal === "finish" && (
        <WrapUp id={world ? projectId : undefined}
          onClose={() => setModal(null)} onLeave={onLeave} skill={project?.skill ?? null} onTree={onTree} onReview={tools.reviewCards ? () => setModal("review") : undefined}
          onWorkOnGap={canAsk ? (g) => { setModal(null); ask(`Help me fix this misconception on "${g.concept}": ${g.description}. Quiz me on it step by step.`, g.logged_at_slide ?? undefined); } : undefined}
          sitting={{
            minutes: Math.round((Date.now() - startedAt.current) / 60_000), slides: visited.current.size, questions: answeredQuestions(transcript),
            checks: Object.values(checks.cards).flatMap((c) => (c.assignment?.status === "graded" ? [c.assignment] : [])),
            gaps: (project?.misconceptions ?? []).filter((m) => m.status === "open"), dueCards, known: [knownBefore.current ?? score, score],
          }}
        />
      )}

      {session.audioBlocked && voice.speak && (
        <Leaving className="toast"><span>Your browser is holding the tutor's voice back.</span><button type="button" className="btn compact" onClick={() => void session.unlockAudio()}>Turn sound on</button></Leaving>
      )}
      {error && (
        <Leaving className="toast" role="alert">
          <span>{error}</span>
          {view.retryText && <button type="button" className="btn compact" onClick={() => void session.retry()}>Try again</button>}
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={dismissError}><IconX size={16} /></button>
        </Leaving>
      )}
    </div>
  );
}

function RenameDialog({ title, onRename, onClose }: { title: string; onRename: (next: string) => void; onClose: () => void }) {
  const [text, setText] = useState(title);
  return (
    <Dialog title="Rename this topic" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) onRename(text.trim()); onClose(); }}>
        <input data-autofocus className="field" value={text} maxLength={120} aria-label="Topic name" onChange={(e) => setText(e.target.value)} />
        <div className="dialog-actions">
          <button type="button" className="btn quiet" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!text.trim()}>Rename</button>
        </div>
      </form>
    </Dialog>
  );
}
