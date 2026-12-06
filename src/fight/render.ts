import Phaser from 'phaser';
import { FLOOR_Y, hex } from '../core/display';
import { Rng } from '../core/rng';
import { boxActive, type Fighter } from './fighter';
import type { Strength } from './types';

type P = { x: number; y: number };

function shadeColor(c: number, k: number): number {
  const r = Math.min(255, Math.round(((c >> 16) & 255) * k));
  const g = Math.min(255, Math.round(((c >> 8) & 255) * k));
  const b = Math.min(255, Math.round((c & 255) * k));
  return (r << 16) | (g << 8) | b;
}

const lerp = (a: P, b: P, t: number): P => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/**
 * Placeholder fighter art: a stick-and-block figure in the character's colours, driven only by the
 * simulation state, so the renderer can be swapped for sprites without touching the engine.
 */
export function drawFighter(g: Phaser.GameObjects.Graphics, f: Fighter, tint?: number): void {
  const C = (c: number) => (tint === undefined ? c : tint);
  const shade = (c: number, k: number) => (tint === undefined ? shadeColor(c, k) : tint);
  const c = f.data.colors;
  const look = f.data.look ?? {};
  const shirt = C(hex(c.shirt));
  const pants = C(hex(c.pants));
  const skin = C(hex(c.skin));
  const hair = C(hex(c.hair));
  const w = f.data.width;
  const s = f.facing;
  const baseY = FLOOR_Y + f.y;

  // ---- pose
  let crouch = f.crouching ? 1 : 0;
  let lean = 0;
  let pivot: P = { x: 0, y: -95 };
  let alpha = 1;
  const st = f.state;
  if (st === 'jumpSquat' || st === 'land') crouch = 0.45;
  if (st === 'getup') {
    crouch = 1;
    alpha = Math.floor(f.sf / 3) % 2 ? 0.55 : 1;
  }
  if (st === 'hitstun') lean = 0.22 + (f.stun > 6 ? 0.08 : 0);
  if (st === 'thrown') lean = 0.6;
  if (st === 'airHit') lean = 1.15;
  if (st === 'knockdown' || st === 'ko') {
    lean = Math.PI / 2;
    pivot = { x: 0, y: 0 };
    crouch = 0;
  }
  const tuck = f.airborne && st !== 'airHit' ? 1 : 0;

  const hipY = -95 + crouch * 38 + tuck * 20;
  const shoulderY = -188 + crouch * 66 + tuck * 26;
  const headY = shoulderY - 30;

  const T = (p: P): P => {
    const dx = p.x - pivot.x;
    const dy = p.y - pivot.y;
    const cs = Math.cos(lean);
    const sn = Math.sin(lean);
    const rx = dx * cs + dy * sn + pivot.x;
    const ry = -dx * sn + dy * cs + pivot.y;
    return { x: f.x + s * rx, y: baseY + ry };
  };
  const limb = (a: P, b: P, width: number, color: number) => {
    const A = T(a);
    const B = T(b);
    g.lineStyle(width, color, alpha).lineBetween(A.x, A.y, B.x, B.y);
    g.fillStyle(color, alpha).fillCircle(A.x, A.y, width / 2).fillCircle(B.x, B.y, width / 2);
  };
  const joint = (a: P, b: P, bend: number): P => {
    // knee/elbow: midpoint pushed sideways
    const m = lerp(a, b, 0.5);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: m.x + (-dy / len) * bend, y: m.y + (dx / len) * bend };
  };

  // ---- feet
  const walk = st === 'walkF' || st === 'walkB' ? Math.sin(f.sf * (st === 'walkF' ? 0.28 : -0.24)) : 0;
  let frontFoot: P = { x: w * 0.32 + walk * 16, y: 0 };
  let backFoot: P = { x: -w * 0.34 - walk * 16, y: 0 };
  if (crouch > 0.5) {
    frontFoot = { x: w * 0.48, y: 0 };
    backFoot = { x: -w * 0.42, y: 0 };
  }
  if (tuck) {
    frontFoot = { x: w * 0.3, y: hipY + 62 };
    backFoot = { x: -w * 0.2, y: hipY + 70 };
  }

  // ---- fists
  const shoulder: P = { x: w * 0.12, y: shoulderY + 10 };
  const backShoulder: P = { x: -w * 0.12, y: shoulderY + 12 };
  let frontFist: P = { x: w * 0.62, y: shoulderY + 18 };
  let backFist: P = { x: w * 0.4, y: shoulderY + 34 };
  if (st === 'block') {
    frontFist = { x: w * 0.58, y: shoulderY - 8 };
    backFist = { x: w * 0.52, y: shoulderY + 22 };
  }
  if (st === 'victory') backFist = { x: w * 0.05, y: headY - 70 };
  if (st === 'throwing') frontFist = { x: w * 0.5 + 70, y: shoulderY + 25 };
  if (st === 'hitstun' || st === 'airHit' || st === 'thrown') {
    frontFist = { x: w * 0.25, y: shoulderY + 50 };
    backFist = { x: -w * 0.1, y: shoulderY + 55 };
  }
  if (st === 'knockdown' || st === 'ko') {
    frontFist = { x: w * 0.1, y: shoulderY + 60 };
    backFist = { x: -w * 0.3, y: shoulderY + 40 };
    frontFoot = { x: w * 0.25, y: 0 };
    backFoot = { x: -w * 0.1, y: 0 };
  }

  // ---- attack limb
  const m = f.move;
  if (st === 'attack' && m && m.hitboxes.length) {
    const hb = m.hitboxes[0];
    const target: P = { x: hb.x + hb.w - 12, y: hb.y + hb.h / 2 };
    const activeEnd = m.startup + m.active - 1;
    let e: number;
    if (f.mf < m.startup) e = -0.25 + (f.mf / m.startup) * 0.45; // wind-up
    else if (f.mf <= activeEnd) e = 1;
    else e = Math.max(0, 1 - (f.mf - activeEnd) / Math.max(1, m.recovery * 0.8));
    const big = m.strength === 'heavy';
    if (m.limb === 'leg') {
      const rest = frontFoot;
      frontFoot = e >= 0 ? lerp(rest, target, e) : { x: rest.x - 10, y: rest.y - 20 };
      if (big && e > 0.8) lean = f.airborne ? lean : -0.08; // lean into heavy kicks
      if (!f.airborne && !f.crouching && e > 0) lean -= 0.12 * e;
    } else {
      const rest = frontFist;
      frontFist = e >= 0 ? lerp(rest, target, e) : { x: rest.x - 25, y: rest.y + 6 };
      if (big && e > 0.8) lean = -0.06;
    }
  }

  // ---- shadow

  const backC = shade(pants, 0.75);
  const hip: P = { x: 0, y: hipY };
  // back leg
  limb(hip, joint(hip, backFoot, -s * 0 + 14), 26, backC);
  limb(joint(hip, backFoot, 14), backFoot, 24, backC);
  // back arm
  limb(backShoulder, joint(backShoulder, backFist, 10), 18, shade(shirt, 0.8));
  limb(joint(backShoulder, backFist, 10), backFist, 16, shade(skin, 0.85));
  g.fillStyle(shade(skin, 0.8), alpha);
  const bf = T(backFist);
  g.fillCircle(bf.x, bf.y, 13);

  // torso
  const tw = w * 0.92;
  const torso = [
    { x: -tw / 2, y: shoulderY },
    { x: tw / 2, y: shoulderY },
    { x: tw / 2 - 4, y: hipY + 8 },
    { x: -tw / 2 + 4, y: hipY + 8 },
  ].map(T);
  g.fillStyle(shirt, alpha).fillPoints(torso, true);
  g.lineStyle(3, shade(shirt, 0.6), alpha).strokePoints(torso, true);
  if (look.belly) {
    const b = T({ x: tw * 0.32, y: hipY - 25 });
    g.fillStyle(shirt, alpha).fillEllipse(b.x, b.y, 44, 50);
  }
  // belt / pants top
  const belt = [
    { x: -tw / 2 + 4, y: hipY },
    { x: tw / 2 - 4, y: hipY },
    { x: tw / 2 - 6, y: hipY + 14 },
    { x: -tw / 2 + 6, y: hipY + 14 },
  ].map(T);
  g.fillStyle(pants, alpha).fillPoints(belt, true);

  // head
  const hc = T({ x: 4, y: headY });
  g.fillStyle(skin, alpha).fillCircle(hc.x, hc.y, 26);
  g.fillStyle(hair, alpha).slice(hc.x, hc.y, 27, Phaser.Math.DegToRad(180), Phaser.Math.DegToRad(360), false).fillPath();
  if (look.kippah) {
    const k = T({ x: 0, y: headY - 24 });
    g.fillStyle(C(0x000000), alpha).fillEllipse(k.x, k.y, 30, 10);
  }
  if (look.beard) {
    const bd = T({ x: 8, y: headY + 12 });
    g.fillStyle(hair, alpha).fillEllipse(bd.x, bd.y, 46, 26);
  }
  if (look.stubble) {
    const bd = T({ x: 8, y: headY + 14 });
    g.fillStyle(hair, 0.35 * alpha).fillEllipse(bd.x, bd.y, 40, 18);
  }
  // eye
  const eye = T({ x: 16, y: headY - 4 });
  if (st === 'ko') {
    g.lineStyle(3, 0x000000, 1).lineBetween(eye.x - 5, eye.y - 5, eye.x + 5, eye.y + 5).lineBetween(eye.x - 5, eye.y + 5, eye.x + 5, eye.y - 5);
  } else {
    g.fillStyle(C(0x111111), alpha).fillCircle(eye.x, eye.y, st === 'hitstun' || st === 'airHit' ? 2 : 4);
  }

  // front leg
  const fk = joint(hip, frontFoot, -14);
  limb(hip, fk, 28, pants);
  limb(fk, frontFoot, 26, pants);
  const ff = T(frontFoot);
  g.fillStyle(C(0x111111), alpha).fillEllipse(ff.x + s * 8, ff.y, 30, 12);

  // front arm
  const fe = joint(shoulder, frontFist, 12);
  limb(shoulder, fe, 20, shirt);
  limb(fe, frontFist, 17, skin);
  const fp = T(frontFist);
  g.fillStyle(skin, alpha).fillCircle(fp.x, fp.y, 15);
  g.lineStyle(2, shade(skin, 0.6), alpha).strokeCircle(fp.x, fp.y, 15);

  if (tint !== undefined) return;
  if (st === 'block' && f.stun > 0) {
    const bp = T({ x: w * 0.6, y: shoulderY + 10 });
    g.lineStyle(4, 0x7fd8ff, 0.8).strokeCircle(bp.x, bp.y, 36);
  }

  // white hit flash: the same figure redrawn as a white silhouette
  if (f.flash > 0) drawFighter(g, f, 0xffffff);
}

