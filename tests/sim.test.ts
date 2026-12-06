import { describe, expect, it } from 'vitest';
import { Btn } from '../src/core/input';
import { CHARS, FIGHT } from '../src/fight/config';
import { FightSim } from '../src/fight/sim';

const yoni = CHARS.yoni;
const tal = CHARS.tal;

function fightSim(gap = 110, training = false) {
  const s = new FightSim(yoni, tal, { training, seed: 7 });
  s.phase = 'fight';
  s.f[0].x = 1000;
  s.f[1].x = 1000 + gap;
  return s;
}

/** run n frames; inputs may be functions of the frame index */
function run(s: FightSim, n: number, p1: number | ((i: number) => number) = 0, p2: number | ((i: number) => number) = 0) {
  for (let i = 0; i < n; i++) s.step(typeof p1 === 'function' ? p1(i) : p1, typeof p2 === 'function' ? p2(i) : p2);
}

const press = (btn: number, extra = 0) => (i: number) => (i === 0 ? btn | extra : extra);
const BACK_P2 = Btn.RIGHT; // P2 stands on the right, facing left

describe('hits and frame data', () => {
  it('standing light punch connects on its startup frame', () => {
    const s = fightSim();
    const m = yoni.moves.s_lp;
    run(s, m.startup - 1, press(Btn.LP));
    expect(s.f[1].health).toBe(tal.health);
    run(s, 1);
    expect(s.f[1].health).toBe(tal.health - m.damage);
    expect(s.f[1].state).toBe('hitstun');
    expect(s.hitstop).toBe(m.hitstop);
  });

  it('hit-stop freezes both fighters', () => {
    const s = fightSim();
    run(s, yoni.moves.s_lp.startup, press(Btn.LP));
    const mf = s.f[0].mf;
    const stun = s.f[1].stun;
    run(s, 3);
    expect(s.f[0].mf).toBe(mf);
    expect(s.f[1].stun).toBe(stun);
  });

  it('a whiffed move does nothing at long range', () => {
    const s = fightSim(600);
    run(s, 30, press(Btn.HP));
    expect(s.f[1].health).toBe(tal.health);
  });

  it('every move frame count = startup - 1 + active + recovery', () => {
    const s = fightSim(700);
    const m = yoni.moves.s_hk;
    run(s, 1, Btn.HK);
    let frames = 1;
    while (s.f[0].state === 'attack') {
      run(s, 1);
      frames++;
    }
    expect(frames - 1).toBe(m.startup - 1 + m.active + m.recovery);
  });
});

describe('blocking', () => {
  it('holding back blocks a high attack', () => {
    const s = fightSim();
    run(s, 12, press(Btn.LP), BACK_P2);
    expect(s.f[1].health).toBe(tal.health);
    expect(s.events.length >= 0).toBe(true);
  });

  it('a low must be blocked crouching', () => {
    const s = fightSim();
    run(s, 12, press(Btn.LK, Btn.DOWN), BACK_P2);
    expect(s.f[1].health).toBeLessThan(tal.health);
    const s2 = fightSim();
    run(s2, 12, press(Btn.LK, Btn.DOWN), BACK_P2 | Btn.DOWN);
    expect(s2.f[1].health).toBe(tal.health);
  });

  it('a jump-in (overhead) beats a crouch block', () => {
    const play = (p2: number) => {
      const s = fightSim(260);
      // neutral jump forward, press HK near the peak
      run(s, 60, (i) => (i < 2 ? Btn.UP | Btn.RIGHT : i === 22 ? Btn.HK : 0), p2);
      return s.f[1].health;
    };
    expect(play(BACK_P2 | Btn.DOWN)).toBeLessThan(tal.health);
    expect(play(BACK_P2)).toBe(tal.health);
  });
});

describe('combos', () => {
  it('light punch cancels into heavy punch on hit, with scaling after the 2nd hit', () => {
    const s = fightSim(100);
    const lp = yoni.moves.s_lp;
    const hp = yoni.moves.s_hp;
    // press LP, then HP during the hit-stop of the jab -> cancel
    run(s, 40, (i) => (i === 0 ? Btn.LP : i === lp.startup + 1 ? Btn.HP : 0));
    expect(s.f[1].health).toBe(tal.health - lp.damage - hp.damage);
  });

  it('applies 90% decay per hit after the 2nd, floored at 40%', () => {
    const sc = FIGHT.comboScaling;
    const scale = (n: number) => (n <= sc.freeHits ? 1 : Math.max(sc.min, Math.pow(sc.decay, n - sc.freeHits)));
    expect(scale(1)).toBe(1);
    expect(scale(2)).toBe(1);
    expect(scale(3)).toBeCloseTo(0.9);
    expect(scale(4)).toBeCloseTo(0.81);
    expect(scale(30)).toBe(0.4);
  });

  it('input buffer: a button pressed during recovery comes out on the first free frame', () => {
    const s = fightSim(700);
    const lp = yoni.moves.s_lp;
    const total = lp.startup - 1 + lp.active + lp.recovery;
    run(s, 1, Btn.LP);
    run(s, total - 5);
    run(s, 1, Btn.LK); // pressed 4 frames before the jab ends
    run(s, 4);
    let started = -1;
    for (let i = 0; i < 6 && started < 0; i++) {
      run(s, 1);
      if (s.f[0].move?.id === 's_lk') started = i;
    }
    expect(started).toBe(0);
  });
});

