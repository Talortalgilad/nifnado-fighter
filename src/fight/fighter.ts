import { Btn, InputBuffer, numpad } from '../core/input';
import { FIGHT } from './config';
import type { Box, CharData, FrameBox, MoveData } from './types';

export type FState =
  | 'idle'
  | 'walkF'
  | 'walkB'
  | 'crouch'
  | 'jumpSquat'
  | 'jump'
  | 'land'
  | 'attack'
  | 'block'
  | 'hitstun'
  | 'airHit'
  | 'knockdown'
  | 'getup'
  | 'throwing'
  | 'thrown'
  | 'ko'
  | 'victory';

export type Contact = null | 'hit' | 'block' | 'whiff';

export function moveTotal(m: MoveData): number {
  return m.startup - 1 + m.active + m.recovery;
}

export function boxActive(b: FrameBox, m: MoveData, mf: number): boolean {
  const [a, z] = b.f ?? [m.startup, m.startup + m.active - 1];
  return mf >= a && mf <= z;
}

export class Fighter {
  x = 0;
  y = 0; // feet height, 0 = floor, negative = up
  vx = 0;
  vy = 0;
  prevX = 0;
  facing: 1 | -1 = 1;
  state: FState = 'idle';
  sf = 0; // frames in current state
  move: MoveData | null = null;
  mf = 0; // current move frame (1-based)
  contact: Contact = null;
  crouching = false;
  airborne = false;
  airAttacked = false;
  jumpDir: -1 | 0 | 1 = 0;
  health: number;
  meter = 0;
  stun = 0;
  juggle = 0;
  combo = 0;
  comboDamage = 0;
  push = 0; // remaining world-space push distance
  invuln = 0;
  throwProtect = 0;
  flash = 0;
  wins = 0;
  /** last simulation frame on which this fighter was free to act */
  freeFrame = -1;
  /** set by the simulation when this fighter's movement is driven by a throw */
  throwPartnerSide = -1;
  readonly input = new InputBuffer();

  constructor(
    public readonly data: CharData,
    public readonly side: 0 | 1,
  ) {
    this.health = data.health;
  }

  get maxHealth(): number {
    return this.data.health;
  }

  resetForRound(x: number, facing: 1 | -1): void {
    this.x = this.prevX = x;
    this.y = this.vx = this.vy = 0;
    this.facing = facing;
    this.setState('idle');
    this.move = null;
    this.contact = null;
    this.crouching = this.airborne = this.airAttacked = false;
    this.health = this.data.health;
    this.stun = this.juggle = this.combo = this.comboDamage = 0;
    this.push = this.invuln = this.throwProtect = this.flash = 0;
    this.throwPartnerSide = -1;
    this.input.clear();
  }

  setState(s: FState): void {
    if (this.state !== s) this.sf = 0;
    this.state = s;
    if (s !== 'attack') {
      this.move = null;
      this.mf = 0;
    }
  }

  /** Can accept new commands from neutral (not mid-move, not stunned). */
  get actionable(): boolean {
    switch (this.state) {
      case 'idle':
      case 'walkF':
      case 'walkB':
      case 'crouch':
        return true;
      case 'block':
        return this.stun <= 0;
      case 'jump':
        return false;
      default:
        return false;
    }
  }

  get inHitState(): boolean {
    return this.state === 'hitstun' || this.state === 'airHit' || this.state === 'thrown';
  }

  /** Holding the direction away from `opp`. */
  holdingBack(oppX: number): boolean {
    const held = this.input.held;
    const towards = oppX >= this.x ? 1 : -1;
    return towards > 0 ? (held & Btn.LEFT) !== 0 && (held & Btn.RIGHT) === 0 : (held & Btn.RIGHT) !== 0 && (held & Btn.LEFT) === 0;
  }

  get holdingDown(): boolean {
    return (this.input.held & Btn.DOWN) !== 0;
  }

  dir(): number {
    return numpad(this.input.held, this.facing);
  }

  startMove(m: MoveData): void {
    this.setState('attack');
    this.move = m;
    this.mf = 0;
    this.contact = null;
    this.crouching = m.id.startsWith('c_');
  }

  /** World-space rectangle of a fighter-relative box. */
  world(b: Box): Box {
    const x = this.facing === 1 ? this.x + b.x : this.x - b.x - b.w;
    return { x, y: this.y + b.y, w: b.w, h: b.h };
  }

  pushbox(): Box {
    const p = this.data.pushbox;
    return this.world(this.airborne ? p.air : this.crouching ? p.crouch : p.stand);
  }

  /** ignoreJuggle: super hits can still connect on a juggled opponent */
  hurtboxes(ignoreJuggle = false): Box[] {
    if (this.invuln > 0 || this.health <= 0) return [];
    switch (this.state) {
      case 'knockdown':
      case 'getup':
      case 'ko':
      case 'thrown':
        return [];
      case 'airHit':
        if (this.juggle >= FIGHT.juggleLimit && !ignoreJuggle) return [];
        break;
    }
    const hb = this.data.hurtboxes;
    const base = this.airborne ? hb.air : this.crouching ? hb.crouch : hb.stand;
    const boxes = base.map((b) => this.world(b));
    const m = this.move;
    if (m?.hurtboxes) for (const b of m.hurtboxes) if (boxActive(b, m, this.mf)) boxes.push(this.world(b));
    return boxes;
  }

  hitboxes(): Box[] {
    const m = this.move;
    if (this.state !== 'attack' || !m || this.contact === 'hit' || this.contact === 'block') return [];
    return m.hitboxes.filter((b) => boxActive(b, m, this.mf)).map((b) => this.world(b));
  }

  /** Is this fighter's current attack threatening (startup or active) — used for proximity block. */
  get threatening(): boolean {
    const m = this.move;
    return this.state === 'attack' && !!m && !m.throw && this.mf <= m.startup + m.active - 1 && this.contact === null;
  }
}
