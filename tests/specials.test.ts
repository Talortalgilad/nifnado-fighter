import { describe, expect, it } from 'vitest';
import { Btn } from '../src/core/input';
import { CHARS, FIGHT } from '../src/fight/config';
import { FightSim } from '../src/fight/sim';

const tal = CHARS.tal;
const yoni = CHARS.yoni;

/** Tal (P1, left, facing right) vs Yoni */
function sim(gap = 400, opts: { proInputs?: boolean } = {}) {
  const s = new FightSim(tal, yoni, { seed: 3, ...opts });
  s.phase = 'fight';
  s.f[0].x = 800;
  s.f[1].x = 800 + gap;
  return s;
}
function run(s: FightSim, n: number, p1: number | ((i: number) => number) = 0, p2: number | ((i: number) => number) = 0) {
  for (let i = 0; i < n; i++) s.step(typeof p1 === 'function' ? p1(i) : p1, typeof p2 === 'function' ? p2(i) : p2);
}
const press = (btn: number, extra = 0) => (i: number) => (i === 0 ? btn | extra : extra);

describe('Tal specials', () => {
  it('special button + forward throws one question mark; a second one is refused while it flies', () => {
    const s = sim(700);
    run(s, 1, Btn.SP | Btn.RIGHT);
    expect(s.f[0].move?.id).toBe('sp_question');
    run(s, tal.moves.sp_question.startup);
    expect(s.entities.filter((e) => e.sprite === 'question')).toHaveLength(1);
    run(s, 40);
    run(s, 1, Btn.SP | Btn.RIGHT);
    expect(s.f[0].move).toBeNull();
    expect(s.entities.filter((e) => e.sprite === 'question')).toHaveLength(1);
  });

  it('the question mark hits, stuns long enough to follow up, and pays meter', () => {
    const s = sim(400);
    run(s, 1, Btn.SP | Btn.RIGHT);
    let n = 0;
    while (s.f[1].health === yoni.health && n++ < 120) run(s, 1);
    const hit = tal.moves.sp_question.spawn![0].hit!;
    expect(s.f[1].health).toBe(yoni.health - hit.damage);
    expect(s.f[1].state).toBe('hitstun');
    expect(s.f[1].stun).toBe(hit.hitstun);
    expect(s.f[0].meter).toBe(hit.meterGain);
    expect(s.entities.some((e) => e.sprite === 'question')).toBe(false);
  });

  it('blocking the question mark costs chip damage only', () => {
    const s = sim(400);
    run(s, 120, press(Btn.SP | Btn.RIGHT), Btn.RIGHT); // P2 holds back (away from Tal)
    const hit = tal.moves.sp_question.spawn![0].hit!;
    expect(s.f[1].health).toBe(yoni.health - hit.chip);
  });

  it('special button + down unrolls a scroll that slows the opponent standing on it', () => {
    const s = sim(260);
    run(s, 1, Btn.SP | Btn.DOWN);
    run(s, 40);
    const scroll = s.entities.find((e) => e.sprite === 'scroll')!;
    expect(scroll).toBeTruthy();
    const x0 = s.f[1].x;
    run(s, 10, 0, Btn.RIGHT); // P2 walks back over the scroll
    const slowed = s.f[1].x - x0;
    expect(slowed).toBeCloseTo(10 * yoni.walkB * scroll.slow, 5);
  });

  it('special button + back drops a crate on the opponent (overhead, knocks down)', () => {
    const s = sim(300);
    run(s, 1, Btn.SP | Btn.LEFT);
    expect(s.f[0].move?.id).toBe('sp_crate');
    let n = 0;
    while (s.f[1].health === yoni.health && n++ < 150) run(s, 1);
    const hit = tal.moves.sp_crate.spawn![0].hit!;
    expect(s.f[1].health).toBe(yoni.health - hit.damage);
    expect(s.f[1].state).toBe('airHit');
  });

  it('a crouch-blocked crate still hits (overhead)', () => {
    const s = sim(300);
    run(s, 150, press(Btn.SP | Btn.LEFT), Btn.RIGHT | Btn.DOWN);
    expect(s.f[1].health).toBeLessThan(yoni.health - 50);
  });

  it('normals cancel into specials on hit', () => {
    const s = sim(110);
    run(s, tal.moves.s_lp.startup, press(Btn.LP));
    expect(s.f[1].state).toBe('hitstun');
    run(s, 1, Btn.SP | Btn.RIGHT);
    run(s, 8);
    expect(s.f[0].move?.id).toBe('sp_question');
  });

  it('motion input (236 + punch) works only with proInputs', () => {
    const qcf = [Btn.DOWN, Btn.DOWN | Btn.RIGHT, Btn.RIGHT, Btn.RIGHT | Btn.LP];
    const easy = sim(700);
    run(easy, 4, (i) => qcf[i]);
    expect(easy.f[0].move?.id).toBe('s_lp');
    const pro = sim(700, { proInputs: true });
    run(pro, 4, (i) => qcf[i]);
    expect(pro.f[0].move?.id).toBe('sp_question');
  });
});

describe('Tal super', () => {
  it('needs meter', () => {
    const s = sim(300);
    run(s, 1, Btn.SU);
    expect(s.f[0].move).toBeNull();
    expect(s.superFreeze).toBe(0);
  });

  it('spends a level, freezes the screen, is invulnerable, and the parts hit for big damage', () => {
    const s = sim(300);
    s.f[0].meter = FIGHT.meterMax;
    run(s, 1, Btn.SU);
    expect(s.f[0].move?.id).toBe('su_plane');
    expect(s.f[0].meter).toBe(FIGHT.meterMax - tal.moves.su_plane.cost!);
    expect(s.superFreeze).toBe(FIGHT.superFreeze);
    const x = s.f[1].x;
    run(s, 10);
    expect(s.f[1].x).toBe(x); // everything frozen
    expect(s.f[0].hurtboxes()).toHaveLength(0); // invulnerable
    run(s, FIGHT.superFreeze + 160);
    const per = tal.moves.su_plane.spawn![0].drops!.spawn.hit!.damage;
    expect(yoni.health - s.f[1].health).toBeGreaterThan(per * 3);
  });
});
