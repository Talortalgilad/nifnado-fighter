import Phaser from 'phaser';
import { H, RES, W } from '../core/display';
import { PixelText, ptext } from '../ui/PixelText';
import { CHARS } from '../fight/config';
import type { FightMode } from './FightScene';

const ROSTER = ['yoni', 'tal'];

export class MenuScene extends Phaser.Scene {
  private p1 = 0;
  private p2 = 1;
  private sel = 0;
  private items: { bg: Phaser.GameObjects.Rectangle; mode: FightMode }[] = [];
  /** the join link (?room=CODE) is used once, on the first visit to the menu */
  private static roomChecked = false;
  private pick: PixelText[] = [];

  constructor() {
    super('menu');
  }

  create(): void {
    if (!MenuScene.roomChecked) {
      MenuScene.roomChecked = true;
      const url = new URL(location.href);
      const room = url.searchParams.get('room');
      if (room) {
        url.searchParams.delete('room');
        history.replaceState(null, '', url.toString());
        this.scene.start('online', { join: room.toUpperCase().replace(/[^A-Z0-9]/g, '') });
        return;
      }
    }
    this.items = [];
    this.pick = [];
    this.cameras.main.setZoom(RES).centerOn(W / 2, H / 2);
    const g = this.add.graphics();
    g.fillGradientStyle(0x1a0f38, 0x1a0f38, 0x5a1f3c, 0x5a1f3c, 1).fillRect(0, 0, W, H);
    for (let i = 0; i < 18; i++) g.fillStyle(0xffffff, 0.04).fillRect(0, i * 40, W, 2);

    const title = ptext(this, W / 2, 120, 'NIFNADO FIGHTER', { size: 88, color: '#ffd23a', stroke: '#7a1e00', strokePx: 3, font: "'Arial Black', 'Arial', sans-serif" }).setOrigin(0.5);
    ptext(this, W / 2, 200, 'ניפנדו פייטר', { size: 50, strokePx: 2 }).setOrigin(0.5);
    this.tweens.add({ targets: title, y: 114, yoyo: true, repeat: -1, duration: 900, ease: 'Stepped', easeParams: [4] });
    ptext(this, W / 2, 252, 'שלב 1 · מנוע הקרב', { size: 22, color: '#c9b8ff', strokePx: 0 }).setOrigin(0.5);

    // fighter pick (stage 3 brings the real select screen)
    const mk = (i: 0 | 1, x: number) => {
      const t = ptext(this, x, 320, ' ', { size: 28, background: '#00000088', padding: 4, strokePx: 0 })
        .setOrigin(0.5)
        .setInteractive({ useHandCursor: true });
      t.on('pointerdown', () => this.swap(i));
      this.pick[i] = t;
    };
    mk(0, W / 2 - 230);
    mk(1, W / 2 + 230);
    ptext(this, W / 2, 320, 'VS', { size: 44, color: '#ff5a4f', strokePx: 2 }).setOrigin(0.5);
    ptext(this, W / 2, 366, 'לחצו על שם כדי להחליף לוחם', { size: 20, color: '#ffffffaa', strokePx: 0 }).setOrigin(0.5);
    this.refreshPick();

    const entries: { label: string; mode: FightMode }[] = [
      { label: 'אימון', mode: 'training' },
      { label: 'קרב מול בוט', mode: 'bot' },
      { label: '2 שחקנים (מקלדת)', mode: 'versus' },
      { label: 'קרב אונליין', mode: 'online' },
    ];
    entries.forEach((e, i) => {
      const y = 410 + i * 66;
      const bg = this.add.rectangle(W / 2, y, 420, 58, 0x2a1d4a, 0.9).setStrokeStyle(3, 0xffd23a, 0.8).setInteractive({ useHandCursor: true });
      ptext(this, W / 2, y, e.label, { size: 32 }).setOrigin(0.5);
      bg.on('pointerover', () => this.select(i));
      bg.on('pointerdown', () => this.go(e.mode));
      this.items.push({ bg, mode: e.mode });
    });
    this.select(0);

    ptext(this, W / 2, H - 30, 'שחקן 1: WASD · אגרוף U/I · בעיטה J/K · מיוחד L · סופר O      שחקן 2: חצים · Num4/5 · Num1/2 · Num3 · Num6', { size: 20, color: '#ffffffaa', strokePx: 0 })
      .setOrigin(0.5);

    const kb = this.input.keyboard;
    kb?.on('keydown', (e: KeyboardEvent) => {
      if (['ArrowUp', 'KeyW'].includes(e.code)) this.select((this.sel + this.items.length - 1) % this.items.length);
      else if (['ArrowDown', 'KeyS'].includes(e.code)) this.select((this.sel + 1) % this.items.length);
      else if (['Enter', 'Space', 'KeyU'].includes(e.code)) this.go(this.items[this.sel].mode);
    });
    this.events.once('shutdown', () => kb?.removeAllListeners());
  }

  private swap(i: 0 | 1): void {
    if (i === 0) this.p1 = (this.p1 + 1) % ROSTER.length;
    else this.p2 = (this.p2 + 1) % ROSTER.length;
    this.refreshPick();
  }

  private refreshPick(): void {
    const c1 = CHARS[ROSTER[this.p1]];
    const c2 = CHARS[ROSTER[this.p2]];
    this.pick[0].setText(`שחקן 1: ${c1.nameHe} "${c1.nickname}"`);
    this.pick[1].setText(`שחקן 2: ${c2.nameHe} "${c2.nickname}"`);
  }

  private select(i: number): void {
    this.sel = i;
    this.items.forEach((it, j) => it.bg.setFillStyle(j === i ? 0x5a3a9a : 0x2a1d4a, 0.9));
  }

  private go(mode: FightMode): void {
    tryFullscreen(this);
    if (mode === 'online') {
      this.scene.start('online');
      return;
    }
    this.scene.start('fight', { mode, p1: ROSTER[this.p1], p2: ROSTER[this.p2] });
  }
}

/** On phones: go fullscreen and lock landscape (must run inside a user gesture). */
function tryFullscreen(scene: Phaser.Scene): void {
  const touch = scene.sys.game.device.input.touch || navigator.maxTouchPoints > 0;
  if (!touch || scene.scale.isFullscreen) return;
  try {
    scene.scale.startFullscreen();
    const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    o.lock?.('landscape').catch(() => undefined);
  } catch {
    /* iOS Safari has no fullscreen API for canvases; the PWA install covers it */
  }
}
