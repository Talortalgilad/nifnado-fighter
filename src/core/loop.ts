import { STEP_MS } from './display';

/** Fixed-timestep accumulator: logic runs at exactly 60 steps/s whatever the display rate. */
export class FixedStep {
  private acc = 0;
  constructor(private readonly maxSteps = 5) {}
  /** returns how many fixed steps to run for this frame */
  advance(deltaMs: number): number {
    this.acc += Math.min(deltaMs, 250);
    let n = 0;
    while (this.acc >= STEP_MS && n < this.maxSteps) {
      this.acc -= STEP_MS;
      n++;
    }
    if (n === this.maxSteps) this.acc = 0; // tab was hidden: don't spiral
    return n;
  }
  reset(): void {
    this.acc = 0;
  }
}
