#!/usr/bin/env node
/**
 * Fit a fighter's hitboxes to its sprites.
 *   npm run calibrate [ids...]      (also runs automatically at the end of `npm run assets:build`)
 *   flags: --dry (print, don't write)
 *
 * Reads the per-frame geometry that assets.mjs writes into public/sprites/manifest.json and rewrites
 * src/data/chars/<id>.json, so every number still lives in JSON:
 *  - attack hitbox   = the drawn fist / foot of the move's extended frame (last frame of its animation)
 *  - limb hurtbox    = the extended arm / leg, a little shorter than the hitbox, while it is drawn out
 *  - base hurtboxes  = top of the crouch / jump boxes follows the crouch / jump sprite
 * Moves whose animation is still borrowed from another pose are left alone, and so is any move
 * with "fit": false. Constants: src/data/fight.json → calibration.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

export function calibrate(ids, { dry = false, manifestPath = 'public/sprites/manifest.json' } = {}) {
  const pixel = read('src/data/pixel.json');
  const C = read('src/data/fight.json').calibration;
  const manifest = fs.existsSync(path.join(ROOT, manifestPath)) ? read(manifestPath) : { chars: {} };
  const k = 230 / pixel.fighterHeight; // world units per art px (= WORLD_PER_PX)
  const changed = [];
  for (const id of ids?.length ? ids : Object.keys(manifest.chars)) {
    const spr = manifest.chars[id];
    const file = `src/data/chars/${id}.json`;
    if (!spr?.metrics || !fs.existsSync(path.join(ROOT, file))) continue;
    const data = read(file);
    const log = [];
    const own = (anim) => spr.anims[anim]?.length && !spr.borrowed?.[anim];
    const W = (v) => Math.round(v * k);

    for (const m of Object.values(data.moves)) {
      if (m.throw || m.fit === false || !own(m.anim)) continue;
      const frames = spr.anims[m.anim];
      const g = spr.metrics[frames[frames.length - 1]];
      if (!g) continue;
      const [, ty0, tx1, ty1] = g.tip;
      const reach = W(tx1);
      const depth = C.hitDepth[m.strength] ?? C.hitDepth.light;
      const hit = { x: reach - depth, y: W(ty0) - C.hitPadY, w: depth + C.hitPadFwd, h: W(ty1 - ty0) + 2 * C.hitPadY };
      const activeEnd = m.startup + m.active - 1;
      const from = frames.length === 1 ? Math.max(1, m.startup - 2) : m.startup;
      const hurt = {
        x: C.limbFrom,
        y: W(ty0) - C.hurtPadY,
        w: reach - C.hurtShort - C.limbFrom,
        h: W(ty1 - ty0) + 2 * C.hurtPadY,
        f: [from, activeEnd + Math.ceil(m.recovery / 2)],
      };
      const before = JSON.stringify([m.hitboxes, m.hurtboxes ?? []]);
      const old = m.hitboxes[0];
      m.hitboxes = [{ ...(old?.f ? { f: old.f } : {}), ...hit }];
      m.hurtboxes = [hurt];
      if (JSON.stringify([m.hitboxes, m.hurtboxes]) !== before)
        log.push(`${m.id.padEnd(5)} reach ${old ? old.x + old.w : '-'} → ${hit.x + hit.w}, y ${old?.y ?? '-'} → ${hit.y} (${frames.at(-1)})`);
    }

    // base hurtboxes: crouch / air height follows the sprites (head box sits on top)
    const fitTop = (boxes, frame, label) => {
      const g = frame && spr.metrics[frame];
      if (!g || !boxes?.length) return;
      const top = W(g.box[1]);
      const curTop = Math.min(...boxes.map((b) => b.y));
      const d = top - curTop;
      if (Math.abs(d) < 3) return;
      // move the top box up/down and stretch the box below it to keep the stack closed
      const sorted = [...boxes].sort((a, b) => a.y - b.y);
      sorted[0].y += d;
      if (sorted[1]) {
        const bottom = sorted[1].y + sorted[1].h;
        sorted[1].y = sorted[0].y + sorted[0].h - 4;
        sorted[1].h = bottom - sorted[1].y;
      }
      log.push(`hurtbox ${label} top ${curTop} → ${top} (${frame})`);
    };
    if (own('crouch')) fitTop(data.hurtboxes.crouch, spr.anims.crouch[0], 'crouch');
    if (own('jump')) fitTop(data.hurtboxes.air, spr.anims.jump[0], 'air');

    if (log.length) {
      console.log(`calibrate ${id}:\n  ${log.join('\n  ')}`);
      if (!dry) fs.writeFileSync(path.join(ROOT, file), JSON.stringify(data, null, 2) + '\n');
      changed.push(id);
    } else console.log(`calibrate ${id}: אין שינויים`);
  }
  return changed;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const args = process.argv.slice(2);
  calibrate(args.filter((a) => !a.startsWith('--')), { dry: args.includes('--dry') });
}
