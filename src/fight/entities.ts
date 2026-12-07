import type { Box, EntityKind, HitData, SpawnData } from './types';

/** A live object in the fight: projectile, floor zone, falling object or plane. Pure data. */
export interface Entity {
  id: number;
  kind: EntityKind;
  sprite: string;
  owner: 0 | 1;
  facing: 1 | -1;
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  w: number;
  h: number;
  /** frames alive */
  t: number;
  life: number;
  hit?: HitData;
  /** has hit or been blocked (projectiles and fallers hit once) */
  spent: boolean;
  done: boolean;
  /** zone: unrolled length so far */
  len: number;
  grow: number;
  slow: number;
  /** faller: frame it touched the floor (-1 = still falling) */
  landedAt: number;
  linger: number;
  drops?: SpawnData['drops'];
  dropped: number;
  /** pillar: warning frames, then hitting frames */
  delay: number;
  active: number;
}

export function makeEntity(id: number, s: SpawnData, owner: 0 | 1, facing: 1 | -1, x: number, y: number): Entity {
  return {
    id,
    kind: s.kind,
    sprite: s.sprite,
    owner,
    facing,
    x,
    y,
    vx: (s.vx ?? 0) * facing,
    vy: s.vy ?? 0,
    gravity: s.gravity ?? 0,
    w: s.w,
    h: s.h,
    t: 0,
    life: s.life,
    hit: s.hit,
    spent: false,
    done: false,
    len: s.kind === 'zone' ? 0 : s.w,
    grow: s.grow ?? 1,
    slow: s.slow ?? 1,
    landedAt: -1,
    linger: s.linger ?? 0,
    drops: s.drops,
    dropped: 0,
    delay: s.delay ?? 0,
    active: s.active ?? s.life,
  };
}

/** World hitbox of an entity, or null when it can't hit right now. */
export function entityBox(e: Entity): Box | null {
  if (e.done || e.spent || !e.hit) return null;
  if (e.kind === 'faller' && e.landedAt >= 0) return null;
  if (e.kind === 'zone' || e.kind === 'plane' || e.kind === 'menorah') return null;
  if (e.kind === 'pillar' && (e.t < e.delay || e.t >= e.delay + e.active)) return null;
  return { x: e.x - e.w / 2, y: e.y - e.h / 2, w: e.w, h: e.h };
}

/** Floor span covered by a zone: [x0, x1]. */
export function zoneSpan(e: Entity): [number, number] {
  const a = e.x;
  const b = e.x + e.len * e.facing;
  return a < b ? [a, b] : [b, a];
}