/** Floor shadow, shrinking with jump height (also used under sprite fighters). */
export function drawShadow(g: Phaser.GameObjects.Graphics, f: Fighter): void {
  const h = Math.min(1, -f.y / 300);
  const w = f.state === 'knockdown' || f.state === 'ko' ? f.data.width * 3 : f.data.width + 50;
  g.fillStyle(0x000000, 0.35 * (1 - h * 0.6)).fillEllipse(f.x, FLOOR_Y + 4, w * (1 - h * 0.4), 18 * (1 - h * 0.4));
}

/** Training overlay: hitboxes red, hurtboxes cyan, pushbox yellow outline. */
export function drawBoxes(g: Phaser.GameObjects.Graphics, f: Fighter): void {
  const toScreen = (b: { x: number; y: number; w: number; h: number }) => ({ x: b.x, y: FLOOR_Y + b.y, w: b.w, h: b.h });
  const pb = toScreen(f.pushbox());
  g.lineStyle(1, 0xffe14a, 0.7).strokeRect(pb.x, pb.y, pb.w, pb.h);
  for (const hb of f.hurtboxes()) {
    const b = toScreen(hb);
    g.fillStyle(0x34d6ff, 0.22).fillRect(b.x, b.y, b.w, b.h);
    g.lineStyle(2, 0x34d6ff, 0.9).strokeRect(b.x, b.y, b.w, b.h);
  }
  const m = f.move;
  if (f.state === 'attack' && m) {
    for (const box of m.hitboxes) {
      if (!boxActive(box, m, f.mf)) continue;
      const b = toScreen(f.world(box));
      const used = f.contact === 'hit' || f.contact === 'block';
      g.fillStyle(0xff2a2a, used ? 0.12 : 0.38).fillRect(b.x, b.y, b.w, b.h);
      g.lineStyle(2, 0xff2a2a, used ? 0.4 : 1).strokeRect(b.x, b.y, b.w, b.h);
    }
  }
}

