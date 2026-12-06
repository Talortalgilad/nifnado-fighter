import Phaser from 'phaser';
import pixel from '../data/pixel.json';
import { RES } from '../core/display';

export interface PixelTextStyle {
  /** font size in logical units (1280x720); rendered at size*RES art pixels */
  size: number;
  color?: string;
  stroke?: string;
  /** outline thickness in art pixels */
  strokePx?: number;
  shadow?: string | null;
  align?: 'left' | 'center' | 'right';
  font?: string;
  bold?: boolean;
  lineGap?: number;
  background?: string;
  padding?: number;
}

let uid = 0;
const HEB = /[֐-׿]/;
const LTR_STRONG = /[A-Za-z0-9]/;

/**
 * Text drawn directly on the pixel grid: rendered with the system font at the art-pixel size,
 * thresholded to hard 1-bit edges, then given a pixel outline and drop shadow. The browser's
 * bidi handling keeps Hebrew correct; direction is set explicitly (never inherited).
 */
export class PixelText extends Phaser.GameObjects.Image {
  private tex: Phaser.Textures.CanvasTexture;
  private str = '\u0000';
  private readonly style: Required<Omit<PixelTextStyle, 'background'>> & { background?: string };

  constructor(scene: Phaser.Scene, x: number, y: number, text: string, style: PixelTextStyle) {
    const key = `ptext-${uid++}`;
    const tex = scene.textures.createCanvas(key, 2, 2)!;
    super(scene, x, y, key);
    this.tex = tex;
    this.style = {
      color: '#ffffff',
      stroke: '#000000',
      strokePx: 1,
      shadow: '#00000099',
      align: 'center',
      font: "'Arial', sans-serif",
      bold: true,
      lineGap: 0.15,
      padding: 0,
      ...style,
    };
    this.setScale(1 / RES);
    scene.add.existing(this);
    this.setText(text);
    this.once('destroy', () => scene.textures.remove(key));
  }

  get text(): string {
    return this.str;
  }

  setText(text: string): this {
    if (text === this.str) return this;
    this.str = text;
    this.render();
    return this;
  }

  setColor(color: string): this {
    this.style.color = color;
    this.render();
    return this;
  }

  private render(): void {
    const st = this.style;
    const px = Math.max(pixel.minTextPx, Math.round(st.size * RES));
    const lines = this.str.split('\n');
    const pad = st.strokePx + 1 + st.padding;
    const lineH = Math.round(px * (1 + st.lineGap));
    const font = `${st.bold ? 'bold ' : ''}${px}px ${st.font}`;

    // pass 1: measure + draw white glyphs on a scratch canvas
    const scratch = document.createElement('canvas');
    const sctx = scratch.getContext('2d', { willReadFrequently: true })!;
    sctx.font = font;
    // mixed-direction runs and font fallback can render slightly wider than measured: add slack
    const widths = lines.map((l) => Math.ceil(sctx.measureText(l).width + (/[\u0590-\u05FF]/.test(l) && /[A-Za-z0-9]/.test(l) ? px * 0.6 : 0)));
    const w = Math.max(1, ...widths) + pad * 2 + 1;
    const h = lines.length * lineH + pad * 2 + 1;
    scratch.width = w;
    scratch.height = h;
    sctx.font = font;
    sctx.textBaseline = 'top';
    sctx.fillStyle = '#fff';
    lines.forEach((l, i) => {
      const firstStrong = l.match(/[֐-׿A-Za-z0-9]/)?.[0] ?? '';
      sctx.direction = HEB.test(firstStrong) && !LTR_STRONG.test(firstStrong) ? 'rtl' : 'ltr';
      const lw = widths[i];
      const x = st.align === 'left' ? pad : st.align === 'right' ? w - pad - 1 - lw : Math.round((w - 1 - lw) / 2);
      sctx.textAlign = 'left'; // 'left' is absolute (unlike 'start'), whatever the direction
      sctx.fillText(l, x, pad + Math.round(px * 0.08) + i * lineH);
    });
    const src = sctx.getImageData(0, 0, w, h).data;
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) mask[i] = src[i * 4 + 3] > 110 ? 1 : 0;

    // pass 2: compose shadow, outline and fill as solid pixels
    this.tex.setSize(w, h);
    const ctx = this.tex.getContext();
    ctx.clearRect(0, 0, w, h);
    const out = ctx.createImageData(w, h);
    const put = (i: number, c: number[]) => {
      out.data[i * 4] = c[0];
      out.data[i * 4 + 1] = c[1];
      out.data[i * 4 + 2] = c[2];
      out.data[i * 4 + 3] = c[3];
    };
    const rgba = (s: string) => {
      const c = Phaser.Display.Color.HexStringToColor(s.slice(0, 7));
      const a = s.length > 7 ? parseInt(s.slice(7, 9), 16) : 255;
      return [c.red, c.green, c.blue, a];
    };
    const fill = rgba(st.color);
    const stroke = rgba(st.stroke);
    const shadow = st.shadow ? rgba(st.shadow) : null;
    if (st.background) {
      const bg = rgba(st.background);
      for (let i = 0; i < w * h; i++) put(i, bg);
    }
    const near = (x: number, y: number, r: number) => {
      for (let dy = -r; dy <= r; dy++)
        for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < w && yy < h && mask[yy * w + xx]) return true;
        }
      return false;
    };
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (mask[i]) put(i, fill);
        else if (st.strokePx > 0 && near(x, y, st.strokePx)) put(i, stroke);
        else if (shadow && x > 0 && y > 0 && near(x - 1, y - 1, st.strokePx)) put(i, shadow);
      }
    ctx.putImageData(out, 0, 0);
    this.tex.refresh();
    this.setTexture(this.tex.key);
    this.setSizeToFrame();
  }
}

export function ptext(scene: Phaser.Scene, x: number, y: number, text: string, style: PixelTextStyle): PixelText {
  return new PixelText(scene, x, y, text, style);
}
