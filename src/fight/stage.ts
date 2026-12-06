import Phaser from 'phaser';
import { FLOOR_Y, WORLD_PER_PX } from '../core/display';
import livingRoom from '../data/stages/living-room.json';
import { FIGHT } from './config';

export interface StageLayer {
  key: string;
  scroll: number;
  widthPx: number;
  heightPx: number;
  /** art px of the layer's bottom edge above the floor line (negative = below) */
  bottomPx: number;
}
export interface CrowdMember {
  x: number;
  shirt: string;
  skin: string;
  hair: string | null;
  beard?: boolean;
}
export interface StageData {
  id: string;
  nameHe: string;
  layers: StageLayer[];
  crowd: CrowdMember[];
  crowdSeatPx: number;
}

export const STAGES: Record<string, StageData> = { 'living-room': livingRoom as StageData };

// ------------------------------------------------------------------ pixel painting helpers

type Ctx = CanvasRenderingContext2D;
const rect = (c: Ctx, x: number, y: number, w: number, h: number, col: string) => {
  c.fillStyle = col;
  c.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
};
/** deterministic hash noise 0..1 */
const hash = (x: number, y: number) => {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};

function canvasTexture(scene: Phaser.Scene, key: string, w: number, h: number, draw: (c: Ctx) => void): void {
  if (scene.textures.exists(key)) return;
  const tex = scene.textures.createCanvas(key, w, h)!;
  const c = tex.getContext();
  c.imageSmoothingEnabled = false;
  draw(c);
  tex.refresh();
}

/** Warm lamp light: brighten pixels in 3 hard bands around (lx, ly) — keeps the palette flat. */
function lampLight(c: Ctx, lx: number, ly: number, r: number): void {
  const { width: w, height: h } = c.canvas;
  const img = c.getImageData(0, 0, w, h);
  const d = img.data;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (!d[i + 3]) continue;
      const dist = Math.hypot(x - lx, (y - ly) * 1.15) + (hash(x, y) - 0.5) * 10; // dithered band edges
      const band = dist < r * 0.33 ? 3 : dist < r * 0.66 ? 2 : dist < r ? 1 : 0;
      if (!band) continue;
      const k = 1 + band * 0.12;
      d[i] = Math.min(255, d[i] * k + band * 10);
      d[i + 1] = Math.min(255, d[i + 1] * k + band * 6);
      d[i + 2] = Math.min(255, d[i + 2] * (1 + band * 0.04));
    }
  c.putImageData(img, 0, 0);
}

// ------------------------------------------------------------------ living room (placeholder art)

const WINDOWS = [
  [-300, 70, 170, 190],
  [130, 70, 170, 190],
]; // [x from layer centre, bottom px above layer bottom, w, h]

function paintFar(c: Ctx, w: number, h: number): void {
  // night sky in hard bands
  const bands = ['#120f2a', '#17143a', '#1e1a4a', '#28225a', '#352a66'];
  bands.forEach((col, i) => rect(c, 0, (h * i) / bands.length, w, h / bands.length + 1, col));
  for (let i = 0; i < 90; i++) {
    const x = Math.floor(hash(i, 1) * w);
    const y = Math.floor(hash(i, 2) * h * 0.6);
    rect(c, x, y, 1, 1, hash(i, 3) > 0.7 ? '#fff6c8' : '#9a96c8');
  }
  // moon
  for (let y = -9; y <= 9; y++) for (let x = -9; x <= 9; x++) if (x * x + y * y <= 81 && (x + 4) ** 2 + (y - 2) ** 2 > 50) rect(c, w * 0.62 + x, 40 + y, 1, 1, '#fff1c0');
  // city skyline with lit windows
  let x = 0;
  let i = 0;
  while (x < w) {
    const bw = 22 + Math.floor(hash(i, 7) * 34);
    const bh = 40 + Math.floor(hash(i, 8) * 110);
    const top = h - bh;
    rect(c, x, top, bw, bh, i % 2 ? '#0d0b1f' : '#13102a');
    for (let wy = top + 5; wy < h - 6; wy += 7)
      for (let wx = x + 3; wx < x + bw - 3; wx += 5) if (hash(wx, wy) > 0.62) rect(c, wx, wy, 2, 3, hash(wy, wx) > 0.3 ? '#ffd27a' : '#8ab4ff');
    x += bw + 2;
    i++;
  }
}

