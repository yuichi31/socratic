// How a sculpture turns: while the pointer is on it, and in the hand. Pure; scene.ts keeps one for each.

/** While the pointer is on it: not at all, a little to the side, or all the way round. */
export const TURNS = ["still", "little", "round"] as const;
export type Turns = (typeof TURNS)[number];

const LITTLE = 0.75, ROUND = 0.95; // radians; radians a second
const TAKES_UP = 2, HOME = 1.9, RUNS_OUT = 1.5; // per second
const RESTS_S = 2; // it stays as the hand left it for so long, and then looks at you again
const PER_PIXEL = 0.0085, HARDEST = 9;

export class Turning {
  turn = 0;
  private speed = 0; private held = false; private rests = 0;

  /** A moment later. True as long as it moves. */
  step(dt: number, over: boolean, how: Turns, calm: boolean): boolean {
    const near = (k: number) => 1 - Math.exp(-dt * k);
    if (this.held) { this.speed -= this.speed * near(9); return true; } // a hand that stops, stops it
    if (calm) { this.speed = 0; return false; } // only the hand turns it, and nothing turns it back
    if (over && how === "round") { this.speed += (ROUND - this.speed) * near(TAKES_UP); this.turn += this.speed * dt; this.rests = 0; return true; }
    if (this.rests > 0) {
      this.speed -= this.speed * near(RUNS_OUT); this.turn += this.speed * dt;
      if (Math.abs(this.speed) < 0.06) this.rests -= dt;
      return true;
    }
    const to = over && how === "little" ? LITTLE : 0, full = 2 * Math.PI;
    this.speed -= this.speed * near(5);
    this.turn += this.speed * dt;
    this.turn -= full * Math.round(this.turn / full); // the shorter way
    this.turn += (to - this.turn) * near(HOME);
    return Math.abs(to - this.turn) > 0.004 || Math.abs(this.speed) > 0.01;
  }

  grab(): void { this.held = true; this.speed = 0; }
  /** The hand moved by so many pixels, in so many seconds. */
  drag(pixels: number, dt: number): void {
    const by = pixels * PER_PIXEL;
    this.turn += by;
    this.speed += (Math.max(-HARDEST, Math.min(HARDEST, by / Math.max(dt, 0.004))) - this.speed) * 0.4;
  }
  letGo(): void { this.held = false; this.rests = RESTS_S; }
}
