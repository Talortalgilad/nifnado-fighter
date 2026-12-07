import { describe, expect, it } from 'vitest';
import { SparringBot } from '../src/ai/SparringBot';
import { Btn } from '../src/core/input';
import { CHARS, FIGHT } from '../src/fight/config';
import { FightSim } from '../src/fight/sim';

declare const process: { env: Record<string, string | undefined>; stdout: { write(s: string): void } };

/** Env for experiments: NOSP=1 normals only, OFF=246S turns off those specials / the super.
 * The sparring bot plus specials and the super, used the same way by every fighter. */
export class SpecialBot {
  private bot = new SparringBot();
  private cool = 0;
  next(sim: FightSim, side: 0 | 1): number {
    const me = sim.f[side];
    const opp = sim.f[1 - side];
    const rng = sim.rng;
    const fwd = opp.x >= me.x ? Btn.RIGHT : Btn.LEFT;
    const back = fwd === Btn.RIGHT ? Btn.LEFT : Btn.RIGHT;
    const dist = Math.abs(opp.x - me.x);
    if (process.env.NOSP) return this.bot.next(sim, side);
    if (this.cool > 0) this.cool--;
    else if (me.actionable) {
      const sup = me.data.moves[me.data.super ?? ''];
      if (sup && !process.env.OFF?.includes('S') && me.meter >= (sup.cost ?? 100) && rng.chance(0.05)) return (this.cool = 30), Btn.SU;
      if (!process.env.OFF?.includes('2') && opp.airborne && dist < 220 && rng.chance(0.08)) return (this.cool = 30), Btn.SP | Btn.DOWN;
      if (!process.env.OFF?.includes('4') && opp.state === 'attack' && dist < 200 && rng.chance(0.06)) return (this.cool = 30), Btn.SP | back;
      if (!process.env.OFF?.includes('6') && dist > 260 && rng.chance(0.03)) return (this.cool = 40), Btn.SP | fwd;
    }
    return this.bot.next(sim, side);
  }
}

function match(a: string, b: string, seed: number): 0 | 1 | -1 {
  const s = new FightSim(CHARS[a], CHARS[b], { seed });
  const bots = [new SpecialBot(), new SpecialBot()];
  for (let i = 0; i < 60 * 60 * 8; i++) {
    s.step(bots[0].next(s, 0), bots[1].next(s, 1));
    const m = s.events.find((e) => e.type === 'match');
    if (m && m.type === 'match') return m.winner;
  }
  return -1;
}

describe('balance (bot vs bot, both sides)', () => {
  it('Tal vs Yoni is close to even', () => {
    let tal = 0;
    let yoni = 0;
    const N = 150;
    for (let i = 0; i < N; i++) {
      const w1 = match('tal', 'yoni', 100 + i);
      if (w1 === 0) tal++;
      if (w1 === 1) yoni++;
      const w2 = match('yoni', 'tal', 500 + i);
      if (w2 === 0) yoni++;
      if (w2 === 1) tal++;
    }
    process.stdout.write(`\nbalance: tal ${tal} · yoni ${yoni} · draws ${2 * N - tal - yoni} (meter max ${FIGHT.meterMax})\n`);
    const share = tal / Math.max(1, tal + yoni);
    expect(share).toBeGreaterThan(0.4);
    expect(share).toBeLessThan(0.6);
  });
});
