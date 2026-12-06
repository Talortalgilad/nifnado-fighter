/**
 * Input bits, buffer and motion detection.
 * Raw input uses world directions (LEFT/RIGHT). Queries take the fighter's facing and
 * answer in relative terms (numpad notation: 6 = forward, 4 = back, 2 = down, 8 = up).
 */
export const Btn = {
  UP: 1,
  DOWN: 2,
  LEFT: 4,
  RIGHT: 8,
  LP: 16,
  HP: 32,
  LK: 64,
  HK: 128,
  SP: 256,
  SU: 512,
} as const;

export const ATTACK_BUTTONS = [Btn.HP, Btn.HK, Btn.LP, Btn.LK] as const; // priority order when pressed together
export const DIR_MASK = Btn.UP | Btn.DOWN | Btn.LEFT | Btn.RIGHT;

/** Numpad direction (1-9) of raw bits, relative to facing (+1 = facing right). */
export function numpad(bits: number, facing: 1 | -1): number {
  let h = 0;
  if (bits & Btn.RIGHT) h += 1;
  if (bits & Btn.LEFT) h -= 1;
  h *= facing;
  let v = 0;
  if (bits & Btn.UP) v += 1;
  if (bits & Btn.DOWN) v -= 1;
  return 5 + h + v * 3;
}

interface Entry {
  held: number;
  pressed: number;
}

const SIZE = 64;

export class InputBuffer {
  private hist: Entry[] = Array.from({ length: SIZE }, () => ({ held: 0, pressed: 0 }));
  private head = -1; // index of latest entry
  private count = 0; // total frames recorded
  private prev = 0;
  /** frame count at which each button bit was last consumed */
  private consumedAt = new Map<number, number>();

  /**
   * Record this frame's raw bits. When `frozen` (hit-stop / round freeze) the frame does not
   * advance: new presses merge into the latest entry so they are not aged out by the freeze.
   */
  push(bits: number, frozen = false): void {
    const pressed = bits & ~this.prev;
    this.prev = bits;
    if (frozen && this.count > 0) {
      const e = this.hist[this.head];
      e.held = bits;
      e.pressed |= pressed;
      return;
    }
    this.head = (this.head + 1) % SIZE;
    this.count++;
    const e = this.hist[this.head];
    e.held = bits;
    e.pressed = pressed;
  }

  clear(): void {
    for (const e of this.hist) {
      e.held = 0;
      e.pressed = 0;
    }
    this.prev = 0;
    this.consumedAt.clear();
  }

  get held(): number {
    return this.count > 0 ? this.hist[this.head].held : 0;
  }

  dir(facing: 1 | -1): number {
    return numpad(this.held, facing);
  }

  private entry(ago: number): Entry | null {
    if (ago >= this.count || ago >= SIZE) return null;
    return this.hist[(this.head - ago + SIZE * 2) % SIZE];
  }

  /** Was `btn` pressed within the last `window` frames and not consumed since? */
  pressedWithin(btn: number, window: number): boolean {
    const consumed = this.consumedAt.get(btn) ?? -1;
    for (let ago = 0; ago < window; ago++) {
      const e = this.entry(ago);
      if (!e) break;
      const frameNo = this.count - 1 - ago;
      if (frameNo <= consumed) break;
      if (e.pressed & btn) return true;
    }
    return false;
  }

  /** First attack button (by priority) buffered within window, or 0. */
  bufferedAttack(window: number, buttons: readonly number[] = ATTACK_BUTTONS): number {
    for (const b of buttons) if (this.pressedWithin(b, window)) return b;
    return 0;
  }

  consume(btn: number): void {
    this.consumedAt.set(btn, this.count - 1);
  }

  /**
   * Motion detection: were the relative numpad directions in `seq` entered in order within
   * the last `window` frames? Example quarter-circle-forward: [2, 3, 6].
   */
  motion(seq: readonly number[], window: number, facing: 1 | -1): boolean {
    let idx = seq.length - 1;
    for (let ago = 0; ago < window && idx >= 0; ago++) {
      const e = this.entry(ago);
      if (!e) break;
      if (numpad(e.held, facing) === seq[idx]) idx--;
    }
    return idx < 0;
  }
}