function paintMid(c: Ctx, w: number, h: number): void {
  const cx = w / 2;
  // wall + subtle vertical wallpaper stripes
  rect(c, 0, 0, w, h, '#5b4a50');
  for (let x = 0; x < w; x += 12) rect(c, x, 0, 4, h, '#574649');
  // ceiling shadow and baseboard
  rect(c, 0, 0, w, 10, '#3d3036');
  rect(c, 0, h - 12, w, 12, '#3a2a26');
  rect(c, 0, h - 14, w, 2, '#6e5446');
  // windows (holes: the far layer shows through)
  for (const [wx, wb, ww, wh] of WINDOWS) {
    const x0 = cx + wx;
    const y0 = h - wb - wh;
    rect(c, x0 - 6, y0 - 6, ww + 12, wh + 12, '#2e211c');
    rect(c, x0 - 4, y0 - 4, ww + 8, wh + 8, '#6b4c3a');
    c.clearRect(x0, y0, ww, wh);
    rect(c, x0 + ww / 2 - 2, y0, 4, wh, '#6b4c3a');
    rect(c, x0, y0 + wh * 0.45, ww, 4, '#6b4c3a');
    rect(c, x0 - 10, y0 + wh + 4, ww + 20, 5, '#7d5a44'); // sill
    // curtains
    for (const side of [-1, 1]) {
      const kx = side < 0 ? x0 - 26 : x0 + ww + 4;
      for (let y = y0 - 14; y < y0 + wh + 30; y++) {
        const sway = Math.round(Math.sin(y / 9) * 2);
        rect(c, kx + sway, y, 22, 1, '#8a3540');
        rect(c, kx + sway + (side < 0 ? 16 : 2), y, 4, 1, '#6a2731');
        rect(c, kx + sway + 8, y, 2, 1, '#a24450');
      }
    }
    rect(c, x0 - 34, y0 - 18, ww + 68, 4, '#2e211c'); // rod
  }
  // picture frames
  rect(c, cx - 60, 60, 46, 34, '#2e211c');
  rect(c, cx - 57, 63, 40, 28, '#3f6d7a');
  rect(c, cx - 57, 80, 40, 11, '#4b7a43');
  rect(c, cx + 20, 52, 30, 40, '#2e211c');
  rect(c, cx + 23, 55, 24, 34, '#c9a46a');
  rect(c, cx + 30, 62, 10, 12, '#7a4a2e');

  // floor lamp (left of the sofa)
  const lx = cx - 250;
  rect(c, lx - 1, h - 150, 3, 140, '#2a2320');
  rect(c, lx - 10, h - 14, 22, 4, '#2a2320');
  for (let y = 0; y < 24; y++) rect(c, lx - 10 - y * 0.35, h - 176 + y, 22 + y * 0.7, 1, y < 3 ? '#fff0b0' : '#f2c46a');

  // sofa
  const sw = 380;
  const sx = cx - sw / 2;
  const base = h - 12;
  rect(c, sx, base - 98, sw, 60, '#5e636d'); // back
  rect(c, sx, base - 98, sw, 4, '#767c87');
  for (let i = 1; i < 3; i++) rect(c, sx + (sw / 3) * i - 1, base - 92, 2, 50, '#4b4f58');
  rect(c, sx - 10, base - 52, sw + 20, 34, '#6d737e'); // seat
  rect(c, sx - 10, base - 52, sw + 20, 4, '#868c97');
  rect(c, sx - 28, base - 74, 26, 62, '#585d66'); // arms
  rect(c, sx + sw + 2, base - 74, 26, 62, '#585d66');
  rect(c, sx - 28, base - 74, 26, 4, '#727782');
  rect(c, sx + sw + 2, base - 74, 26, 4, '#727782');
  rect(c, sx - 10, base - 18, sw + 20, 6, '#3c3f46');
  rect(c, sx, base - 12, 6, 12, '#2a2320');
  rect(c, sx + sw - 6, base - 12, 6, 12, '#2a2320');
  // cushions
  rect(c, sx + 14, base - 82, 40, 28, '#b0574a');
  rect(c, sx + sw - 54, base - 82, 40, 28, '#d4a24a');

  // coffee table with soda bottles and snacks
  const tw = 200;
  const tx = cx - tw / 2;
  const ty = base - 10;
  rect(c, tx, ty - 20, tw, 7, '#7a4f2e');
  rect(c, tx, ty - 20, tw, 2, '#9a6a40');
  rect(c, tx + 6, ty - 13, 6, 23, '#5a3820');
  rect(c, tx + tw - 12, ty - 13, 6, 23, '#5a3820');
  const bottles: [number, string, string][] = [
    [18, '#2f7a3a', '#d33'],
    [34, '#7a2020', '#eee'],
    [150, '#c46a18', '#ffd34d'],
    [168, '#2f7a3a', '#d33'],
  ];
  for (const [bx, col, cap] of bottles) {
    rect(c, tx + bx, ty - 44, 9, 24, col);
    rect(c, tx + bx + 2, ty - 50, 5, 6, col);
    rect(c, tx + bx + 2, ty - 52, 5, 2, cap);
    rect(c, tx + bx + 2, ty - 40, 2, 14, '#ffffff55');
    rect(c, tx + bx, ty - 34, 9, 5, '#f1e7d0');
  }
  // snack bowls
  for (const bx of [64, 104]) {
    rect(c, tx + bx, ty - 28, 30, 8, '#d9d0c0');
    for (let i = 0; i < 9; i++) rect(c, tx + bx + 3 + ((i * 7) % 24), ty - 31 - (i % 3), 4, 3, i % 2 ? '#f0b830' : '#e09a20');
  }
  lampLight(c, lx, h - 170, 260);
}

