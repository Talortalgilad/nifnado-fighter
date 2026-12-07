#!/usr/bin/env node
/**
 * Pixel-art asset pipeline.
 *   npm run assets:check            what is missing / wrong per fighter
 *   npm run assets:build [ids...]   Gemini PNGs -> pixel-art atlases in public/sprites
 *   flags: --repalette (rebuild a fighter's fixed palette)
 *
 * Input: any square image (Gemini gives 1024 or 2048), PNG / JPG / WebP. Non-square is padded and warned.
 * Steps per fighter: background removal (alpha or #00FF00 chroma key + despill, JPG-noise tolerant),
 * keep only the largest connected figure (drops Gemini's faded "ghost" copies),
 * one fixed scale per fighter (reference pose -> fighterHeight px), feet on one baseline,
 * horizontal anchor = torso centre, high-quality downscale, hard alpha, quantize to the
 * fighter's fixed palette (<= maxColors, saved to assets/chars/<id>/palette.json so every pose
 * and every later rebuild uses the same colours), optional 1px outline, pack into an atlas.
 * Also writes x4 nearest-neighbour previews to assets/build/<id>/ for review.
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CFG = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/pixel.json'), 'utf8'));
const POSES = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/poses.json'), 'utf8'));
// env overrides exist for testing the pipeline on scratch folders
const SRC = process.env.NF_ASSETS_SRC ?? path.join(ROOT, 'assets/chars');
const OUT = process.env.NF_ASSETS_OUT ?? path.join(ROOT, 'public/sprites');
const PREVIEW = process.env.NF_ASSETS_PREVIEW ?? path.join(ROOT, 'assets/build');

const args = process.argv.slice(2);
const cmd = args[0];
const flags = new Set(args.filter((a) => a.startsWith('--')));
const only = args.slice(1).filter((a) => !a.startsWith('--'));

const EXTS = ['.png', '.jpg', '.jpeg', '.webp'];
/** files in a fighter folder, by pose name (any supported extension) */
const listImages = (dir) => {
  const map = new Map();
  if (!fs.existsSync(dir)) return map;
  for (const f of fs.readdirSync(dir).sort()) {
    const ext = path.extname(f).toLowerCase();
    // files starting with "_" are references for people (character sheets), never built
    if (EXTS.includes(ext) && !f.startsWith('_')) map.set(path.basename(f, path.extname(f)), path.join(dir, f));
  }
  return map;
};

const expected = (minimal) => {
  const list = [];
  for (const [anim, d] of Object.entries(POSES.anims)) {
    const n = minimal ? d.min : d.frames;
    for (let i = 1; i <= n; i++) list.push(`${anim}_${String(i).padStart(2, '0')}`);
  }
  for (const [s, req] of Object.entries(POSES.singles)) if (!minimal || req) list.push(s);
  return list;
};

// ------------------------------------------------------------------ check
async function check() {
  let problems = 0;
  for (const id of only.length ? only : POSES.ids) {
    const dir = path.join(SRC, id);
    const imgs = listImages(dir);
    const files = [...imgs.keys()];
    const have = new Set(files);
    const missMin = expected(true).filter((f) => !have.has(f));
    const missFull = expected(false).filter((f) => !have.has(f));
    const status = files.length === 0 ? 'אין תמונות' : missMin.length ? 'חסר בסט המינימלי' : missFull.length ? 'סט מינימלי מלא' : 'סט מלא ✓';
    console.log(`\n${id}: ${files.length} קבצים · ${status}`);
    if (files.length && missMin.length) console.log(`  חסר (מינימלי): ${missMin.join(', ')}`);
    if (files.length && !missMin.length && missFull.length) console.log(`  חסר (מלא): ${missFull.join(', ')}`);
    const known = new Set([...expected(false), 'sheet']);
    for (const name of files) {
      const file = imgs.get(name);
      const f = path.basename(file);
      const meta = await sharp(file).metadata();
      const issues = [];
      if (!known.has(name)) issues.push('שם לא מוכר');
      if (meta.width !== meta.height) issues.push(`לא ריבועי (${meta.width}×${meta.height}), ירופד לריבוע`);
      if (name !== 'sheet' && known.has(name)) {
        const bg = await detectBackground(file);
        if (bg === 'other') issues.push('רקע לא שקוף ולא ירוק #00FF00');
      }
      if (issues.length) {
        problems++;
        console.log(`  ⚠ ${f}: ${issues.join(' · ')}`);
      } else console.log(`  ✓ ${f} (${meta.width}×${meta.height})`);
    }
  }
  console.log(problems ? `\n${problems} קבצים עם בעיות` : '\nאין בעיות בקבצים שקיימים');
}

