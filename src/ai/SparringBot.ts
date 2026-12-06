import { Btn } from '../core/input';
import type { FightSim } from '../fight/sim';

/**
 * Stage-1 sparring partner so a single phone can play full rounds.
 * Deliberately simple; the real CpuController (difficulty levels, personalities) is stage 3.
 * Uses only the same input bits as a human, with a reaction delay.
 */
export class SparringBot {
  private hold = 0;
  private holdFrames = 0;
  private readonly reactDelay = 18;
  private seenAttackAt = -1;

  next(sim: FightSim, side: 0 | 1): number {
    const me = sim.f[side];
    const opp = sim.f[1 - side];
    const rng = sim.rng;
    const fwd = opp.x >= me.x ? Btn.RIGHT : Btn.LEFT;
    const back = fwd === Btn.RIGHT ? Btn.LEFT : Btn.RIGHT;
    const dist = Math.abs(opp.x - me.x);

    // react to attacks after a human-like delay
    if (opp.state === 'attack' && opp.move && !opp.move.throw) {
      if (this.seenAttackAt < 0) this.seenAttackAt = sim.frame;
      if (sim.frame - this.seenAttackAt >= this.reactDelay / 3 && me.state !== 'attack' && rng.chance(0.5)) {
        return back | (opp.move.level === 'low' || (opp.move.level === 'high' && rng.chance(0.5)) ? Btn.DOWN : 0);
      }
    } else this.seenAttackAt = -1;

    if (this.holdFrames > 0) {
      this.holdFrames--;
      return this.hold;
    }
    if (me.state === 'attack' || me.inHitState) return 0;
    if (rng.chance(0.25)) {
      this.set(0, 6 + rng.int(18)); // breathe: not every frame is an action
      return 0;
    }

    const r = rng.next();
    if (dist > 260) {
      this.set(r < 0.75 ? fwd : r < 0.85 ? fwd | Btn.UP : 0, 10 + rng.int(20));
    } else if (dist > 170) {
      if (r < 0.3) this.set(fwd, 8);
      else if (r < 0.5) this.set(Btn.DOWN, 1, Btn.HK);
      else if (r < 0.65) this.set(0, 1, Btn.HP);
      else if (r < 0.75) this.set(fwd | Btn.UP, 6);
      else this.set(back, 12);
    } else {
      if (r < 0.25) this.set(0, 1, Btn.LP);
      else if (r < 0.4) this.set(Btn.DOWN, 1, Btn.LK);
      else if (r < 0.5) this.set(0, 1, Btn.HK);
      else if (r < 0.6) this.set(fwd, 1, Btn.HP); // throw attempt
      else if (r < 0.8) this.set(back, 14);
      else this.set(Btn.DOWN | back, 16);
    }
    return this.hold;
  }

  private set(dir: number, frames: number, btn = 0): void {
    this.hold = dir | btn;
    this.holdFrames = frames;
    if (btn) this.holdFrames = 0; // a button is a one-frame tap
  }
}
