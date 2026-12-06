import Phaser from 'phaser';
import { FONT, H, RES, W } from '../core/display';
import { CHARS } from '../fight/config';
import type { FightMode } from './FightScene';

const ROSTER = ['yoni', 'tal'];

export class MenuScene extends Phaser.Scene {
  private p1 = 0;
  private p2 = 1;
  private sel = 0;
  private items: { bg: Phaser.GameObjects.Rectangle; mode: FightMode }[] = [];
  private pick: Phaser.GameObjects.Text[] = [];

  constructor() {
    super('menu');
  }

  create(): void {
    this.items = [];
    this.pick = [];
    this.cameras.main.setZoom(RES).centerOn(W / 2, H / 2);
    const g = this.add.graphics();
    g.fillGradientStyle(0x1a0f38, 0x1a0f38, 0x5a1f3c, 0x5a1f3c, 1).fillRect(0, 0, W, H);
    for (let i = 0; i < 18; i++) g.fillStyle(0xffffff, 0.04).fillRect(0, i * 40, W, 2);

    const title = this.add
      .text(W / 2, 120, 'NIFNADO FIGHTER', { fontFamily: FONT, fontSize: '92px', color: '#ffd23a', stroke: '#7a1e00', strokeThickness: 14 })
      .setOrigin(0.5);
    this.add.text(W / 2, 200, 'ניפנדו פייטר', { fontFamily: FONT, fontSize: '46px', color: '#ffffff', stroke: '#000', strokeThickness: 8, rtl: true }).setOrigin(0.5);
    this.tweens.add({ targets: title, scale: 1.04, yoyo: true, repeat: -1, duration: 900, ease: 'Sine.InOut' });
    this.add.text(W / 2, 250, 'שלב 1 · מנוע הקרב (מלבנים במקום גרפיקה)', { fontFamily: FONT, fontSize: '20px', color: '#c9b8ff', rtl: true }).setOrigin(0.5);

    // fighter pick (stage 3 brings the real select screen)
    const mk = (i: 0 | 1, x: number) => {
      const t = this.add
        .text(x, 320, '', { fontFamily: FONT, fontSize: '28px', color: '#ffffff', backgroundColor: '#00000066', padding: { x: 16, y: 8 }, rtl: true })
        .setOrigin(0.5)
        .setInteractive({ useHandCursor: true });
      t.on('pointerdown', () => this.swap(i));
      this.pick[i] = t;
    };
    mk(0, W / 2 - 230);
    mk(1, W / 2 + 230);
    this.add.text(W / 2, 320, 'VS', { fontFamily: FONT, fontSize: '40px', color: '#ff5a4f', stroke: '#000', strokeThickness: 6 }).setOrigin(0.5);
    this.add.text(W / 2, 362, 'לחצו על שם כדי להחליף לוחם', { fontFamily: FONT, fontSize: '16px', color: '#ffffffaa', rtl: true }).setOrigin(0.5);
    this.refreshPick();

    const entries: { label: string; mode: FightMode }[] = [
      { label: 'אימון', mode: 'training' },
      { label: 'קרב מול בוט', mode: 'bot' },
      { label: '2 שחקנים (מקלדת)', mode: 'versus' },
    ];
    entries.forEach((e, i) => {
      const y = 430 + i * 72;
      const bg = this.add.rectangle(W / 2, y, 420, 58, 0x2a1d4a, 0.9).setStrokeStyle(3, 0xffd23a, 0.8).setInteractive({ useHandCursor: true });
      this.add.text(W / 2, y, e.label, { fontFamily: FONT, fontSize: '30px', color: '#ffffff', rtl: true }).setOrigin(0.5);
      bg.on('pointerover', () => this.select(i));
      bg.on('pointerdown', () => this.go(e.mode));
      this.items.push({ bg, mode: e.mode });
    });
    this.select(0);

    this.add
      .text(
        W / 2,
        H - 34,
        'שחקן 1: WASD · אגרוף U/I · בעיטה J/K      שחקן 2: חצים · Num4/Num5 · Num1/Num2      Esc: תפריט',
        { fontFamily: FONT, fontSize: '16px', color: '#ffffffaa', rtl: true },
      )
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