async function detectBackground(file) {
  const { data, info } = await sharp(file).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  let transparent = 0;
  let green = 0;
  let n = 0;
  // sample all four edges (a close-up portrait covers the bottom edge, so no single edge decides)
  const sample = (x, y) => {
    const i = (y * w + x) * 4;
    n++;
    if (data[i + 3] < 16) transparent++;
    else if (isKey(data[i], data[i + 1], data[i + 2], CFG.chromaKey.dominance)) green++;
  };
  for (let x = 0; x < w; x += 4) for (const y of [0, 1, h - 2, h - 1]) sample(x, y);
  for (let y = 0; y < h; y += 4) for (const x of [0, 1, w - 2, w - 1]) sample(x, y);
  if (transparent / n > 0.4) return 'alpha';
  if (green / n > 0.4) return 'green';
  return 'other';
}

const isKey = (r, g, b, dom) => g >= CFG.chromaKey.minGreen && g - Math.max(r, b) >= dom;

// ------------------------------------------------------------------ build
const WORK = 1024; // every image is normalised to this square size after keying

async function loadClean(file, name) {
  const bg = await detectBackground(file);
  let img = sharp(file).rotate().ensureAlpha();
  const meta = await sharp(file).rotate().metadata();
  if (meta.width !== meta.height) {
    // pad to square with the background colour (or transparency)
    const side = Math.max(meta.width, meta.height);
    const fill = bg === 'alpha' ? { r: 0, g: 0, b: 0, alpha: 0 } : { r: 0, g: 255, b: 0, alpha: 1 };
    const padX = side - meta.width, padY = side - meta.height;
    img = sharp(await img.extend({ left: padX >> 1, right: padX - (padX >> 1), top: padY >> 1, bottom: padY - (padY >> 1), background: fill }).png().toBuffer());
  }
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const px = new Uint8ClampedArray(data);
  if (bg !== 'alpha') {
    // flood-fill greenish pixels from the border (keeps green clothing that isn't touching the key),
    // then remove near-pure key pixels anywhere (holes between arm and body)
    const ck = CFG.chromaKey;
    const seen = new Uint8Array(w * h);
    const stack = [];
    for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
    for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
    while (stack.length) {
      const p = stack.pop();
      if (seen[p]) continue;
      seen[p] = 1;
      const i = p * 4;
      if (!isKey(px[i], px[i + 1], px[i + 2], ck.dominance)) continue;
      px[i + 3] = 0;
      const x = p % w;
      if (x > 0) stack.push(p - 1);
      if (x < w - 1) stack.push(p + 1);
      if (p >= w) stack.push(p - w);
      if (p < w * (h - 1)) stack.push(p + w);
    }
    for (let p = 0; p < w * h; p++) {
      const i = p * 4;
      if (px[i + 3] && isKey(px[i], px[i + 1], px[i + 2], ck.pureDominance)) px[i + 3] = 0;
    }
    // despill: green fringe / JPG ringing within a few px of the removed background.
    // distance (in px, scaled with resolution) to the nearest removed pixel, via repeated 4-neighbour passes
    const ring = Math.max(2, Math.round((CFG.despillPx ?? 3) * (w / WORK)));
    const dist = new Uint8Array(w * h).fill(255);
    let front = [];
    for (let p = 0; p < w * h; p++) if (!px[p * 4 + 3]) dist[p] = 0;
    for (let p = 0; p < w * h; p++) if (dist[p] === 255 && [p - 1, p + 1, p - w, p + w].some((q) => q >= 0 && q < w * h && dist[q] === 0)) front.push(p);
    for (let d = 1; d <= ring && front.length; d++) {
      const next = [];
      for (const p of front) {
        if (dist[p] !== 255) continue;
        dist[p] = d;
        const i = p * 4;
        const m = Math.max(px[i], px[i + 2]);
        if (px[i + 1] > m) {
          // a strongly green fringe pixel that is also dark/desaturated green noise: drop it on the outer ring
          if (d === 1 && isKey(px[i], px[i + 1], px[i + 2], CFG.chromaKey.dominance * 0.6)) px[i + 3] = 0;
          else px[i + 1] = m;
        }
        for (const q of [p - 1, p + 1, p - w, p + w]) if (q >= 0 && q < w * h && dist[q] === 255) next.push(q);
      }
      front = next;
    }
  }
  // normalise to WORK x WORK
  let out = px, ow = w, oh = h;
  if (w !== WORK) {
    out = new Uint8ClampedArray(await sharp(Buffer.from(px), { raw: { width: w, height: h, channels: 4 } }).resize(WORK, WORK, { kernel: 'lanczos3' }).raw().toBuffer());
    ow = oh = WORK;
  }
  const kept = largestFigure(out, ow, oh, name ?? path.basename(file));
  return { px: kept, w: ow, h: oh };
}

