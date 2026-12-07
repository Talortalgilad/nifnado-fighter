import { Btn } from '../core/input';
import { Rng } from '../core/rng';
import { FIGHT } from './config';
import { entityBox, makeEntity, zoneSpan, type Entity } from './entities';
import { Fighter, moveTotal } from './fighter';
import type { Box, CharData, HitData, MoveData, SpawnData, Strength } from './types';

export type Phase = 'intro' | 'fight' | 'ko' | 'timeover' | 'roundOver' | 'matchOver';

export type FightEvent =
  | { type: 'hit'; x: number; y: number; strength: Strength; attacker: 0 | 1; damage: number; combo: number }
  | { type: 'block'; x: number; y: number; strength: Strength; attacker: 0 | 1 }
  | { type: 'whiff'; side: 0 | 1; strength: Strength }
  | { type: 'land'; side: 0 | 1; x: number; heavy: boolean }
  | { type: 'throw'; attacker: 0 | 1 }
  | { type: 'tech'; x: number; y: number }
  | { type: 'super'; side: 0 | 1; move: string; name: string }
  | { type: 'clash'; x: number; y: number }
  | { type: 'counter'; side: 0 | 1; x: number; y: number; name: string }
  | { type: 'announce'; key: 'round' | 'fight' | 'ko' | 'perfect' | 'timeover' | 'draw'; round?: number; final?: boolean }
  | { type: 'ko'; loser: 0 | 1 | -1; x: number }
  | { type: 'roundWin'; winner: 0 | 1 | -1; perfect: boolean }
  | { type: 'match'; winner: 0 | 1 | -1 };

export interface FrameInfo {
  move: string;
  startup: number;
  active: number;
  recovery: number;
  damage: number;
  contact: 'hit' | 'block' | 'whiff';
  advantage: number | null;
}

export interface SimOptions {
  training?: boolean;
  seed?: number;
  /** classic motion inputs for specials (236 + punch = forward special, 214 + punch = back special) */
  proInputs?: boolean;
}

export class FightSim {
  readonly f: [Fighter, Fighter];
  readonly rng: Rng;
  readonly training: boolean;
  frame = 0;
  phase: Phase = 'intro';
  phaseT = 0;
  round = 1;
  timer = FIGHT.roundSeconds * FIGHT.fps;
  hitstop = 0;
  slowmo = 0;
  /** super cinematic: everything is frozen while > 0 */
  superFreeze = 0;
  /** projectiles, zones, falling objects, planes */
  entities: Entity[] = [];
  private nextEntity = 1;
  readonly proInputs: boolean;
  events: FightEvent[] = [];
  matchWinner: 0 | 1 | -1 | null = null;
  /** training helpers */
  infiniteMeter = false;
  lastFrameInfo: FrameInfo | null = null;
  private adv: { attacker: 0 | 1; tA: number | null; tD: number | null; frame: number } | null = null;
  private calmFrames = [0, 0];

  constructor(p1: CharData, p2: CharData, opts: SimOptions = {}) {
    this.f = [new Fighter(p1, 0), new Fighter(p2, 1)];
    this.rng = new Rng(opts.seed ?? 1);
    this.training = !!opts.training;
    this.proInputs = !!opts.proInputs;
    this.startRound();
    if (this.training) {
      this.phase = 'fight';
    }
  }

  get controlsEnabled(): boolean {
    return this.phase === 'fight';
  }

  startRound(): void {
    const mid = FIGHT.stage.width / 2;
    const g = FIGHT.spawnGap / 2;
    this.f[0].resetForRound(mid - g, 1);
    this.f[1].resetForRound(mid + g, -1);
    this.timer = FIGHT.roundSeconds * FIGHT.fps;
    this.hitstop = this.slowmo = this.superFreeze = 0;
    this.entities = [];
    this.phase = 'intro';
    this.phaseT = 0;
  }

  resetTraining(): void {
    this.startRound();
    this.phase = 'fight';
    this.lastFrameInfo = null;
    this.adv = null;
  }

  /** Advance one fixed 1/60s step with each player's raw input bits. */
  step(in0: number, in1: number): void {
    this.events = [];
    this.frame++;
    const frozen = this.hitstop > 0 || this.superFreeze > 0;
    const en = this.controlsEnabled;
    this.f[0].input.push(en ? in0 : 0, frozen);
    this.f[1].input.push(en ? in1 : 0, frozen);

    if (this.superFreeze > 0) {
      this.superFreeze--;
      return;
    }
    if (this.hitstop > 0) {
      this.hitstop--;
      return;
    }
    if (this.slowmo > 0) {
      this.slowmo--;
      if (this.slowmo % 2 === 1) return; // half speed during KO slow-motion
    }

    const [a, b] = this.f;
    a.prevX = a.x;
    b.prevX = b.x;
    this.updateFighter(a, b);
    this.updateFighter(b, a);
    this.physics(a);
    this.physics(b);
    this.applyPush(a, b);
    this.applyPush(b, a);
    this.separate();
    this.updateFacing(a, b);
    this.updateFacing(b, a);
    this.updateEntities();
    this.resolveHits();
    this.resolveEntityHits();
    this.trackAdvantage();
    this.updatePhase();
    if (this.infiniteMeter) for (const f of this.f) f.meter = FIGHT.meterMax;
  }

