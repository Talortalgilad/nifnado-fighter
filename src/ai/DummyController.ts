import { Btn } from '../core/input';
import type { FightSim } from '../fight/sim';

export type DummyMode = 'stand' | 'crouch' | 'block' | 'randomBlock' | 'jump' | 'human';

export const DUMMY_MODES: { id: DummyMode; label: string }[] = [
  { id: 'stand', label: 'עומדת' },
  { id: 'block', label: 'חוסמת הכל' },
  { id: 'randomBlock', label: 'חוסמת לפעמים' },
  { id: 'crouch', label: 'מתכופפת' },
  { id: 'jump', label: 'קופצת' },
  { id: 'human', label: 'שחקן 2' },
];

/** Training dummy: produces input bits like a player would, using the sim's RNG. */
export class DummyController {
  mode: DummyMode = 'stand';
  private blockThisAttack = false;
  private lastAttackFrame = -1;

  next(sim: FightSim, side: 0 | 1): number {
    const me = sim.f[side];
    const opp = sim.f[1 - side];
    const back = opp.x >= me.x ? Btn.LEFT : Btn.RIGHT;
    switch (this.mode) {
      case 'stand':
        return 0;
      case 'crouch':
        return Btn.DOWN;
      case 'jump':
        return me.airborne ? 0 : Btn.UP;
      case 'block':
      case 'randomBlock': {
        const m = opp.move;
        const attacking = opp.state === 'attack' && m && !m.throw;
        if (attacking && opp.mf <= 1 && sim.frame !== this.lastAttackFrame) {
          this.lastAttackFrame = sim.frame;
          this.blockThisAttack = this.mode === 'block' || sim.rng.chance(0.5);
        }
        const guarding = attacking || me.state === 'block';
        if (!guarding || !this.blockThisAttack) return this.mode === 'block' && guarding ? back : 0;
        if (m?.level === 'low') return back | Btn.DOWN;
        if (m?.level === 'overhead') return back;
        return back | (me.crouching ? Btn.DOWN : 0);
      }
      default:
        return 0;
    }
  }
}