/**
 * Keep only the main figure: threshold alpha, dilate the mask a few px (so a fist or a motion line
 * separated by a thin gap stays attached), take the largest 8-connected component, fill its holes,
 * and clear every pixel outside it. Gemini sometimes adds faded "ghost" copies of the character.
 */
/** square dilation of a 0/1 mask by radius r (separable) */
function dilate(src, w, h, r) {
  const tmp = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let run = -1e9;
    for (let x = 0; x < w; x++) if (src[y * w + x]) (run = x), (tmp[y * w + x] = 1);
      else if (x - run <= r) tmp[y * w + x] = 1;
    run = 1e9;
    for (let x = w - 1; x >= 0; x--) if (src[y * w + x]) run = x;
      else if (run - x <= r) tmp[y * w + x] = 1;
  }
  const out = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    let run = -1e9;
    for (let y = 0; y < h; y++) if (tmp[y * w + x]) (run = y), (out[y * w + x] = 1);
      else if (y - run <= r) out[y * w + x] = 1;
    run = 1e9;
    for (let y = h - 1; y >= 0; y--) if (tmp[y * w + x]) run = y;
      else if (run - y <= r) out[y * w + x] = 1;
  }
  return out;
}

function largestFigure(px, w, h, label) {
  const N = w * h;
  const r = CFG.figureDilatePx ?? 3;
  const solid = new Uint8Array(N);
  for (let p = 0; p < N; p++) solid[p] = px[p * 4 + 3] > 64 ? 1 : 0;
  const mask = dilate(solid, w, h, r);
  // components (8-connected), sized by real opaque pixels
  const comp = new Int32Array(N).fill(-1);
  const sizes = [];
  const stack = [];
  for (let s = 0; s < N; s++) {
    if (!mask[s] || comp[s] >= 0) continue;
    const id = sizes.length;
    let size = 0;
    comp[s] = id;
    stack.push(s);
    while (stack.length) {
      const p = stack.pop();
      size += solid[p];
      const x = p % w, y = (p / w) | 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const q = yy * w + xx;
          if (mask[q] && comp[q] < 0) {
            comp[q] = id;
            stack.push(q);
          }
        }
    }
    sizes.push(size);
  }
  if (!sizes.length) return px;
  const order = sizes.map((s, i) => [s, i]).sort((a, b) => b[0] - a[0]);
  const main = order[0][1];
  const removed = order.slice(1).reduce((a, [s]) => a + s, 0);
  if (order[1] && order[1][0] > order[0][0] * 0.15)
    console.log(`  ⚠ ${label}: נמצאה דמות נוספת גדולה (${Math.round((order[1][0] / order[0][0]) * 100)}% מהראשית), נמחקה. כדאי לבדוק בתצוגה`);
  else if (removed > 50) console.log(`  · ${label}: נוקו ${removed} פיקסלים מחוץ לדמות`);
  // touching ghosts: shrink the figure so thin contacts (a ghost's fist on the body) break apart,
  // find the big bodies, then hand every pixel back to the nearest body (geodesic, inside the mask)
  const E = CFG.figureSplitPx ?? 8;
  const inMain = new Uint8Array(N);
  for (let p = 0; p < N; p++) inMain[p] = comp[p] === main && solid[p] ? 1 : 0;
  const notMain = new Uint8Array(N);
  for (let p = 0; p < N; p++) notMain[p] = inMain[p] ? 0 : 1;
  const core = dilate(notMain, w, h, E);
  for (let p = 0; p < N; p++) core[p] = core[p] ? 0 : 1;
  const seedOf = new Int32Array(N).fill(-1);
  const seedSize = [];
  for (let s0 = 0; s0 < N; s0++) {
    if (!core[s0] || seedOf[s0] >= 0) continue;
    const id = seedSize.length;
    let n = 0;
    seedOf[s0] = id;
    stack.push(s0);
    while (stack.length) {
      const p = stack.pop();
      n++;
      for (const q of [p - 1, p + 1, p - w, p + w]) if (q >= 0 && q < N && core[q] && seedOf[q] < 0 && Math.abs((q % w) - (p % w)) <= 1) (seedOf[q] = id), stack.push(q);
    }
    seedSize.push(n);
  }
  const bigSeeds = seedSize.map((n, i) => [n, i]).sort((x, y) => y[0] - x[0]);
  if (bigSeeds.length > 1 && bigSeeds[1][0] > bigSeeds[0][0] * (CFG.ghostRatio ?? 0.25)) {
    const keepSeeds = new Set(bigSeeds.filter(([n]) => n > bigSeeds[0][0] * (CFG.ghostRatio ?? 0.25)).map(([, i]) => i));
    const owner = new Int32Array(N).fill(-1);
    let q0 = [];
    for (let p = 0; p < N; p++) if (core[p] && keepSeeds.has(seedOf[p])) (owner[p] = seedOf[p]), q0.push(p);
    while (q0.length) {
      const next = [];
      for (const p of q0)
        for (const q of [p - 1, p + 1, p - w, p + w])
          if (q >= 0 && q < N && inMain[q] && owner[q] < 0 && Math.abs((q % w) - (p % w)) <= 1) (owner[q] = owner[p]), next.push(q);
      q0 = next;
    }
    const winner = bigSeeds[0][1];
    let cut = 0;
    for (let p = 0; p < N; p++)
      if (inMain[p] && owner[p] !== winner) {
        comp[p] = -2;
        cut++;
      }
    console.log(`  ⚠ ${label}: נמצאה דמות נוספת שנוגעת בדמות (רוח רפאים?), הופרדה ונמחקה. כדאי לבדוק בתצוגה`);
  }
  // fill holes: everything not reachable from the border outside the main component belongs to it
  const keep = new Uint8Array(N);
  for (let p = 0; p < N; p++) keep[p] = comp[p] === main && solid[p] ? 1 : 0;
  const region = dilate(keep, w, h, r);
  const outside = new Uint8Array(N);
  const st = [];
  for (let x = 0; x < w; x++) st.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) st.push(y * w, y * w + w - 1);
  while (st.length) {
    const p = st.pop();
    if (outside[p] || region[p]) continue;
    outside[p] = 1;
    const x = p % w;
    if (x > 0) st.push(p - 1);
    if (x < w - 1) st.push(p + 1);
    if (p >= w) st.push(p - w);
    if (p < N - w) st.push(p + w);
  }
  const out = new Uint8ClampedArray(px);
  for (let p = 0; p < N; p++) if (outside[p]) out[p * 4 + 3] = 0;
  return out;
}

