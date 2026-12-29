// A sculpture in the hand: what is dragged on the page turns it in the room. A press that goes nowhere is a click.

import { useRef, type PointerEvent } from "react";
import { useWorld } from "./World";

const STILL = 4; // pixels

export function useGrab(id: string, onPress?: () => void) {
  const world = useWorld(), hand = useRef<{ x: number; at: number; far: number } | null>(null);
  if (!world) return {};
  const letGo = (pressed: boolean) => {
    const was = hand.current;
    if (!was) return;
    hand.current = null;
    world.letGo(id);
    if (pressed && was.far < STILL) onPress?.();
  };
  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button || !e.isPrimary) return;
      e.preventDefault(); // or it selects what is written next to it
      e.currentTarget.setPointerCapture(e.pointerId);
      hand.current = { x: e.clientX, at: e.timeStamp, far: 0 };
      world.grab(id);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const was = hand.current, by = was ? e.clientX - was.x : 0;
      if (!was || !by) return;
      world.drag(id, by, (e.timeStamp - was.at) / 1000);
      hand.current = { x: e.clientX, at: e.timeStamp, far: was.far + Math.abs(by) };
    },
    onPointerUp: () => letGo(true),
    onPointerCancel: () => letGo(false),
    onLostPointerCapture: () => letGo(false),
  };
}