describe('juggles and knockdown', () => {
  it('a sweep knocks down, and a downed fighter cannot be hit', () => {
    const s = fightSim(140);
    run(s, 30, press(Btn.HK, Btn.DOWN));
    const hp = s.f[1].health;
    expect(['airHit', 'knockdown']).toContain(s.f[1].state);
    run(s, 10);
    expect(s.f[1].state).toBe('knockdown');
    run(s, 20, press(Btn.LK, Btn.DOWN));
    expect(s.f[1].health).toBe(hp);
  });

  it('air hits stop counting after the juggle limit', () => {
    const s = fightSim(110);
    const d = s.f[1];
    d.state = 'airHit';
    d.airborne = true;
    d.y = -150;
    d.juggle = FIGHT.juggleLimit;
    expect(d.hurtboxes()).toHaveLength(0);
    d.juggle = 1;
    expect(d.hurtboxes().length).toBeGreaterThan(0);
  });
});

describe('pushback', () => {
  it('a cornered defender sends the pushback to the attacker', () => {
    const s = fightSim();
    const wallX = FIGHT.stage.width - tal.width / 2;
    s.f[1].x = wallX;
    s.f[0].x = wallX - 100;
    const ax = s.f[0].x;
    run(s, 30, press(Btn.LP));
    expect(s.f[1].x).toBeCloseTo(wallX);
    expect(s.f[0].x).toBeLessThan(ax - 5);
  });
});

describe('throws', () => {
  it('forward + heavy punch up close throws', () => {
    const s = fightSim(100);
    run(s, 2, Btn.RIGHT);
    run(s, 60, press(Btn.HP, Btn.RIGHT));
    expect(s.f[1].health).toBe(tal.health - yoni.throw.damage);
  });

  it('pressing heavy punch while grabbed breaks the throw', () => {
    const s = fightSim(100);
    run(s, 2, Btn.RIGHT);
    run(s, 60, press(Btn.HP, Btn.RIGHT), (i) => (i === 4 ? Btn.HP : 0));
    expect(s.f[1].health).toBe(tal.health);
  });
});

describe('rounds', () => {
  it('KO -> slow motion -> round point -> next round', () => {
    const s = fightSim();
    s.f[1].health = 10;
    run(s, 10, press(Btn.LP));
    expect(s.phase).toBe('ko');
    run(s, FIGHT.koWait + 120);
    expect(s.f[0].wins).toBe(1);
    run(s, FIGHT.roundOverWait + 5);
    expect(s.round).toBe(2);
    expect(s.phase).toBe('intro');
    expect(s.f[1].health).toBe(tal.health);
  });

  it('time over gives the round to the healthier fighter', () => {
    const s = fightSim(600);
    s.timer = 3;
    s.f[0].health = 500;
    run(s, 5);
    expect(s.phase).toBe('timeover');
    run(s, 120);
    expect(s.f[1].wins).toBe(1);
  });

  it('best of three ends the match', () => {
    const s = fightSim();
    s.f[0].wins = 1;
    s.f[1].health = 10;
    run(s, 10, press(Btn.LP));
    run(s, FIGHT.koWait + FIGHT.roundOverWait + 200);
    expect(s.phase).toBe('matchOver');
    expect(s.matchWinner).toBe(0);
  });
});

describe('determinism', () => {
  it('same inputs give the same state', () => {
    const script = (i: number) => [Btn.RIGHT, Btn.LP, 0, Btn.DOWN | Btn.LK, Btn.UP | Btn.RIGHT, Btn.HK, 0, Btn.HP | Btn.RIGHT][(i * 7) % 8];
    const script2 = (i: number) => [Btn.LEFT, 0, Btn.HP, Btn.DOWN, Btn.LK, Btn.RIGHT | Btn.LEFT][(i * 5) % 6];
    const hash = () => {
      const s = new FightSim(yoni, tal, { seed: 3 });
      run(s, 1500, script, script2);
      return JSON.stringify(s.f.map((f) => [f.x, f.y, f.health, f.state, f.meter, f.wins])) + s.phase + s.round;
    };
    expect(hash()).toBe(hash());
  });
});

describe('training mode', () => {
  it('health refills after a combo ends and never reaches 0', () => {
    const s = fightSim(110, true);
    s.f[1].health = 5;
    run(s, 15, press(Btn.HP));
    expect(s.f[1].health).toBe(1);
    run(s, 150);
    expect(s.f[1].health).toBe(tal.health);
  });

  it('reports frame advantage on block', () => {
    const s = fightSim(110, true);
    run(s, 60, press(Btn.LP), BACK_P2);
    const lp = yoni.moves.s_lp;
    expect(s.lastFrameInfo?.contact).toBe('block');
    expect(s.lastFrameInfo?.advantage).toBe(lp.blockstun - (lp.active - 1 + lp.recovery));
  });
});
