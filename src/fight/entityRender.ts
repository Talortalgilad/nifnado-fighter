import Phaser from 'phaser';
import { FLOOR_Y, WORLD_PER_PX } from '../core/display';
import { zoneSpan, type Entity } from './entities';

/**
 * Pixel-art drawing of projectiles, falling objects, zones and planes. Textures are drawn in code
 * at art-pixel resolution (1 texel = 1 screen pixel at the fight zoom) until Gemini art replaces
 * them: a texture loaded under the same key (fx-crate, fx-plane...) wins over the drawn one.
 */
type Painter = (px: (x: number, y: number, c: string) => void, ctx: CanvasRenderingContext2D) => void;

const SIZES: Record<string, [number, number]> = {
  question: [44, 52],
  crate: [62, 62],
  part: [22, 22],
  plane: [176, 56],
};

function paint(scene: Phaser.Scene, key: string, w: number, h: number, draw: Painter): void {
  if (scene.textures.exists(key)) return;
  const tex = scene.textures.createCanvas(key, w, h)!;
  const ctx = tex.getContext();
  ctx.imageSmoothingEnabled = false;
  const px = (x: number, y: number, c: string) => {
    ctx.fillStyle = c;
    ctx.fillRect(Math.round(x), Math.round(y), 1, 1);
  };
  draw(px, ctx);
  tex.refresh();
}

/** Text drawn through a 1-bit mask so the edges stay hard. */
function maskText(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, size: number, fill: string, outline?: string): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const t = tmp.getContext('2d')!;
  t.font = `900 ${size}px 'Arial Black', Arial, sans-serif`;
  t.textAlign = 'center';
  t.textBaseline = 'middle';
  t.fillStyle = '#fff';
  t.fillText(text, cx, cy);
  const m = t.getImageData(0, 0, w, h).data;
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && m[(y * w + x) * 4 + 3] > 110;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (on(x, y)) {
        ctx.fillStyle = fill;
        ctx.fillRect(x, y, 1, 1);
      } else if (outline && (on(x - 1, y) || on(x + 1, y) || on(x, y - 1) || on(x, y + 1) || on(x - 1, y - 1) || on(x + 1, y + 1))) {
        ctx.fillStyle = outline;
        ctx.fillRect(x, y, 1, 1);
      }
    }
}

export function makeEntityTextures(scene: Phaser.Scene): void {
  // giant glowing question mark ("תוכיח!")
  paint(scene, 'fx-question', ...SIZES.question, (_px, ctx) => {
    maskText(ctx, '?', 22, 28, 50, '#ffe14d', '#5a2a00');
    // inner highlight: the top-left lit pixels get brighter
    const img = ctx.getImageData(0, 0, 44, 52);
    for (let y = 0; y < 52; y++)
      for (let x = 0; x < 44; x++) {
        const i = (y * 44 + x) * 4;
        const lit = img.data[i] === 0xff && img.data[i + 1] === 0xe1;
        const edge = x > 0 && y > 0 && img.data[((y - 1) * 44 + x - 1) * 4 + 1] !== 0xe1;
        if (lit && edge) img.data.set([255, 252, 214, 255], i);
      }
    ctx.putImageData(img, 0, 0);
  });

  // AOG crate
  paint(scene, 'fx-crate', ...SIZES.crate, (px, ctx) => {
    const W = 62;
    ctx.fillStyle = '#3b230f';
    ctx.fillRect(0, 0, W, W);
    ctx.fillStyle = '#a8743f';
    ctx.fillRect(2, 2, W - 4, W - 4);
    // planks
    for (let y = 2; y < W - 2; y += 10) {
      ctx.fillStyle = '#c08a50';
      ctx.fillRect(2, y, W - 4, 1);
      ctx.fillStyle = '#7d5128';
      ctx.fillRect(2, y + 8, W - 4, 1);
    }
    // frame + diagonal brace
    ctx.fillStyle = '#6b4422';
    ctx.fillRect(2, 2, W - 4, 5);
    ctx.fillRect(2, W - 7, W - 4, 5);
    ctx.fillRect(2, 2, 5, W - 4);
    ctx.fillRect(W - 7, 2, 5, W - 4);
    for (let i = 0; i < W - 14; i++) {
      px(7 + i, W - 8 - i, '#6b4422');
      px(8 + i, W - 8 - i, '#6b4422');
      px(9 + i, W - 8 - i, '#8a5a2e');
    }
    // metal corners
    for (const [x, y] of [[2, 2], [W - 8, 2], [2, W - 8], [W - 8, W - 8]]) {
      ctx.fillStyle = '#9aa3ab';
      ctx.fillRect(x, y, 6, 6);
      px(x + 2, y + 2, '#55606a');
    }
    // stamp
    ctx.fillStyle = '#f2e6c8';
    ctx.fillRect(12, 22, 38, 18);
    maskText(ctx, 'AOG', 31, 31, 15, '#c8323a');
  });

  // a spare part (gear)
  paint(scene, 'fx-part', ...SIZES.part, (px) => {
    const c = 10.5;
    for (let y = 0; y < 22; y++)
      for (let x = 0; x < 22; x++) {
        const dx = x - c, dy = y - c;
        const r = Math.hypot(dx, dy);
        const a = Math.atan2(dy, dx);
        const tooth = Math.cos(a * 8) > 0.35;
        const R = tooth ? 10.5 : 8;
        if (r > R || r < 3) continue;
        const edge = r > R - 1.2 || r < 4.2;
        px(x, y, edge ? '#2b3036' : dx + dy < 0 ? '#d3dae0' : '#8e99a3');
      }
  });

  // cargo plane, side view, nose to the right
  paint(scene, 'fx-plane', ...SIZES.plane, (px, ctx) => {
    const W = 176;
    const body = (x: number, y: number) => {
      // fuselage: long capsule
      const cy = 28, rx = 74, ry = 11;
      const nx = (x - 92) / rx;
      const ny = (y - cy) / ry;
      return nx * nx * (nx > 0 ? 1 : 0.55) + ny * ny <= 1 || (x > 18 && x < 92 && Math.abs(y - cy) <= ry - (92 - x) * 0.06);
    };
    // tail fin
    for (let y = 4; y < 22; y++)
      for (let x = 10; x < 40; x++) if (x - 10 > (22 - y) * 0.9 && x < 38 - (22 - y) * 0.3) px(x, y, '#2c5aa0');
    for (let y = 0; y < 56; y++)
      for (let x = 0; x < W; x++) if (body(x, y)) px(x, y, y < 24 ? '#f4f7fa' : y < 33 ? '#dfe5eb' : '#b8c2cc');
    // outline
    const img = ctx.getImageData(0, 0, W, 56);
    const solid = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < 56 && img.data[(y * W + x) * 4 + 3] > 0;
    for (let y = 0; y < 56; y++)
      for (let x = 0; x < W; x++) if (!solid(x, y) && (solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1))) px(x, y, '#1d2733');
    // stripe, windows, cockpit
    for (let x = 24; x < 160; x++) px(x, 30, '#2c5aa0'), px(x, 31, '#2c5aa0');
    for (let x = 52; x < 150; x += 7) ctx.fillStyle = '#29425f', ctx.fillRect(x, 24, 3, 3);
    ctx.fillStyle = '#29425f';
    ctx.fillRect(156, 21, 8, 4);
    // wing + engine
    for (let y = 33; y < 50; y++)
      for (let x = 70; x < 122; x++) if (x - 70 > (y - 33) * 1.6 && x < 122 - (y - 33) * 0.4) px(x, y, y === 33 ? '#55606a' : '#7b8792');
    ctx.fillStyle = '#4a5560';
    ctx.fillRect(96, 38, 16, 7);
    ctx.fillStyle = '#1d2733';
    ctx.fillRect(112, 39, 2, 5);
    maskText(ctx, 'NIFNADO AIR', 100, 17, 7, '#2c5aa0');
  });
}

