// Many stones at once, for a skill tree or the garden: a figure for each and a picture of it as it was last seen. Turning them would
// mean drawing all of them again for every frame, so each frame only draws the ones that are furthest out of date.

import { Figure } from "./figure";
import { formOf, solid, solidFor } from "./forms";
import { byCard, carveOut } from "./marble";
import type { Stone } from "./paint";

const ROOM = 1.18; // of a picture round its stone
const PER_FRAME = 7;
const TURNED = 0.012, GROWN = 0.12; // how much it may be out of date and still pass
const MS = 9; // no more of a frame than this, where they are drawn without a graphics card

export interface Want { id: string; yaw: number; tilt: number; /** Half its height in pixels of the screen. */ px: number; /** How much the air takes of it, 0 to 1. */ mist: number; /** Cast in gold: here is where to go on. */ gold: boolean }
interface Cut { figure: Figure; canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; yaw: number; tilt: number; px: number; mist: number; gold: boolean; look: number }

export class Stones {
  private readonly cuts = new Map<string, Cut>();
  private look = 0;
  private stone: Stone | null = null;
  private gold: Stone | null = null;
  private air = "#fff";
  private card = byCard();

  /** Another look: everything is drawn again. */
  dress(stone: Stone, gold: Stone, air: string): void {
    this.stone = stone;
    this.gold = gold;
    this.air = air;
    this.look++;
  }

  /** A skill's form, as smooth as it is known. The goal has one of Plato's solids, or the form it is given. */
  shape(id: string, name: string, goal: boolean, share: number, still: boolean): void {
    let cut = this.cuts.get(id);
    if (!cut) {
      const canvas = document.createElement("canvas");
      cut = { figure: new Figure(), canvas, ctx: canvas.getContext("2d")!, yaw: 9, tilt: 0, px: 0, mist: 0, gold: false, look: -1 };
      this.cuts.set(id, cut);
      still = true;
    }
    cut.figure.show(goal ? solid(solidFor(name)) : formOf(name), share, still);
  }

  spin(id: string): void {
    this.cuts.get(id)?.figure.spin();
  }

  keepOnly(ids: ReadonlySet<string>): void {
    for (const id of this.cuts.keys()) if (!ids.has(id)) this.cuts.delete(id);
  }

  /** Brings the pictures up to date, the worst first. True when some still aren't. */
  refresh(wants: readonly Want[], dt: number, ratio: number): boolean {
    if (!this.stone) return false;
    if (this.card !== byCard()) { this.card = byCard(); this.look++; }
    const due = wants.flatMap((w) => {
      const cut = this.cuts.get(w.id);
      if (!cut) return [];
      const alive = cut.figure.step(dt), off = Math.abs(w.yaw - cut.yaw) + Math.abs(w.tilt - cut.tilt), size = Math.abs(w.px / (cut.px || 1) - 1);
      return alive || cut.look !== this.look || off > TURNED || size > GROWN || Math.abs(w.mist - cut.mist) > 0.03 || w.gold !== cut.gold ? [{ w, cut, worst: (alive || cut.look !== this.look ? 10 : 0) + off * w.px + size }] : [];
    }).sort((a, b) => b.worst - a.worst);
    const began = performance.now();
    let done = 0;
    for (const { w, cut } of due) {
      if (done >= PER_FRAME || (done > 0 && performance.now() - began > MS)) return true;
      this.draw(cut, w, ratio);
      done++;
    }
    return due.some(({ cut }) => !cut.figure.settled);
  }

  /** Puts the picture of one on the screen. */
  put(ctx: CanvasRenderingContext2D, id: string, x: number, y: number, px: number): void {
    const cut = this.cuts.get(id);
    if (!cut?.px) return;
    const half = px * ROOM;
    ctx.drawImage(cut.canvas, x - half, y - half, 2 * half, 2 * half);
  }

  private draw(cut: Cut, w: Want, ratio: number): void {
    const { figure: f, canvas, ctx } = cut, side = Math.max(8, Math.round(2 * w.px * ROOM * ratio));
    if (canvas.width !== side) canvas.width = canvas.height = side;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, side, side);
    const middle = side / ratio / 2;
    carveOut(ctx, side, side, ratio, f.now, w.gold ? this.gold! : this.stone!, { yaw: w.yaw, tilt: w.tilt, x: middle, y: middle, k: w.px, turn: f.turn, front: f.front, sun: 0.7, step: 2 }, f.corners);
    if (w.mist > 0.01) {
      ctx.globalCompositeOperation = "source-atop";
      ctx.globalAlpha = w.mist;
      ctx.fillStyle = this.air;
      ctx.fillRect(0, 0, middle * 2, middle * 2);
      ctx.globalAlpha = 1;
    }
    Object.assign(cut, { yaw: w.yaw, tilt: w.tilt, px: w.px, mist: w.mist, gold: w.gold, look: this.look });
  }
}