// ---------------------------------------------------------------- effects

interface Fx {
  kind: 'spark' | 'block' | 'dust' | 'ring';
  x: number;
  y: number;
  t: number;
  life: number;
  size: number;
  rot: number;
  vx: number;
}

const SPARK_SIZE: Record<Strength, number> = { light: 34, medium: 50, heavy: 72 };

/** Short-lived visual effects. Render-only randomness (never the simulation RNG). */
export class Effects {
  private list: Fx[] = [];
  private rng = new Rng(12345);

  hit(x: number, y: number, strength: Strength): void {
    const size = SPARK_SIZE[strength];
    this.list.push({ kind: 'spark', x, y, t: 0, life: strength === 'heavy' ? 16 : 11, size, rot: this.rng.next() * Math.PI, vx: 0 });
    this.list.push({ kind: 'ring', x, y, t: 0, life: 12, size: size * 1.4, rot: 0, vx: 0 });
  }

  block(x: number, y: number, strength: Strength): void {
    this.list.push({ kind: 'block', x, y, t: 0, life: 12, size: SPARK_SIZE[strength] * 0.9, rot: this.rng.next(), vx: 0 });
  }

  dust(x: number, heavy: boolean): void {
    const n = heavy ? 6 : 3;
    for (let i = 0; i < n; i++) {
      const vx = (this.rng.next() - 0.5) * (heavy ? 7 : 4);
      this.list.push({ kind: 'dust', x: x + vx * 4, y: FLOOR_Y - 4, t: 0, life: 22 + this.rng.int(10), size: heavy ? 22 : 14, rot: 0, vx });
    }
  }

