#!/usr/bin/env node
/**
 * Pixel-art asset pipeline.
 *   npm run assets:check            what is missing / wrong per fighter
 *   npm run assets:build [ids...]   Gemini PNGs -> pixel-art atlases in public/sprites
 *   flags: --repalette (rebuild a fighter's fixed palette)
 *
 * Steps per fighter: background removal (alpha or #00FF00 chroma key + despill),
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
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.png')) : [];
    const have = new Set(files.map((f) => f.replace(/\.png$/, '')));
    const missMin = expected(true).filter((f) => !have.has(f));
    const missFull = expected(false).filter((f) => !have.has(f));
    const status = files.length === 0 ? 'אין תמונות' : missMin.length ? 'חסר בסט המינימלי' : missFull.length ? 'סט מינימלי מלא' : 'סט מלא ✓';
    console.log(`\n${id}: ${files.length} קבצים · ${status}`);
    if (files.length && missMin.length) console.log(`  חסר (מינימלי): ${missMin.join(', ')}`);
    if (files.length && !missMin.length && missFull.length) console.log(`  חסר (מלא): ${missFull.join(', ')}`);
    const known = new Set([...expected(false), 'sheet']);
    for (const f of files) {
      const name = f.replace(/\.png$/, '');
      const meta = await sharp(path.join(dir, f)).metadata();
      const issues = [];
      if (!known.has(name)) issues.push('שם לא מוכר');
      if (meta.width !== 1024 || meta.height !== 1024) issues.push(`גודל ${meta.width}×${meta.height} (צריך 1024×1024)`);
      if (name !== 'sheet' && known.has(name)) {
        const bg = await detectBackground(path.join(dir, f));
        if (bg === 'other') issues.push('רקע לא שקוף ולא ירוק #00FF00');
      }
      if (issues.length) {
        problems++;
        console.log(`  ⚠ ${f}: ${issues.join(' · ')}`);
      }
    }
  }
  console.log(problems ? `\n${problems} קבצים עם בעיות` : '\nאין בעיות בקבצים שקיימים');
}

async function detectBackground(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  let transparent = 0;
  let green = 0;
  let n = 0;
  // sample the border
  for (let x = 0; x < w; x += 4)
    for (const y of [0, 1, h - 2, h - 1]) {
      const i = (y * w + x) * 4;
      n++;
      if (data[i + 3] < 16) transparent++;
      else if (isKey(data[i], data[i + 1], data[i + 2], CFG.chromaKey.dominance)) green++;
    }
  if (transparent / n > 0.6) return 'alpha';
  if (green / n > 0.6) return 'green';
  return 'other';
}

const isKey = (r, g, b, dom) => g >= CFG.chromaKey.minGreen && g - Math.max(r, b) >= dom;

// ------------------------------------------------------------------ build
async function loadClean(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const px = new Uint8ClampedArray(data);
  const bg = await detectBackground(file);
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
    // despill: green fringe next to removed pixels
    for (let p = 0; p < w * h; p++) {
      const i = p * 4;
      if (!px[i + 3]) continue;
      const m = Math.max(px[i], px[i + 2]);
      if (px[i + 1] > m) {
        const edge = [p - 1, p + 1, p - w, p + w].some((q) => q >= 0 && q < w * h && px[q * 4 + 3] === 0);
        if (edge) px[i + 1] = m;
      }
    }
  }
  return { px, w, h };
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

function torsoCenter(img, feet, standH) {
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
  if (!n) return img.w / 2;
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
  const names = [];
  for (const n of expected(false)) {
    if (n === 'victory_art' || n === 'portrait' || !fs.existsSync(path.join(dir, n + '.png'))) continue;
    const meta = await sharp(path.join(dir, n + '.png')).metadata();
    if (meta.width !== 1024 || meta.height !== 1024) {
      console.log(`  ⚠ ${id}/${n}.png: ${meta.width}×${meta.height}, צריך 1024×1024 · מדלג`);
      continue;
    }
    names.push(n);
  }
  if (!names.length) {
    console.log(`${id}: אין תמונות, מדלג`);
    return null;
  }
  const offsets = fs.existsSync(path.join(dir, 'offsets.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'offsets.json'), 'utf8')) : {};
  const refName = names.includes(CFG.referenceFrame) ? CFG.referenceFrame : names[0];

  // reference: one scale for every pose of this fighter
  const ref = await loadClean(path.join(dir, refName + '.png'));
  const rb = bbox(ref);
  const standH = rb.y1 - rb.y0 + 1;
  const scale = CFG.fighterHeight / standH;
  // frame canvas in art px: wide enough for kicks, tall enough for jumps
  const FW = Math.round(CFG.fighterHeight * 1.6);
  const FH = Math.round(CFG.fighterHeight * 1.3);
  const footPad = 2;

  const frames = [];
  for (const name of names) {
    const img = name === refName ? ref : await loadClean(path.join(dir, name + '.png'));
    const b = bbox(img);
    const off = offsets[name] ?? {};
    const ax = torsoCenter(img, b.y1, standH) + (off.dx ?? 0);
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

  // anims: idle_01..idle_04 -> idle: [...]
  const anims = {};
  for (const n of names) {
    const m = n.match(/^(.*)_(\d\d)$/);
    if (m) (anims[m[1]] ??= []).push(n);
  }
  console.log(`${id}: ${frames.length} פריימים · סקייל ${scale.toFixed(3)} · ${palette.length} צבעים · אטלס ${ATLAS_W}×${ATLAS_H}`);
  return { frames: names, anims, scale: 230 / CFG.fighterHeight };
}

async function build() {
  const manifest = { version: 1, chars: {} };
  for (const id of only.length ? only : POSES.ids) {
    if (!fs.existsSync(path.join(SRC, id))) continue;
    const r = await buildChar(id);
    if (r) manifest.chars[id] = r;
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
}

if (cmd === 'check') await check();
else if (cmd === 'build') await build();
else console.log('usage: node scripts/assets.mjs check|build [ids...] [--repalette]');
