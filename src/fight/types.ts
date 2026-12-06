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
  moves: Record<string, MoveData>;
}