function bbox({ px, w, h }) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    let count = 0;
    for (let x = 0; x < w; x++) {
      if (px[(y * w + x) * 4 + 3] > 64) {
        count++;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
      }
    }
    if (count >= 2) {
      if (y < y0) y0 = y;
      y1 = y; // feet = lowest row with real content (ignores stray specks)
    }
  }
  return { x0, y0, x1, y1 };
}

function torsoCenter(img, feet, standH, box) {
  const [a, b] = CFG.torsoBand;
  const yTop = Math.round(feet - standH * b);
  const yBot = Math.round(feet - standH * a);
  // median, not mean: an extended arm or leg in the band must not drag the anchor
  const hist = new Uint32Array(img.w);
  let n = 0;
  for (let y = Math.max(0, yTop); y <= Math.min(img.h - 1, yBot); y++)
    for (let x = 0; x < img.w; x++)
      if (img.px[(y * img.w + x) * 4 + 3] > 64) {
        hist[x]++;
        n++;
      }
  // lying poses (knockdown / ko) have nothing in the torso band: use the box centre
  if (n < 200) return box ? (box.x0 + box.x1) / 2 : img.w / 2;
  let acc = 0;
  for (let x = 0; x < img.w; x++) {
    acc += hist[x];
    if (acc >= n / 2) return x;
  }
  return img.w / 2;
}