function paintFloor(c: Ctx, w: number, h: number): void {
  rect(c, 0, 0, w, h, '#5a3b2c');
  // planks in perspective rows
  const rows = [0, 6, 13, 22, 33, 47, 64, 84, h];
  rows.forEach((y, r) => {
    if (r === rows.length - 1) return;
    const rh = rows[r + 1] - y;
    rect(c, 0, y, w, rh, r % 2 ? '#5f3f2e' : '#55382a');
    rect(c, 0, y, w, 1, '#3e281d');
    const plank = 40 + r * 14;
    for (let x = (r * 37) % plank; x < w; x += plank) rect(c, x, y + 1, 1, rh - 1, '#3e281d');
    for (let x = 0; x < w; x += 3) if (hash(x, r) > 0.86) rect(c, x, y + 1 + Math.floor(hash(r, x) * (rh - 1)), 2, 1, '#6b4a36');
  });
  // rug in the middle
  const rw = 520;
  const rx = w / 2 - rw / 2;
  rect(c, rx, 8, rw, 40, '#7a2f36');
  rect(c, rx + 4, 11, rw - 8, 34, '#93404a');
  for (let x = rx + 12; x < rx + rw - 12; x += 16) rect(c, x, 26, 8, 4, '#d4a24a');
  rect(c, rx, 8, rw, 2, '#5a1f25');
  rect(c, 0, 0, w, 3, '#2b1b14'); // wall seam shadow
}

