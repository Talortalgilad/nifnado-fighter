import { CHARS } from '../fight/config';
import type { FightSim } from '../fight/sim';

/**
 * Save / restore of the whole simulation as plain data (for rollback, desync checks and resync).
 * Fighter data and move tables never change during a fight, so they are stored as references by key
 * ({ $r: "tal.moves.s_lp" }) and not copied.
 */
export type Plain = null | boolean | number | string | Plain[] | { [k: string]: Plain };

let REFS: Map<object, string> | null = null;
let BY_KEY: Map<string, object> | null = null;

function refs(): Map<object, string> {
  if (REFS) return REFS;
  REFS = new Map();
  BY_KEY = new Map();
  const walk = (o: unknown, key: string) => {
    if (!o || typeof o !== 'object' || REFS!.has(o)) return;
    REFS!.set(o, key);
    BY_KEY!.set(key, o);
    for (const [k, v] of Object.entries(o)) walk(v, `${key}.${k}`);
  };
  for (const [id, c] of Object.entries(CHARS)) walk(c, id);
  return REFS;
}

function toPlain(v: unknown): Plain {
  if (v === null || v === undefined) return null;
  const t = typeof v;
  if (t === 'number' || t === 'string' || t === 'boolean') return v as Plain;
  if (t !== 'object') return null;
  const r = refs().get(v as object);
  if (r !== undefined) return { $r: r };
  if (v instanceof Map) return { $m: [...v.entries()].map(([k, x]) => [toPlain(k), toPlain(x)]) };
  if (Array.isArray(v)) return v.map(toPlain);
  const out: { [k: string]: Plain } = {};
  for (const [k, x] of Object.entries(v as object)) if (typeof x !== 'function' && x !== undefined) out[k] = toPlain(x);
  return out;
}

function fromPlain(p: Plain): unknown {
  if (p === null || typeof p !== 'object') return p;
  if (Array.isArray(p)) return p.map(fromPlain);
  if ('$r' in p) return BY_KEY!.get(p.$r as string);
  if ('$m' in p) return new Map((p.$m as Plain[][]).map(([k, x]) => [fromPlain(k), fromPlain(x)]));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(p)) out[k] = fromPlain(x);
  return out;
}

const isInstance = (o: unknown): o is object =>
  !!o && typeof o === 'object' && !Array.isArray(o) && !(o instanceof Map) && Object.getPrototypeOf(o) !== Object.prototype;

/** Copy plain data into an existing object, keeping class instances (fighters, input buffers, rng) alive. */
function applyInto(target: Record<string, unknown>, p: { [k: string]: Plain }): void {
  for (const [k, pv] of Object.entries(p)) {
    const tv = target[k];
    if (isInstance(tv) && pv && typeof pv === 'object' && !Array.isArray(pv) && !('$r' in pv)) {
      applyInto(tv as Record<string, unknown>, pv as { [k: string]: Plain });
    } else if (Array.isArray(tv) && Array.isArray(pv) && tv.length === pv.length && tv.length > 0 && tv.every(isInstance)) {
      tv.forEach((el, i) => applyInto(el as Record<string, unknown>, pv[i] as { [k: string]: Plain }));
    } else {
      target[k] = fromPlain(pv);
    }
  }
}

export type SimState = { [k: string]: Plain };

export function saveState(sim: FightSim): SimState {
  const s = toPlain(sim) as SimState;
  delete s.events; // rebuilt every step
  return s;
}

export function loadState(sim: FightSim, s: SimState): void {
  refs();
  applyInto(sim as unknown as Record<string, unknown>, s);
  sim.events = [];
}

/** 32-bit FNV-1a of the state's JSON (both peers run the same engine code, so the text is identical). */
export function checksum(s: SimState): number {
  const txt = JSON.stringify(s, (k, v) => (k === 'lastFrameInfo' ? undefined : v));
  let h = 0x811c9dc5;
  for (let i = 0; i < txt.length; i++) {
    h ^= txt.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