// median-cut palette
function medianCut(colors, k) {
  let boxes = [colors];
  while (boxes.length < k) {
    let bi = -1, best = 0, ch = 0;
    boxes.forEach((bx, i) => {
      if (bx.length < 2) return;
      for (let c = 0; c < 3; c++) {
        let mn = 255, mx = 0;
        for (const p of bx) {
          if (p[c] < mn) mn = p[c];
          if (p[c] > mx) mx = p[c];
        }
        const range = (mx - mn) * Math.sqrt(bx.length);
        if (range > best) {
          best = range;
          bi = i;
          ch = c;
        }
      }
    });
    if (bi < 0) break;
    const bx = boxes[bi].sort((p, q) => p[ch] - q[ch]);
    const mid = bx.length >> 1;
    boxes.splice(bi, 1, bx.slice(0, mid), bx.slice(mid));
  }
  return boxes.filter((b) => b.length).map((bx) => {
    const s = [0, 0, 0];
    for (const p of bx) for (let c = 0; c < 3; c++) s[c] += p[c];
    return s.map((v) => Math.round(v / bx.length));
  });
}

const dist2 = (a, r, g, b) => {
  // "redmean" perceptual distance
  const rm = (a[0] + r) / 2;
  const dr = a[0] - r, dg = a[1] - g, db = a[2] - b;
  return (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
};
const toHex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
const fromHex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));