  // ------------------------------------------------------------------ fighter logic

  private updateFighter(me: Fighter, opp: Fighter): void {
    me.sf++;
    if (me.invuln > 0) me.invuln--;
    if (me.throwProtect > 0) me.throwProtect--;
    if (me.flash > 0) me.flash--;
    const en = this.controlsEnabled;

    switch (me.state) {
      case 'attack': {
        const m = me.move!;
        me.mf++;
        if (!me.airborne) {
          me.vx = 0;
          if (m.velocity) for (const v of m.velocity) if (me.mf >= v.f[0] && me.mf <= v.f[1]) me.vx = v.x * me.facing;
        }
        if (m.hop && me.mf === m.hop.f && !me.airborne) {
          me.airborne = true;
          me.vy = m.hop.vy;
          me.vx = m.hop.vx * me.facing;
        }
        if (m.spawn) for (const sp of m.spawn) if (me.mf === sp.f) this.spawn(me, opp, sp);
        if (m.throw && me.mf === m.startup) this.tryThrow(me, opp);
        if (me.state !== 'attack') return;
        if (me.mf === m.startup + m.active && me.contact === null) {
          me.contact = 'whiff';
          if (!m.throw) this.events.push({ type: 'whiff', side: me.side, strength: m.strength });
        }
        if (en && this.tryCancel(me)) return;
        if (me.mf > moveTotal(m)) {
          if (me.airborne) {
            me.setState('jump');
            me.airAttacked = true;
          } else this.toNeutral(me);
        }
        break;
      }
      case 'block':
      case 'hitstun':
        // stun N = N full frames of stun after the contact frame
        if (me.stun > 0) {
          me.stun--;
          return;
        } else {
          me.throwProtect = FIGHT.throwProtect;
          if (me.state === 'hitstun') me.combo = 0;
          this.toNeutral(me);
        }
        break;
      case 'jumpSquat':
        if (me.sf >= FIGHT.jumpSquat) {
          me.setState('jump');
          me.airborne = true;
          me.airAttacked = false;
          me.crouching = false;
          me.vy = me.data.jump.vy;
          me.vx = me.jumpDir === 0 ? 0 : (me.jumpDir > 0 ? me.data.jump.vxF : me.data.jump.vxB) * me.facing * this.slowFactor(me);
        }
        break;
      case 'land':
        if (me.sf >= FIGHT.landing) this.toNeutral(me);
        break;
      case 'knockdown':
        me.vx = 0;
        if (me.sf >= FIGHT.knockdownFrames) {
          me.setState('getup');
          me.invuln = FIGHT.getupFrames;
        }
        break;
      case 'getup':
        if (me.sf >= FIGHT.getupFrames) {
          me.combo = 0;
          me.throwProtect = FIGHT.throwProtect;
          this.toNeutral(me);
        }
        break;
      case 'throwing':
        if (me.sf >= FIGHT.throwHold) this.toNeutral(me);
        break;
      case 'thrown':
        this.updateThrown(me, opp);
        return;
      default:
        break;
    }

    if (en && me.state === 'jump' && !me.airAttacked) {
      const btn = me.input.bufferedAttack(FIGHT.inputBuffer);
      if (btn) {
        me.input.consume(btn);
        me.startMove(me.data.moves['j_' + btnKey(btn)]);
        me.crouching = false;
        me.mf = 1;
        this.noteMoveStart(me.side);
      }
    }
    if (me.actionable) {
      me.freeFrame = this.frame;
      this.neutral(me, opp, en);
    }
  }

  private toNeutral(me: Fighter): void {
    me.setState(me.holdingDown ? 'crouch' : 'idle');
    me.crouching = me.state === 'crouch';
    me.vx = 0;
  }

