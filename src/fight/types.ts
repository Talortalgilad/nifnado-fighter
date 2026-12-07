export interface Box {
  x: number; // offset forward from the fighter's feet (in facing direction), left edge
  y: number; // offset from the floor, top edge (negative = up)
  w: number;
  h: number;
}

/** A box active on frames f[0]..f[1] of a move (1-based, inclusive). Defaults to the active window. */
export interface FrameBox extends Box {
  f?: [number, number];
}

export type HitLevel = 'high' | 'low' | 'overhead';
export type Strength = 'light' | 'medium' | 'heavy';

export interface MoveData {
  id: string;
  anim: string;
  /** frames up to and including the first active frame */
  startup: number;
  active: number;
  recovery: number;
  damage: number;
  chip: number;
  meterGain: number;
  hitstun: number;
  blockstun: number;
  pushback: number;
  hitstop?: number;
  strength: Strength;
  level: HitLevel;
  hitboxes: FrameBox[];
  /** extra hurtboxes (e.g. an extended limb) added to the base boxes on their frames */
  hurtboxes?: FrameBox[];
  cancel: string[];
  knockdown?: boolean;
  /** upward speed given to a juggled / knocked-down victim */
  launch?: number;
  /** forward movement during the move */
  velocity?: { f: [number, number]; x: number }[];
  /** visual: which limb the placeholder renderer extends */
  limb?: 'arm' | 'leg';
  throw?: boolean;
  /** special move (no body hitbox needed: hits come from what it spawns) */
  special?: boolean;
  /** super move: costs `cost` meter, freezes the screen, attacker invulnerable for `invuln` frames */
  super?: boolean;
  cost?: number;
  invuln?: number;
  /** display name (super cinematic) */
  nameHe?: string;
  /** objects the move creates on a given move frame */
  spawn?: SpawnData[];
  /** hitboxes/hurtboxes are left alone by `npm run calibrate` */
  fit?: boolean;
  /** visual: which images of the animation to use (indices), when the move borrows part of one */
  frames?: number[];
  /** leaves the ground on move frame `f` (a rising punch) */
  hop?: { f: number; vy: number; vx: number };
  /**
   * counter stance: a body hit landing on move frames f[0]..f[1] does no damage and is answered at once
   * with move `then` (its hit lands on the attacker); a projectile is sent back to its owner instead
   */
  counter?: { f: [number, number]; then: string };
}

/** What an object's hit does (same meaning as the fields of MoveData). */
export interface HitData {
  damage: number;
  chip: number;
  meterGain: number;
  hitstun: number;
  blockstun: number;
  pushback: number;
  hitstop?: number;
  strength: Strength;
  level: HitLevel;
  knockdown?: boolean;
  launch?: number;
  /** may hit a juggled opponent past the juggle limit (super) */
  ignoreJuggle?: boolean;
}

export type EntityKind = 'projectile' | 'zone' | 'faller' | 'plane' | 'menorah' | 'pillar';

/** An object spawned by a move: projectile, floor zone, falling object, or a plane that drops fallers. */
export interface SpawnData {
  /** move frame on which it appears */
  f: number;
  kind: EntityKind;
  /** renderer key */
  sprite: string;
  /** offset from the owner's feet (forward, negative = up). Faller with `target`: x is relative to the opponent */
  x: number;
  y: number;
  vx?: number;
  vy?: number;
  gravity?: number;
  /** hitbox size, centred on the object (zone: full length / height) */
  w: number;
  h: number;
  life: number;
  /** faller: placed above the opponent (aimed `lead` frames ahead of his movement) */
  target?: boolean;
  lead?: number;
  /** faller: frames it stays on the floor after landing */
  linger?: number;
  /** zone: frames to unroll, speed factor for the opponent standing on it */
  grow?: number;
  slow?: number;
  /** most objects with this sprite one fighter may own at a time (the move is refused past it) */
  limit?: number;
  /** pillar: frames of warning glow before it can hit; it hits during `active` frames after that */
  delay?: number;
  active?: number;
  /** plane / menorah: drops `count` objects every `every` frames, starting at frame `first` (pillars rise under the opponent) */
  drops?: { first: number; every: number; count: number; spread: number; spawn: SpawnData };
  hit?: HitData;
}

export interface CharData {
  id: string;
  name: string;
  nameHe: string;
  nickname: string;
  colors: { shirt: string; pants: string; skin: string; hair: string; accent: string };
  /** placeholder-art hints until the real sprites arrive */
  look?: { beard?: boolean; kippah?: boolean; belly?: boolean; stubble?: boolean };
  health: number;
  walkF: number;
  walkB: number;
  jump: { vy: number; vxF: number; vxB: number; gravity: number };
  height: number;
  crouchHeight: number;
  width: number;
  hurtboxes: { stand: Box[]; crouch: Box[]; air: Box[] };
  pushbox: { stand: Box; crouch: Box; air: Box };
  throw: { range: number; damage: number };
  /** special button + direction ('6' forward, '4' back, '2' down, '5' none) -> move id */
  specials?: Record<string, string>;
  /** super button -> move id */
  super?: string;
  moves: Record<string, MoveData>;
}
