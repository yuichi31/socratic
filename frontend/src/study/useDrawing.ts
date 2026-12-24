// The two places a student can draw: on the slide, and on the sketchpad. One at a time, and while either is
// open the tutor looks at the drawing (WHITEBOARD_CRITIQUE).

import { useCallback, useEffect, useState } from "react";
import type { TutorMode } from "../protocol";
import type { Settings } from "../settings/schema";

export function useDrawing(setMode: (mode: TutorMode) => void, tools: Settings["tools"], diagramsWaiting: number) {
  const [annotating, setAnnotating] = useState(false);
  const [boardOpen, setBoardOpen] = useState(false);
  const [critiquing, setCritiquing] = useState(false);
  const openBoard = useCallback(() => {
    setAnnotating(false);
    setBoardOpen(true);
    setCritiquing(true);
    setMode("WHITEBOARD_CRITIQUE");
  }, [setMode]);
  const closeBoard = useCallback(() => {
    setBoardOpen(false);
    if (critiquing) setMode("EXPLAIN");
    setCritiquing(false);
  }, [critiquing, setMode]);
  const toggleAnnotating = useCallback(() => {
    setBoardOpen(false);
    setCritiquing(false);
    setMode(annotating ? "EXPLAIN" : "WHITEBOARD_CRITIQUE");
    setAnnotating(!annotating);
  }, [annotating, setMode]);
  useEffect(() => {
    if (diagramsWaiting > 0) setBoardOpen(true); // a tutor diagram was sent to the sketchpad
  }, [diagramsWaiting]);

  // A tool that was switched off closes.
  useEffect(() => {
    if (!tools.sketchpad && boardOpen) closeBoard();
    if (!tools.markup && annotating) toggleAnnotating();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the tools change
  }, [tools.sketchpad, tools.markup]);

  return { annotating, boardOpen, openBoard, closeBoard, toggleAnnotating, toggleBoard: boardOpen ? closeBoard : openBoard };
}