  private neutral(me: Fighter, opp: Fighter, en: boolean): void {
    const dir = en ? me.dir() : 5;
    const down = dir <= 3;
    me.vx = 0;

    if (en) {
      const sp = this.specialInput(me, true, true);
      if (sp) {
        this.startSpecial(me, sp);
        return;
      }
      const btn = me.input.bufferedAttack(FIGHT.inputBuffer);
      if (btn) {
        me.input.consume(btn);
        if (btn === Btn.HP && dir === 6 && this.inThrowRange(me, opp)) {
          me.startMove(me.data.moves.throw);
          this.step1(me);
          return;
        }
        me.startMove(me.data.moves[(down ? 'c_' : 's_') + btnKey(btn)]);
        this.step1(me);
        return;
      }
    }

    if (dir >= 7) {
      me.setState('jumpSquat');
      me.jumpDir = dir === 9 ? 1 : dir === 7 ? -1 : 0;
      return;
    }
    const threatened = opp.threatening && Math.abs(opp.x - me.x) < FIGHT.proximityBlockRange;
    if (down) {
      me.crouching = true;
      me.setState(dir === 1 && threatened ? 'block' : 'crouch');
      return;
    }
    me.crouching = false;
    if (dir === 6) {
      me.setState('walkF');
      me.vx = me.data.walkF * me.facing * this.slowFactor(me);
    } else if (dir === 4) {
      if (threatened) me.setState('block');
      else {
        me.setState('walkB');
        me.vx = -me.data.walkB * me.facing * this.slowFactor(me);
      }
    } else me.setState('idle');
  }

  /** A move started this frame counts this frame as its first. */
  private step1(me: Fighter): void {
    me.mf = 1;
    const m = me.move!;
    me.vx = 0;
    this.noteMoveStart(me.side);
    if (m.velocity) for (const v of m.velocity) if (me.mf >= v.f[0] && me.mf <= v.f[1]) me.vx = v.x * me.facing;
  }

  private tryCancel(me: Fighter): boolean {
    const m = me.move!;
    if (me.airborne || (me.contact !== 'hit' && me.contact !== 'block')) return false;
    if (me.mf > m.startup + m.active - 1 + FIGHT.cancelLate) return false;
    const sp = this.specialInput(me, m.cancel.includes('special'), m.cancel.includes('super'));
    if (sp) {
      this.startSpecial(me, sp);
      return true;
    }
    const btn = me.input.bufferedAttack(FIGHT.inputBuffer);
    if (!btn) return false;
    const id = (me.holdingDown ? 'c_' : 's_') + btnKey(btn);
    if (!m.cancel.includes(id)) return false;
    me.input.consume(btn);
    me.startMove(me.data.moves[id]);
    this.step1(me);
    return true;
  }

  // ------------------------------------------------------------------ specials / super

  /**
   * Special or super requested this frame? Easy mode: special button + direction. Super button +
   * enough meter. With proInputs also motions + punch. Returns the move (input consumed) or null.
   */
  private specialInput(me: Fighter, allowSpecial: boolean, allowSuper: boolean): MoveData | null {
    const d = me.data;
    const buf = FIGHT.inputBuffer;
    if (allowSuper && d.super && me.input.pressedWithin(Btn.SU, buf)) {
      const m = d.moves[d.super];
      if (m && me.meter >= (m.cost ?? FIGHT.meterPerLevel) && this.canSpawn(me, m)) {
        me.input.consume(Btn.SU);
        return m;
      }
    }
    if (!allowSpecial || !d.specials) return null;
    let key = '';
    let btn = 0;
    if (me.input.pressedWithin(Btn.SP, buf)) {
      const dir = me.dir();
      key = dir <= 3 ? '2' : dir === 6 || dir === 9 ? '6' : dir === 4 || dir === 7 ? '4' : '5';
      btn = Btn.SP;
    } else if (this.proInputs) {
      const punch = me.input.bufferedAttack(buf, [Btn.HP, Btn.LP]);
      if (punch) {
        const w = FIGHT.motionWindow;
        if (me.input.motion([2, 3, 6], w, me.facing)) key = '6';
        else if (me.input.motion([2, 1, 4], w, me.facing)) key = '4';
        else if (me.input.motion([2, 5, 2], w, me.facing)) key = '2';
        btn = punch;
      }
    }
    if (!key) return null;
    const m = d.moves[d.specials[key] ?? d.specials['5'] ?? ''];
    if (!m || !this.canSpawn(me, m)) return null;
    me.input.consume(btn);
    return m;
  }

  private startSpecial(me: Fighter, m: MoveData): void {
    if (m.super) {
      me.meter -= m.cost ?? FIGHT.meterPerLevel;
      this.superFreeze = FIGHT.superFreeze;
      this.events.push({ type: 'super', side: me.side, move: m.id, name: m.nameHe ?? m.id });
    }
    me.invuln = m.invuln ?? 0;
    me.startMove(m);
    me.crouching = false;
    this.step1(me);
  }

  /** A move whose objects are at their limit (one question mark on screen) can't be started. */
  private canSpawn(me: Fighter, m: MoveData): boolean {
    for (const s of m.spawn ?? []) {
      if (!s.limit) continue;
      const n = this.entities.filter((e) => !e.done && e.owner === me.side && e.sprite === s.sprite).length;
      if (n >= s.limit) return false;
    }
    return true;
  }