  update(frames: number): void {
    for (const e of this.list) {
      e.t += frames;
      if (e.kind === 'dust') e.x += e.vx * frames;
    }
    this.list = this.list.filter((e) => e.t < e.life);
  }

  draw(g: Phaser.GameObjects.Graphics): void {
    for (const e of this.list) {
      const p = e.t / e.life;
      switch (e.kind) {
        case 'spark': {
          const r = e.size * (0.5 + p * 0.8);
          const a = 1 - p;
          const pts: P[] = [];
          for (let i = 0; i < 16; i++) {
            const ang = e.rot + (i * Math.PI) / 8;
            const rr = i % 2 === 0 ? r : r * 0.38;
            pts.push({ x: e.x + Math.cos(ang) * rr, y: e.y + Math.sin(ang) * rr });
          }
          g.fillStyle(0xffd23a, a).fillPoints(pts, true);
          g.fillStyle(0xffffff, a).fillCircle(e.x, e.y, r * 0.35 * (1 - p));
          break;
        }
        case 'ring':
          g.lineStyle(4 * (1 - p) + 1, 0xffffff, 0.8 * (1 - p)).strokeCircle(e.x, e.y, e.size * (0.3 + p));
          break;
        case 'block': {
          const r = e.size * (0.4 + p * 0.6);
          g.lineStyle(6 * (1 - p) + 1, 0x7fd8ff, 1 - p).strokeCircle(e.x, e.y, r);
          for (let i = 0; i < 6; i++) {
            const ang = e.rot + (i * Math.PI) / 3;
            g.lineBetween(e.x + Math.cos(ang) * r * 0.5, e.y + Math.sin(ang) * r * 0.5, e.x + Math.cos(ang) * r * 1.2, e.y + Math.sin(ang) * r * 1.2);
          }
          break;
        }
        case 'dust':
          g.fillStyle(0xd8cbb5, 0.5 * (1 - p)).fillCircle(e.x, e.y - p * 14, e.size * (0.5 + p));
          break;
      }
    }
  }
}
