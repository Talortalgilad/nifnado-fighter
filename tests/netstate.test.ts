import { describe, expect, it } from 'vitest';
import { Rng } from '../src/core/rng';
import { CHARS } from '../src/fight/config';
import { FightSim } from '../src/fight/sim';
import { checksum, loadState, saveState } from '../src/net/state';

/** Random but human-ish input: holds a direction for a while, taps buttons. Own RNG, never the sim's. */
export function randomPlayer(seed: number): () => number {
  const r = new Rng(seed);
  let dir = 0;
  let left = 0;
  return () => {
    if (left-- <= 0) {
      dir = [0, 1, 2, 4, 8, 6, 10, 9, 5][r.int(9)];
      left = 4 + r.int(30);
    }
    const btn = r.chance(0.08) ? [16, 32, 64, 128, 256, 512][r.int(6)] : 0;
    return dir | btn;
  };
}

describe('sim save / restore', () => {
  it('restoring a saved state and replaying the same inputs gives the same result', () => {
    const s = new FightSim(CHARS.tal, CHARS.yoni, { seed: 9 });
    const a = randomPlayer(1);
    const b = randomPlayer(2);
    for (let i = 0; i < 600; i++) s.step(a(), b());
    const saved = saveState(s);
    const h0 = checksum(saved);
    const inputs: [number, number][] = [];
    for (let i = 0; i < 600; i++) {
      const x: [number, number] = [a(), b()];
      inputs.push(x);
      s.step(...x);
    }
    const end = checksum(saveState(s));
    loadState(s, JSON.parse(JSON.stringify(saved)));
    expect(checksum(saveState(s))).toBe(h0);
    for (const x of inputs) s.step(...x);
    expect(checksum(saveState(s))).toBe(end);
    expect(s.f[0].data).toBe(CHARS.tal);
  });
});
