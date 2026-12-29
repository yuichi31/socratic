// Where the sculpture of the topic stands in a lesson, and how much of it is known. The stone itself is in the room
// (world/): it breaks off when you get something right.

import { Rolling } from "../ui/Rolling";
import { useGrab } from "../world/useGrab";

export function LessonStone({ id, score }: { id: string; /** In percent. */ score: number }) {
  const held = useGrab(id);
  return (
    <div className="lesson-stone">
      <span className="stand" data-stands={id} aria-hidden="true" title="Drag to turn it" {...held} />
      <p><span className="big-number"><Rolling value={score} /><small>%</small></span><span>known</span></p>
    </div>
  );
}