/** Draws every live entity of the sim each frame. */
export class EntityView {
  private imgs = new Map<number, Phaser.GameObjects.Image>();
  private g: Phaser.GameObjects.Graphics;
  private tick = 0;

  constructor(private scene: Phaser.Scene) {
    makeEntityTextures(scene);
    this.g = scene.add.graphics().setDepth(8);
  }

  render(entities: Entity[]): void {
    this.tick++;
    const g = this.g;
    g.clear();
    const seen = new Set<number>();
    const k = WORLD_PER_PX;
    const snap = (v: number) => Math.round(v / k) * k;
    for (const e of entities) {
      if (e.done) continue;
      if (e.kind === 'zone') {
        // paper scroll unrolled along the floor, the roll at its leading end
        const [a, b] = zoneSpan(e);
        const y = FLOOR_Y - 2 * k;
        g.fillStyle(0x4a3b2a, 0.5).fillRect(snap(a), snap(y + 3 * k), snap(b - a), 2 * k);
        g.fillStyle(0xf3ead2, 1).fillRect(snap(a), snap(y - 4 * k), snap(b - a), 6 * k);
        g.fillStyle(0xb9ab88, 1);
        for (let x = a + 6 * k; x < b - 6 * k; x += 9 * k) g.fillRect(snap(x), snap(y - 2 * k), 5 * k, k);
        const roll = e.facing > 0 ? b : a;
        g.fillStyle(0xe6dab8, 1).fillRect(snap(roll - 4 * k), snap(y - 7 * k), 8 * k, 9 * k);
        g.fillStyle(0xc9b98f, 1).fillRect(snap(roll - 4 * k), snap(y - 7 * k), 8 * k, 2 * k);
        g.fillStyle(0x7d6a48, 1).fillRect(snap(roll - k), snap(y - 4 * k), 2 * k, 2 * k);
        continue;
      }
      seen.add(e.id);
      let img = this.imgs.get(e.id);
      if (!img) {
        img = this.scene.add.image(0, 0, `fx-${e.sprite}`).setScale(k).setDepth(e.kind === 'plane' ? 7 : 15);
        this.imgs.set(e.id, img);
      }
      img.setPosition(snap(e.x), snap(FLOOR_Y + e.y));
      img.setFlipX(e.facing < 0);
      if (e.kind === 'projectile') {
        // glow flicker
        if (this.tick % 6 < 3) img.setTint(0xfff6c0);
        else img.clearTint();
        g.fillStyle(0xffe14d, 0.18).fillCircle(snap(e.x), snap(FLOOR_Y + e.y), 34 * k);
      }
      if (e.kind === 'faller' && e.landedAt < 0) {
        // shadow growing on the floor where it will land
        const h = Math.min(1, Math.max(0, 1 + (e.y + e.h / 2) / 700));
        g.fillStyle(0x000000, 0.15 + 0.3 * h).fillEllipse(snap(e.x), FLOOR_Y + 4, e.w * (0.4 + 0.6 * h), 10 + 6 * h);
      }
      if (e.kind === 'faller' && e.landedAt >= 0 && e.linger - (e.t - e.landedAt) < 10) img.setAlpha(this.tick % 4 < 2 ? 0.4 : 1);
    }
    for (const [id, img] of this.imgs)
      if (!seen.has(id)) {
        img.destroy();
        this.imgs.delete(id);
      }
  }

  destroy(): void {
    for (const img of this.imgs.values()) img.destroy();
    this.imgs.clear();
    this.g.destroy();
  }
}