/** Placeholder friend sitting on the sofa: two frames (sitting / cheering). */
function paintFriend(scene: Phaser.Scene, key: string, m: CrowdMember): void {
  for (const cheer of [0, 1]) {
    canvasTexture(scene, `${key}-${cheer}`, 30, 52, (c) => {
      const o = cheer ? -3 : 0;
      rect(c, 7, 18 + o, 16, 24, m.shirt); // torso
      rect(c, 7, 18 + o, 16, 1, '#00000033');
      rect(c, 8, 4 + o, 14, 15, m.skin); // head
      if (m.hair) rect(c, 8, 3 + o, 14, 5, m.hair);
      if (m.beard) rect(c, 8, 13 + o, 14, 6, m.hair ?? '#222');
      rect(c, 11, 10 + o, 2, 2, '#1a1010');
      rect(c, 17, 10 + o, 2, 2, '#1a1010');
      if (cheer) {
        rect(c, 2, 2, 5, 18, m.shirt);
        rect(c, 23, 2, 5, 18, m.shirt);
        rect(c, 2, 0, 5, 4, m.skin);
        rect(c, 23, 0, 5, 4, m.skin);
        rect(c, 12, 14 + o, 6, 3, '#5a1a1a'); // open mouth
      } else {
        rect(c, 3, 20, 5, 16, m.shirt);
        rect(c, 22, 20, 5, 16, m.shirt);
        rect(c, 3, 34, 5, 4, m.skin);
        rect(c, 22, 34, 5, 4, m.skin);
      }
      rect(c, 7, 42, 16, 10, '#2b2f3a'); // legs (sitting)
    });
  }
}

// ------------------------------------------------------------------ building the stage

/** layer centre x (world) for a scroll factor, so the layer is centred when the camera is */
function layerX(scene: Phaser.Scene, scroll: number): number {
  const half = scene.cameras.main.width / 2;
  return half + (FIGHT.stage.width / 2 - half) * scroll;
}

export class Stage {
  private crowd: { img: Phaser.GameObjects.Image; key: string; phase: number; hype: number }[] = [];
  private t = 0;

  constructor(
    private scene: Phaser.Scene,
    readonly data: StageData,
  ) {
    const k = WORLD_PER_PX;
    const painters: Record<string, (c: Ctx, w: number, h: number) => void> = { far: paintFar, mid: paintMid, floor: paintFloor };
    data.layers.forEach((L, i) => {
      const key = `stage-${data.id}-${L.key}`;
      canvasTexture(scene, key, L.widthPx, L.heightPx, (c) => painters[L.key]?.(c, L.widthPx, L.heightPx));
      scene.add
        .image(layerX(scene, L.scroll), FLOOR_Y - L.bottomPx * k, key)
        .setOrigin(0.5, 1)
        .setScale(k)
        .setScrollFactor(L.scroll, 1)
        .setDepth(i * 0.1);
    });
    const mid = data.layers.find((l) => l.key === 'mid');
    if (mid) {
      data.crowd.forEach((m, i) => {
        const key = `crowd-${data.id}-${i}`;
        paintFriend(scene, key, m);
        const img = scene.add
          .image(layerX(scene, mid.scroll) + m.x * k, FLOOR_Y - (mid.bottomPx + 12 + data.crowdSeatPx) * k, `${key}-0`)
          .setOrigin(0.5, 1)
          .setScale(k)
          .setScrollFactor(mid.scroll, 1)
          .setDepth(0.15);
        this.crowd.push({ img, key, phase: i * 13, hype: 0 });
      });
    }
  }

  /** friends jump up on big moments */
  cheer(amount: number): void {
    for (const c of this.crowd) c.hype = Math.max(c.hype, amount);
  }

  update(frames: number): void {
    this.t += frames;
    for (const c of this.crowd) {
      c.hype = Math.max(0, c.hype - frames);
      const up = c.hype > 0 ? Math.floor((this.t + c.phase) / 8) % 2 === 0 : Math.floor((this.t + c.phase) / 50) % 9 === 0;
      c.img.setTexture(`${c.key}-${up ? 1 : 0}`);
    }
  }
}