async function buildChar(id) {
  const dir = path.join(SRC, id);
  const imgs = listImages(dir);
  const names = [];
  for (const n of expected(false)) {
    if (n === 'victory_art' || n === 'portrait' || !imgs.has(n)) continue;
    const meta = await sharp(imgs.get(n)).metadata();
    if (meta.width !== meta.height) console.log(`  ⚠ ${id}/${path.basename(imgs.get(n))}: לא ריבועי (${meta.width}×${meta.height}), מרפד לריבוע`);
    names.push(n);
  }
  if (!names.length) {
    console.log(`${id}: אין תמונות, מדלג`);
    return null;
  }
  const offsets = fs.existsSync(path.join(dir, 'offsets.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'offsets.json'), 'utf8')) : {};
  const refName = names.includes(CFG.referenceFrame) ? CFG.referenceFrame : names[0];

  // reference: one scale for every pose of this fighter
  const ref = await loadClean(imgs.get(refName), `${id}/${refName}`);
  const rb = bbox(ref);
  const standH = rb.y1 - rb.y0 + 1;
  const scale = CFG.fighterHeight / standH;
  // frame canvas in art px: wide enough for kicks, tall enough for jumps
  const FW = Math.round(CFG.fighterHeight * 1.6);
  const FH = Math.round(CFG.fighterHeight * 1.3);
  const footPad = 2;

  const frames = [];
  for (const name of names) {
    const img = name === refName ? ref : await loadClean(imgs.get(name), `${id}/${name}`);
    const b = bbox(img);
    const off = offsets[name] ?? {};
    const ax = torsoCenter(img, b.y1, standH, b) + (off.dx ?? 0);
    const feet = b.y1 + (off.dy ?? 0);
    // source window that maps onto the FW x FH frame
    const sw = FW / scale, sh = FH / scale;
    const left = Math.round(ax - sw / 2);
    const top = Math.round(feet + 1 + footPad / scale - sh);
    const big = await sharp(Buffer.from(img.px), { raw: { width: img.w, height: img.h, channels: 4 } })
      .extend({
        left: Math.max(0, -left),
        top: Math.max(0, -top),
        right: Math.max(0, left + Math.round(sw) - img.w),
        bottom: Math.max(0, top + Math.round(sh) - img.h),
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      })
      .raw()
      .toBuffer({ resolveWithObject: true });
    const ex = Math.max(0, left), ey = Math.max(0, top);
    const small = await sharp(big.data, { raw: { width: big.info.width, height: big.info.height, channels: 4 } })
      .extract({ left: ex, top: ey, width: Math.round(sw), height: Math.round(sh) })
      .resize(FW, FH, { kernel: 'lanczos3' })
      .raw()
      .toBuffer();
    frames.push({ name, px: new Uint8ClampedArray(small) });
  }

  // hard alpha
  for (const f of frames) for (let i = 0; i < f.px.length; i += 4) f.px[i + 3] = f.px[i + 3] >= CFG.alphaThreshold ? 255 : 0;

  // fixed palette
  const palFile = path.join(dir, 'palette.json');
  let palette;
  if (fs.existsSync(palFile) && !flags.has('--repalette')) {
    palette = JSON.parse(fs.readFileSync(palFile, 'utf8')).colors.map(fromHex);
  } else {
    const samples = [];
    for (const f of frames) for (let i = 0; i < f.px.length; i += 4) if (f.px[i + 3]) samples.push([f.px[i], f.px[i + 1], f.px[i + 2]]);
    palette = medianCut(samples, CFG.maxColors - (CFG.outline ? 1 : 0));
    fs.writeFileSync(palFile, JSON.stringify({ note: 'Fixed palette for this fighter. Delete or use --repalette to rebuild.', colors: palette.map(toHex) }, null, 2) + '\n');
  }
  const darkest = palette.reduce((a, c) => (c[0] + c[1] + c[2] < a[0] + a[1] + a[2] ? c : a), [255, 255, 255]);
  const cache = new Map();
  const nearest = (r, g, b) => {
    const key = (r << 16) | (g << 8) | b;
    let c = cache.get(key);
    if (!c) {
      let bd = Infinity;
      for (const p of palette) {
        const d = dist2(p, r, g, b);
        if (d < bd) {
          bd = d;
          c = p;
        }
      }
      cache.set(key, c);
    }
    return c;
  };
  for (const f of frames) {
    for (let i = 0; i < f.px.length; i += 4) {
      if (!f.px[i + 3]) continue;
      const c = nearest(f.px[i], f.px[i + 1], f.px[i + 2]);
      f.px[i] = c[0];
      f.px[i + 1] = c[1];
      f.px[i + 2] = c[2];
    }
    if (CFG.outline) {
      const src = new Uint8ClampedArray(f.px);
      for (let y = 0; y < FH; y++)
        for (let x = 0; x < FW; x++) {
          const i = (y * FW + x) * 4;
          if (src[i + 3]) continue;
          const n = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
            const xx = x + dx, yy = y + dy;
            return xx >= 0 && yy >= 0 && xx < FW && yy < FH && src[(yy * FW + xx) * 4 + 3];
          });
          if (n) {
            f.px[i] = darkest[0];
            f.px[i + 1] = darkest[1];
            f.px[i + 2] = darkest[2];
            f.px[i + 3] = 255;
          }
        }
    }
  }

  // portrait (character select): its own framing, no baseline / height normalisation; same palette
  let portrait = false;
  if (imgs.has('portrait')) {
    const P = CFG.portraitSize ?? 128;
    const img = await loadClean(imgs.get('portrait'), `${id}/portrait`);
    const pp = new Uint8ClampedArray(
      await sharp(Buffer.from(img.px), { raw: { width: img.w, height: img.h, channels: 4 } }).resize(P, P, { kernel: 'lanczos3' }).raw().toBuffer(),
    );
    for (let i = 0; i < pp.length; i += 4) {
      pp[i + 3] = pp[i + 3] >= CFG.alphaThreshold ? 255 : 0;
      if (!pp[i + 3]) continue;
      const c = nearest(pp[i], pp[i + 1], pp[i + 2]);
      pp[i] = c[0];
      pp[i + 1] = c[1];
      pp[i + 2] = c[2];
    }
    const pdir = path.join(OUT, id);
    fs.mkdirSync(pdir, { recursive: true });
    const praw = { raw: { width: P, height: P, channels: 4 } };
    await sharp(Buffer.from(pp), praw).png({ palette: true, colours: 256, effort: 10 }).toFile(path.join(pdir, 'portrait.png'));
    fs.mkdirSync(path.join(PREVIEW, id), { recursive: true });
    await sharp(Buffer.from(pp), praw).resize(P * CFG.previewUpscale, P * CFG.previewUpscale, { kernel: 'nearest' }).png().toFile(path.join(PREVIEW, id, `portrait_x${CFG.previewUpscale}.png`));
    portrait = true;
  }

  // trim each frame, pack rows (shelf packer)
  const packed = frames.map((f) => {
    let x0 = FW, y0 = FH, x1 = -1, y1 = -1;
    for (let y = 0; y < FH; y++)
      for (let x = 0; x < FW; x++)
        if (f.px[(y * FW + x) * 4 + 3]) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
    if (x1 < 0) x0 = y0 = x1 = y1 = 0;
    return { ...f, x0, y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  });
  const ATLAS_W = 1024;
  let cx = 1, cy = 1, rowH = 0;
  for (const f of [...packed].sort((a, b) => b.h - a.h)) {
    if (cx + f.w + 1 > ATLAS_W) {
      cx = 1;
      cy += rowH + 1;
      rowH = 0;
    }
    f.ax = cx;
    f.ay = cy;
    cx += f.w + 1;
    rowH = Math.max(rowH, f.h);
  }
  const ATLAS_H = 2 ** Math.ceil(Math.log2(cy + rowH + 1));
  const atlas = Buffer.alloc(ATLAS_W * ATLAS_H * 4);
  const json = { frames: {}, meta: { app: 'nifnado assets.mjs', image: 'atlas.png', size: { w: ATLAS_W, h: ATLAS_H }, scale: '1' } };
  for (const f of packed) {
    for (let y = 0; y < f.h; y++)
      for (let x = 0; x < f.w; x++) {
        const s = ((f.y0 + y) * FW + f.x0 + x) * 4;
        const d = ((f.ay + y) * ATLAS_W + f.ax + x) * 4;
        for (let c = 0; c < 4; c++) atlas[d + c] = f.px[s + c];
      }
    json.frames[f.name] = {
      frame: { x: f.ax, y: f.ay, w: f.w, h: f.h },
      rotated: false,
      trimmed: true,
      spriteSourceSize: { x: f.x0, y: f.y0, w: f.w, h: f.h },
      sourceSize: { w: FW, h: FH },
      // origin = feet centre (anchor sits at FW/2, FH - footPad)
      pivot: { x: 0.5, y: (FH - footPad) / FH },
    };
  }
  const outDir = path.join(OUT, id);
  fs.mkdirSync(outDir, { recursive: true });
  const raw = { raw: { width: ATLAS_W, height: ATLAS_H, channels: 4 } };
  await sharp(atlas, raw).png({ palette: true, colours: 256, effort: 10 }).toFile(path.join(outDir, 'atlas.png'));
  await sharp(atlas, raw).webp({ lossless: true }).toFile(path.join(outDir, 'atlas.webp'));
  fs.writeFileSync(path.join(outDir, 'atlas.json'), JSON.stringify(json));

  // previews x4 (nearest): contact sheet with a baseline guide, for checking alignment
  fs.mkdirSync(path.join(PREVIEW, id), { recursive: true });
  const cols = Math.min(6, frames.length);
  const rows = Math.ceil(frames.length / cols);
  const sheet = Buffer.alloc(cols * FW * rows * FH * 4);
  const SW = cols * FW;
  frames.forEach((f, k) => {
    const ox = (k % cols) * FW, oy = Math.floor(k / cols) * FH;
    for (let y = 0; y < FH; y++)
      for (let x = 0; x < FW; x++) {
        const d = ((oy + y) * SW + ox + x) * 4;
        const s = (y * FW + x) * 4;
        const guide = y === FH - footPad || x === FW / 2;
        const checker = ((x >> 3) + (y >> 3)) % 2 ? 60 : 72;
        if (f.px[s + 3]) for (let c = 0; c < 4; c++) sheet[d + c] = f.px[s + c];
        else {
          sheet[d] = guide ? 255 : checker;
          sheet[d + 1] = guide ? 60 : checker;
          sheet[d + 2] = guide ? 60 : checker + 10;
          sheet[d + 3] = 255;
        }
      }
  });
  const up = CFG.previewUpscale;
  await sharp(sheet, { raw: { width: SW, height: rows * FH, channels: 4 } })
    .resize(SW * up, rows * FH * up, { kernel: 'nearest' })
    .png()
    .toFile(path.join(PREVIEW, id, `preview_x${up}.png`));
  for (const f of frames) {
    await sharp(Buffer.from(f.px), { raw: { width: FW, height: FH, channels: 4 } })
      .resize(FW * up, FH * up, { kernel: 'nearest' })
      .png()
      .toFile(path.join(PREVIEW, id, `${f.name}_x${up}.png`));
  }

  // per-frame geometry (art px, relative to the feet anchor; x forward, y negative = up), used by
  // `npm run calibrate` to fit hitboxes to the drawn arm / leg
  const metrics = {};
  const tipDepth = CFG.tipDepthPx ?? 8;
  const AX = FW / 2, AY = FH - footPad;
  for (const f of frames) {
    let x0 = FW, x1 = -1, y0 = FH, y1 = -1;
    for (let y = 0; y < FH; y++)
      for (let x = 0; x < FW; x++)
        if (f.px[(y * FW + x) * 4 + 3]) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
    let ty0 = FH, ty1 = -1, tx0 = FW;
    for (let y = 0; y < FH; y++)
      for (let x = x1 - tipDepth + 1; x <= x1; x++)
        if (x >= 0 && f.px[(y * FW + x) * 4 + 3]) {
          if (y < ty0) ty0 = y;
          if (y > ty1) ty1 = y;
          if (x < tx0) tx0 = x;
        }
    metrics[f.name] = {
      box: [x0 - AX, y0 - AY, x1 + 1 - AX, y1 + 1 - AY],
      tip: [tx0 - AX, ty0 - AY, x1 + 1 - AX, ty1 + 1 - AY],
    };
  }

  // anims: idle_01..idle_04 -> idle: [...]
  const anims = {};
  for (const n of names) {
    const m = n.match(/^(.*)_(\d\d)$/);
    if (m) (anims[m[1]] ??= []).push(n);
  }
  // missing animations borrow the closest available pose until the real frames arrive
  const borrowed = {};
  const resolve = (anim, seen = new Set()) => {
    if (anims[anim]) return anim;
    if (seen.has(anim)) return null;
    seen.add(anim);
    for (const alt of POSES.fallback?.[anim] ?? []) {
      const r = resolve(alt, seen);
      if (r) return r;
    }
    return null;
  };
  for (const anim of Object.keys(POSES.anims)) {
    if (anims[anim]) continue;
    const src = resolve(anim);
    borrowed[anim] = src ?? refName;
  }
  for (const [anim, src] of Object.entries(borrowed)) anims[anim] = src === refName ? [refName] : [...anims[src]];
  console.log(`${id}: ${frames.length} פריימים · סקייל ${scale.toFixed(3)} · ${palette.length} צבעים · אטלס ${ATLAS_W}×${ATLAS_H}`);
  if (Object.keys(borrowed).length)
    console.log(`  אנימציות שחסרות ומשתמשות בפוזה הקרובה: ${Object.entries(borrowed).map(([a, s]) => `${a}←${s}`).join(', ')}`);
  return { frames: names, anims, borrowed, portrait, metrics, scale: 230 / CFG.fighterHeight };
}

async function build() {
  const manifest = { version: 1, chars: {} };
  const built = [];
  for (const id of only.length ? only : POSES.ids) {
    if (!fs.existsSync(path.join(SRC, id))) continue;
    const r = await buildChar(id);
    if (r) {
      manifest.chars[id] = r;
      built.push(id);
    }
  }
  fs.mkdirSync(OUT, { recursive: true });
  // keep fighters that weren't rebuilt this time
  const mf = path.join(OUT, 'manifest.json');
  if (only.length && fs.existsSync(mf)) {
    const old = JSON.parse(fs.readFileSync(mf, 'utf8'));
    manifest.chars = { ...old.chars, ...manifest.chars };
  }
  fs.writeFileSync(mf, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`\nmanifest: ${Object.keys(manifest.chars).join(', ') || '(ריק)'}`);
  // fit hitboxes to the new sprites (skipped when testing on scratch folders)
  if (!process.env.NF_ASSETS_OUT && built.length) {
    const { calibrate } = await import('./calibrate.mjs');
    calibrate(built);
  }
}

if (cmd === 'check') await check();
else if (cmd === 'build') await build();
else console.log('usage: node scripts/assets.mjs check|build [ids...] [--repalette]');