  private spawn(me: Fighter, opp: Fighter, s: SpawnData): void {
    const x = s.target ? opp.x + opp.vx * (s.lead ?? 0) + s.x * me.facing : me.x + s.x * me.facing;
    this.addEntity(s, me.side, me.facing, x, s.target ? s.y : me.y + s.y);
  }

  private addEntity(s: SpawnData, owner: 0 | 1, facing: 1 | -1, x: number, y: number): void {
    const cx = s.kind === 'faller' && s.target ? Math.max(s.w / 2, Math.min(FIGHT.stage.width - s.w / 2, x)) : x;
    this.entities.push(makeEntity(this.nextEntity++, s, owner, facing, cx, y));
  }

  /** Movement factor for a fighter standing on an opponent's zone (the scroll). */
  private slowFactor(me: Fighter): number {
    let k = 1;
    if (me.airborne) return k;
    for (const e of this.entities) {
      if (e.kind !== 'zone' || e.done || e.owner === me.side) continue;
      const [a, b] = zoneSpan(e);
      if (me.x >= a && me.x <= b) k = Math.min(k, e.slow);
    }
    return k;
  }

  private updateEntities(): void {
    const W = FIGHT.stage.width;
    for (const e of this.entities) {
      if (e.done) continue;
      e.t++;
      switch (e.kind) {
        case 'projectile':
          e.x += e.vx;
          e.y += e.vy;
          if (e.x < -200 || e.x > W + 200) e.done = true;
          break;
        case 'zone':
          e.len = Math.min(e.w, (e.w * e.t) / e.grow);
          break;
        case 'faller':
          if (e.landedAt < 0) {
            e.vy += e.gravity;
            e.x += e.vx;
            e.y += e.vy;
            if (e.y + e.h / 2 >= 0) {
              e.y = -e.h / 2;
              e.vy = e.vx = 0;
              e.landedAt = e.t;
              this.events.push({ type: 'land', side: e.owner, x: e.x, heavy: true });
            }
          } else if (e.t - e.landedAt >= e.linger) e.done = true;
          break;
        case 'plane':
        case 'menorah': {
          e.x += e.vx;
          const dr = e.drops;
          if (dr) {
            const opp = this.f[1 - e.owner];
            while (e.dropped < dr.count && e.t >= dr.first + e.dropped * dr.every) {
              if (dr.spawn.kind === 'pillar') {
                // a flame rises from the floor under the opponent
                const x = opp.x + (this.rng.next() - 0.5) * dr.spread;
                this.addEntity(dr.spawn, e.owner, e.facing, x, -dr.spawn.h / 2);
                e.dropped++;
                continue;
              }
              // thrown from the plane, aimed where the opponent will be when it lands: solve the fall time, set vx
              const s = dr.spawn;
              const g = s.gravity ?? 0;
              const v0 = s.vy ?? 0;
              const dist = -(e.y + s.h / 2);
              const T = g > 0 ? (-v0 + Math.sqrt(v0 * v0 + 2 * g * dist)) / g : dist / Math.max(1, v0);
              const ahead = Math.max(0, Math.min(W, opp.x + opp.vx * T * 0.8));
              const target = ahead + (this.rng.next() - 0.5) * dr.spread;
              this.addEntity(s, e.owner, e.facing, e.x, e.y);
              const part = this.entities[this.entities.length - 1];
              part.vx = (target - part.x) / Math.max(1, T);
              e.dropped++;
            }
          }
          break;
        }
      }
      if (e.t >= e.life) e.done = true;
    }
    // projectiles of both sides cancel each other out
    const live = this.entities.filter((e) => e.kind === 'projectile' && !e.done && !e.spent);
    for (const p of live)
      for (const q of live) {
        if (p.owner >= q.owner || p.done || q.done) continue;
        const bp = entityBox(p);
        const bq = entityBox(q);
        if (bp && bq && overlap(bp, bq)) {
          p.done = q.done = true;
          this.events.push({ type: 'clash', x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
        }
      }
    if (this.entities.length > 32) this.entities = this.entities.filter((e) => !e.done);
  }

  private resolveEntityHits(): void {
    for (const e of this.entities) {
      const box = entityBox(e);
      if (!box || !e.hit) continue;
      const d = this.f[1 - e.owner];
      const hh = d.hurtboxes(!!e.hit.ignoreJuggle).find((u) => overlap(box, u));
      if (!hh) continue;
      if (e.kind === 'projectile' && this.counterActive(d)) {
        // "זה לא סותר!": the projectile goes back to whoever threw it
        e.owner = d.side;
        e.facing = (e.facing * -1) as 1 | -1;
        e.vx = -e.vx;
        e.t = 0;
        this.startCounter(d, e.x, e.y);
        continue;
      }
      e.spent = true;
      if (e.kind === 'projectile') e.done = true;
      const away = e.kind === 'projectile' ? e.facing : d.x >= e.x ? 1 : -1;
      this.applyHit(this.f[e.owner], d, hitMove(e.sprite, e.hit), intersect(box, hh), away);
    }
    this.entities = this.entities.filter((e) => !e.done);
  }

  // ------------------------------------------------------------------ physics

  private physics(me: Fighter): void {
    if (me.state === 'thrown') return;
    if (me.airborne) {
      const g = me.data.jump.gravity;
      me.vy += g;
      me.x += me.vx;
      me.y += me.vy;
      if (me.y >= 0) this.land(me);
    } else {
      me.x += me.vx;
    }
    me.x = this.clampStage(me.x, me);
  }

  private land(me: Fighter): void {
    me.y = 0;
    me.vy = 0;
    me.vx = 0;
    me.airborne = false;
    me.airAttacked = false;
    if (me.state === 'airHit') {
      me.juggle = 0;
      if (me.health <= 0) me.setState('ko');
      else me.setState('knockdown');
      me.crouching = false;
      this.events.push({ type: 'land', side: me.side, x: me.x, heavy: true });
      return;
    }
    if (me.state === 'attack' && me.move?.hop) {
      // a rising move lands and finishes its recovery on the ground (it stays punishable)
      this.events.push({ type: 'land', side: me.side, x: me.x, heavy: false });
      return;
    }
    if (me.state === 'attack' || me.state === 'jump') {
      me.setState('land');
      me.crouching = false;
      this.events.push({ type: 'land', side: me.side, x: me.x, heavy: false });
    }
  }

  private clampStage(x: number, me: Fighter): number {
    const half = me.data.width / 2;
    return Math.max(half, Math.min(FIGHT.stage.width - half, x));
  }

  /** Push from hits/blocks; what the wall (or screen edge) refuses goes to the opponent. */
  private applyPush(me: Fighter, opp: Fighter): void {
    if (Math.abs(me.push) < 0.5) {
      me.push = 0;
      return;
    }
    const d = me.push * FIGHT.pushFrames;
    me.push -= d;
    const want = me.x + d;
    let got = this.clampStage(want, me);
    got = Math.max(opp.x - FIGHT.maxSeparation, Math.min(opp.x + FIGHT.maxSeparation, got));
    const leftover = want - got;
    me.x = got;
    if (Math.abs(leftover) > 0.01) {
      opp.x = this.clampStage(opp.x - leftover, opp);
      me.push = 0; // pinned: stop pushing, the attacker takes the rest
    }
  }

  private separate(): void {
    const [a, b] = this.f;
    if (a.state === 'thrown' || b.state === 'thrown') return;
    const pa = a.pushbox();
    const pb = b.pushbox();
    if (overlap(pa, pb)) {
      const aLeft = a.x < b.x || (a.x === b.x && (a.prevX < b.prevX || (a.prevX === b.prevX && a.side === 0)));
      const ov = aLeft ? pa.x + pa.w - pb.x : pb.x + pb.w - pa.x;
      const s = aLeft ? 1 : -1;
      const ax = this.clampStage(a.x - (s * ov) / 2, a);
      const bx = this.clampStage(b.x + (s * ov) / 2, b);
      // whatever one side couldn't move (wall), the other side moves
      const aMoved = Math.abs(ax - a.x);
      const bMoved = Math.abs(bx - b.x);
      a.x = ax;
      b.x = bx;
      const rest = ov - aMoved - bMoved;
      if (rest > 0.01) {
        if (aMoved < bMoved || aMoved < ov / 2 - 0.01) b.x = this.clampStage(b.x + s * rest, b);
        else a.x = this.clampStage(a.x - s * rest, a);
      }
    }
    // keep both fighters on one screen
    const dist = Math.abs(a.x - b.x);
    if (dist > FIGHT.maxSeparation) {
      const excess = dist - FIGHT.maxSeparation;
      const left = a.x < b.x ? a : b;
      const right = left === a ? b : a;
      const outL = Math.max(0, left.prevX - left.x);
      const outR = Math.max(0, right.x - right.prevX);
      const tot = outL + outR;
      const shareL = tot > 0 ? outL / tot : 0.5;
      left.x += excess * shareL;
      right.x -= excess * (1 - shareL);
    }
  }

  private updateFacing(me: Fighter, opp: Fighter): void {
    if (me.airborne) return;
    switch (me.state) {
      case 'idle':
      case 'walkF':
      case 'walkB':
      case 'crouch':
      case 'land':
      case 'jumpSquat':
      case 'getup':
        break;
      case 'block':
        if (me.stun > 0) return;
        break;
      default:
        return;
    }
    if (opp.x !== me.x) {
      const f = opp.x > me.x ? 1 : -1;
      if (f !== me.facing) {
        me.facing = f;
        if (me.state === 'walkF' || me.state === 'walkB') me.setState('idle');
      }
    }
  }

  // ------------------------------------------------------------------ throws

  private inThrowRange(me: Fighter, opp: Fighter): boolean {
    return !opp.airborne && Math.abs(opp.x - me.x) <= me.data.throw.range;
  }

  private throwable(opp: Fighter): boolean {
    if (opp.airborne || opp.invuln > 0 || opp.throwProtect > 0 || opp.health <= 0) return false;
    return !['hitstun', 'block', 'airHit', 'knockdown', 'getup', 'thrown', 'throwing', 'jumpSquat', 'ko'].includes(opp.state);
  }

  private tryThrow(me: Fighter, opp: Fighter): void {
    if (!this.inThrowRange(me, opp) || !this.throwable(opp)) return;
    // both throwing on the same frame: automatic tech
    if (opp.state === 'attack' && opp.move?.throw && opp.mf <= opp.move.startup) {
      this.tech(me, opp);
      return;
    }
    me.setState('throwing');
    me.contact = 'hit';
    me.throwPartnerSide = opp.side;
    opp.setState('thrown');
    opp.crouching = false;
    opp.vx = opp.vy = 0;
    opp.throwPartnerSide = me.side;
    opp.facing = me.facing === 1 ? -1 : 1;
    opp.combo = 0;
    this.events.push({ type: 'throw', attacker: me.side });
  }

  private updateThrown(me: Fighter, opp: Fighter): void {
    // hold position in front of thrower
    me.x = this.clampStage(opp.x + opp.facing * (opp.data.width / 2 + me.data.width / 2 + 6), me);
    if (me.sf <= FIGHT.throwTechWindow && me.input.pressedWithin(Btn.HP, FIGHT.throwTechWindow)) {
      me.input.consume(Btn.HP);
      this.tech(opp, me);
      return;
    }
    if (me.sf > FIGHT.throwTechWindow) {
      const dmg = opp.data.throw.damage;
      me.health = Math.max(0, me.health - dmg);
      me.combo = 1;
      me.comboDamage = dmg;
      me.setState('airHit');
      me.airborne = true;
      me.juggle = FIGHT.juggleLimit; // no follow-ups after a throw
      me.vy = -FIGHT.airHitLaunch;
      me.vx = opp.facing * FIGHT.airHitVx * 1.6;
      me.flash = 2;
      opp.meter = Math.min(FIGHT.meterMax, opp.meter + (opp.data.moves.throw?.meterGain ?? 20));
      this.hitstop = Math.max(this.hitstop, FIGHT.hitstopByStrength.heavy);
      this.events.push({ type: 'hit', x: me.x, y: me.y - 150, strength: 'heavy', attacker: opp.side, damage: dmg, combo: 1 });
      this.startAdvantage(opp.side, 'throw', opp.data.moves.throw, dmg, 'hit');
    }
  }

  private tech(a: Fighter, b: Fighter): void {
    for (const f of [a, b]) {
      f.setState('block');
      f.stun = FIGHT.throwTechStun;
      f.crouching = false;
      f.throwPartnerSide = -1;
    }
    const s = a.x < b.x ? -1 : 1;
    a.push = s * FIGHT.throwTechPush;
    b.push = -s * FIGHT.throwTechPush;
    this.events.push({ type: 'tech', x: (a.x + b.x) / 2, y: -150 });
  }

  // ------------------------------------------------------------------ hits

  private resolveHits(): void {
    const pending: { a: Fighter; d: Fighter; m: MoveData; box: Box }[] = [];
    for (const a of this.f) {
      const d = this.f[1 - a.side];
      const hit = a.hitboxes();
      if (!hit.length) continue;
      const hurt = d.hurtboxes();
      for (const h of hit) {
        const hh = hurt.find((u) => overlap(h, u));
        if (hh) {
          pending.push({ a, d, m: a.move!, box: intersect(h, hh) });
          break;
        }
      }
    }
    for (const p of pending) this.applyHit(p.a, p.d, p.m, p.box);
  }

  /** Is this fighter in the catching window of a counter stance? */
  private counterActive(d: Fighter): boolean {
    const c = d.state === 'attack' ? d.move?.counter : undefined;
    return !!c && d.mf >= c.f[0] && d.mf <= c.f[1];
  }

  /** Switch a countering fighter to the answering move; returns it. */
  private startCounter(d: Fighter, x: number, y: number): MoveData | null {
    const c = d.move!.counter!;
    const name = d.move!.nameHe ?? d.move!.id;
    const t = d.data.moves[c.then] ?? null;
    if (t) {
      d.startMove(t);
      d.mf = 1;
    }
    this.hitstop = Math.max(this.hitstop, t?.hitstop ?? 12);
    this.events.push({ type: 'counter', side: d.side, x, y, name });
    return t;
  }

  private canBlock(d: Fighter, a: Fighter, m: MoveData): boolean {
    if (d.airborne) return false;
    const ok = ['idle', 'walkF', 'walkB', 'crouch', 'block', 'land'].includes(d.state);
    if (!ok || !d.holdingBack(a.x)) return false;
    const down = d.holdingDown;
    if (m.level === 'low' && !down) return false;
    if (m.level === 'overhead' && down) return false;
    return true;
  }

  /** `fromObject`: push direction of a projectile / falling object hit (the attacker's own move is untouched). */
  private applyHit(a: Fighter, d: Fighter, m: MoveData, box: Box, fromObject?: 1 | -1): void {
    const body = fromObject === undefined;
    const away = fromObject ?? (d.x >= a.x ? 1 : -1);
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    const baseStop = m.hitstop ?? FIGHT.hitstopByStrength[m.strength];

    if (body && !m.throw && this.counterActive(d)) {
      // counter stance: no damage, the hit is answered at once
      a.contact = 'block';
      const t = this.startCounter(d, cx, cy);
      if (t) {
        const hb = a.hurtboxes()[0] ?? { x: a.x - 20, y: a.y - 150, w: 40, h: 60 };
        this.applyHit(d, a, t, hb);
      }
      return;
    }

    if (this.canBlock(d, a, m)) {
      if (body) a.contact = 'block';
      d.setState('block');
      d.stun = m.blockstun;
      d.crouching = m.level === 'low' ? true : m.level === 'overhead' ? false : d.holdingDown;
      d.health = Math.max(this.training ? 1 : 0, d.health - m.chip);
      d.push = away * m.pushback;
      a.meter = Math.min(FIGHT.meterMax, a.meter + m.meterGain * FIGHT.meter.blockAttacker);
      d.meter = Math.min(FIGHT.meterMax, d.meter + FIGHT.meter.blockDefender);
      this.hitstop = Math.max(this.hitstop, Math.round(baseStop * FIGHT.blockHitstopFactor));
      this.events.push({ type: 'block', x: cx, y: cy, strength: m.strength, attacker: a.side });
      if (body) this.startAdvantage(a.side, m.id, m, 0, 'block');
      return;
    }

    if (body) a.contact = 'hit';
    const continuing = d.inHitState;
    if (!continuing) {
      d.combo = 0;
      d.comboDamage = 0;
    }
    d.combo++;
    const sc = FIGHT.comboScaling;
    const scale = d.combo <= sc.freeHits ? 1 : Math.max(sc.min, Math.pow(sc.decay, d.combo - sc.freeHits));
    const dmg = Math.max(1, Math.round(m.damage * scale));
    d.health = Math.max(0, d.health - dmg);
    if (this.training && d.health <= 0) d.health = 1;
    d.comboDamage += dmg;
    d.flash = 2;
    d.crouching = d.state === 'crouch' || d.crouching;

    const wasAir = d.airborne;
    if (wasAir || m.knockdown || d.health <= 0) {
      d.juggle = d.state === 'airHit' ? d.juggle + 1 : 1;
      d.setState('airHit');
      d.airborne = true;
      d.crouching = false;
      d.vy = -(m.knockdown && !wasAir ? m.launch ?? FIGHT.sweepLaunch : FIGHT.airHitLaunch);
      d.vx = away * FIGHT.airHitVx;
    } else {
      const crouch = d.crouching;
      d.setState('hitstun');
      d.crouching = crouch;
      d.stun = m.hitstun;
      d.push = away * m.pushback;
    }

    a.meter = Math.min(FIGHT.meterMax, a.meter + m.meterGain);
    d.meter = Math.min(FIGHT.meterMax, d.meter + dmg * FIGHT.meter.damageTaken);
    this.hitstop = Math.max(this.hitstop, baseStop);
    this.events.push({ type: 'hit', x: cx, y: cy, strength: m.strength, attacker: a.side, damage: dmg, combo: d.combo });
    if (body) this.startAdvantage(a.side, m.id, m, dmg, 'hit');
  }

  // ------------------------------------------------------------------ training frame data

  private startAdvantage(attacker: 0 | 1, id: string, m: MoveData, dmg: number, contact: 'hit' | 'block'): void {
    if (!this.training) return;
    this.lastFrameInfo = { move: id, startup: m.startup, active: m.active, recovery: m.recovery, damage: dmg, contact, advantage: null };
    this.adv = { attacker, tA: null, tD: null, frame: this.frame };
  }

  /** Records a whiffed move's frame data (training display). */
  noteMoveStart(side: 0 | 1): void {
    const f = this.f[side];
    if (!this.training || !f.move || this.adv) return;
    const m = f.move;
    this.lastFrameInfo = { move: m.id, startup: m.startup, active: m.active, recovery: m.recovery, damage: 0, contact: 'whiff', advantage: null };
  }

  private trackAdvantage(): void {
    const ad = this.adv;
    if (!ad) return;
    const A = this.f[ad.attacker];
    const D = this.f[1 - ad.attacker];
    const free = (f: Fighter) => this.frame > ad.frame && f.freeFrame === this.frame;
    if (ad.tA === null && free(A)) ad.tA = this.frame;
    if (ad.tD === null && free(D)) ad.tD = this.frame;
    // knockdowns: count until getup ends
    if (ad.tA !== null && ad.tD !== null) {
      if (this.lastFrameInfo) this.lastFrameInfo.advantage = ad.tD - ad.tA;
      this.adv = null;
    } else if (this.frame - ad.frame > 240) this.adv = null;
  }

  // ------------------------------------------------------------------ rounds

  private updatePhase(): void {
    this.phaseT++;
    const [a, b] = this.f;
    if (this.training) {
      for (const f of this.f) {
        const o = this.f[1 - f.side];
        const calm = !f.inHitState && !f.airborne && f.state !== 'knockdown' && f.state !== 'getup' && o.state !== 'attack';
        this.calmFrames[f.side] = calm ? this.calmFrames[f.side] + 1 : 0;
        if (this.calmFrames[f.side] > FIGHT.trainingRefillDelay) {
          f.health = f.maxHealth;
          f.combo = 0;
        }
      }
      return;
    }
    switch (this.phase) {
      case 'intro':
        if (this.phaseT === 1) {
          const final = a.wins === FIGHT.roundsToWin - 1 && b.wins === FIGHT.roundsToWin - 1;
          this.events.push({ type: 'announce', key: 'round', round: this.round, final });
        }
        if (this.phaseT === FIGHT.fightAnnounceAt) this.events.push({ type: 'announce', key: 'fight' });
        if (this.phaseT >= FIGHT.introFrames) this.setPhase('fight');
        break;
      case 'fight': {
        if (a.health <= 0 || b.health <= 0) {
          const loser: 0 | 1 | -1 = a.health <= 0 && b.health <= 0 ? -1 : a.health <= 0 ? 0 : 1;
          this.slowmo = FIGHT.koSlowmo;
          this.setPhase('ko');
          this.events.push({ type: 'ko', loser, x: loser === -1 ? (a.x + b.x) / 2 : this.f[loser].x });
          this.events.push({ type: 'announce', key: 'ko' });
          break;
        }
        this.timer--;
        if (this.timer <= 0) {
          this.timer = 0;
          this.setPhase('timeover');
          this.events.push({ type: 'announce', key: 'timeover' });
        }
        break;
      }
      case 'ko':
      case 'timeover': {
        const settled = this.f.every((f) => !f.airborne && f.state !== 'attack' && f.state !== 'thrown');
        const wait = this.phase === 'ko' ? FIGHT.koWait : 100;
        if (this.phaseT >= wait && settled) this.finishRound();
        break;
      }
      case 'roundOver':
        if (this.phaseT >= FIGHT.roundOverWait) {
          if (a.wins >= FIGHT.roundsToWin || b.wins >= FIGHT.roundsToWin) {
            const w: 0 | 1 | -1 = a.wins === b.wins ? -1 : a.wins > b.wins ? 0 : 1;
            this.matchWinner = w;
            this.setPhase('matchOver');
            this.events.push({ type: 'match', winner: w });
          } else {
            this.round++;
            this.startRound();
          }
        }
        break;
      case 'matchOver':
        break;
    }
  }

  private finishRound(): void {
    const [a, b] = this.f;
    const ra = a.health / a.maxHealth;
    const rb = b.health / b.maxHealth;
    let w: 0 | 1 | -1 = ra === rb ? -1 : ra > rb ? 0 : 1;
    if (w === -1) {
      a.wins++;
      b.wins++;
      this.events.push({ type: 'announce', key: 'draw' });
    } else {
      const winner = this.f[w];
      winner.wins++;
      if (winner.actionable || winner.state === 'idle') winner.setState('victory');
      const perfect = winner.health === winner.maxHealth;
      if (perfect) this.events.push({ type: 'announce', key: 'perfect' });
      this.events.push({ type: 'roundWin', winner: w, perfect });
    }
    if (w === -1) this.events.push({ type: 'roundWin', winner: -1, perfect: false });
    this.setPhase('roundOver');
  }

  private setPhase(p: Phase): void {
    this.phase = p;
    this.phaseT = 0;
  }
}

/** A projectile's hit as a MoveData, so blocking, damage and stun share one code path. */
function hitMove(id: string, h: HitData): MoveData {
  return { id, anim: '', startup: 0, active: 0, recovery: 0, hitboxes: [], cancel: [], ...h };
}

function btnKey(b: number): string {
  switch (b) {
    case Btn.LP:
      return 'lp';
    case Btn.HP:
      return 'hp';
    case Btn.LK:
      return 'lk';
    default:
      return 'hk';
  }
}

export function overlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function intersect(a: Box, b: Box): Box {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return { x, y, w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y) };
}
