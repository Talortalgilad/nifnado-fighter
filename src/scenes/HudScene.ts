import Phaser from 'phaser';
import { DUMMY_MODES } from '../ai/DummyController';
import { FONT, H, RES, W } from '../core/display';
import { FIGHT } from '../fight/config';
import type { FightEvent } from '../fight/sim';
import { TouchControls } from '../ui/TouchControls';
import type { FightScene } from './FightScene';

const BAR_W = 500;
const BAR_H = 30;
const BAR_Y = 34;
const MARGIN = 40;

const ANNOUNCE: Record<string, string> = {
  fight: 'קרב!',
  ko: 'נוקאאוט!',
  perfect: 'ניצחון מושלם!',
  timeover: 'הזמן נגמר',
  draw: 'תיקו',
};

interface TButton {
  bg: Phaser.GameObjects.Rectangle;
  text: Phaser.GameObjects.Text;
}

/**
 * HUD and on-screen controls. Runs as a separate scene on top of the fight so the fight camera can
 * zoom and shake without moving the interface. P1's bar is on the left, matching where P1 stands.
 */
export class HudScene extends Phaser.Scene {
  fight!: FightScene;
  touch!: TouchControls;
  private g!: Phaser.GameObjects.Graphics;
  private trail = [0, 0];
  private trailDelay = [0, 0];
  private timerText!: Phaser.GameObjects.Text;
  private names: Phaser.GameObjects.Text[] = [];
  private comboText: Phaser.GameObjects.Text[] = [];
  private comboTimer = [0, 0];
  private announce!: Phaser.GameObjects.Text;
  private flash!: Phaser.GameObjects.Rectangle;
  private info?: Phaser.GameObjects.Text;
  private tButtons: Record<string, TButton> = {};
  private endPanel?: Phaser.GameObjects.Container;
  private frame = 0;

  constructor() {
    super('hud');
  }

  init(data: { fight: FightScene }): void {
    this.fight = data.fight;
    this.endPanel = undefined;
    this.tButtons = {};
    this.info = undefined;
    this.names = [];
    this.comboText = [];
  }

  create(): void {
    this.cameras.main.setZoom(RES).centerOn(W / 2, H / 2);
    const sim = this.fight.sim;
    this.trail = sim.f.map((f) => f.health);
    this.g = this.add.graphics();

    this.timerText = this.add.text(W / 2, BAR_Y + 15, '99', { fontFamily: FONT, fontSize: '46px', color: '#ffe066', stroke: '#000', strokeThickness: 6 }).setOrigin(0.5);
    sim.f.forEach((f, i) => {
      const x = i === 0 ? MARGIN : W - MARGIN;
      this.names.push(
        this.add
          .text(x, BAR_Y + BAR_H + 8, `${f.data.nameHe} · ${f.data.name}`, { fontFamily: FONT, fontSize: '22px', color: '#ffffff', stroke: '#000', strokeThickness: 4, rtl: false })
          .setOrigin(i === 0 ? 0 : 1, 0),
      );
      this.comboText.push(
        this.add
          .text(i === 0 ? 60 : W - 60, 250, '', { fontFamily: FONT, fontSize: '44px', color: '#ffcf3a', stroke: '#5a1a00', strokeThickness: 8, align: i === 0 ? 'left' : 'right' })
          .setOrigin(i === 0 ? 0 : 1, 0.5)
          .setAlpha(0),
      );
    });
    this.announce = this.add
      .text(W / 2, H * 0.4, '', { fontFamily: FONT, fontSize: '96px', color: '#fff4c2', stroke: '#7a1e00', strokeThickness: 12, rtl: true })
      .setOrigin(0.5)
      .setAlpha(0)
      .setDepth(40);
    this.flash = this.add.rectangle(W / 2, H / 2, W, H, 0xffffff, 1).setAlpha(0).setDepth(60);

    this.touch = new TouchControls(this);
    this.buildMenuButton();
    if (this.fight.mode === 'training') this.buildTraining();
  }

  // ------------------------------------------------------------------ events

  onEvent(ev: FightEvent): void {
    switch (ev.type) {
      case 'announce': {
        const text = ev.key === 'round' ? (ev.final ? 'סיבוב אחרון' : `סיבוב ${ev.round}`) : ANNOUNCE[ev.key];
        this.showAnnounce(text, ev.key === 'ko' || ev.key === 'fight');
        break;
      }
      case 'hit':
        if (ev.combo >= 2) {
          const t = this.comboText[ev.attacker];
          const victim = this.fight.sim.f[1 - ev.attacker];
          t.setText(`${ev.combo} HITS!\n${victim.comboDamage}`);
          t.setAlpha(1).setScale(1.25);
          this.tweens.add({ targets: t, scale: 1, duration: 120, ease: 'Back.Out' });
          this.comboTimer[ev.attacker] = 70;
        }
        break;
      case 'ko':
        this.flash.setAlpha(0.85);
        this.tweens.add({ targets: this.flash, alpha: 0, duration: 450 });
        break;
      case 'match':
        this.time.delayedCall(400, () => this.showEnd(ev.winner));
        break;
    }
  }

  private showAnnounce(text: string, big: boolean): void {
    const a = this.announce;
    this.tweens.killTweensOf(a);
    a.setText(text).setAlpha(1).setScale(big ? 2.2 : 1.6);
    this.tweens.add({ targets: a, scale: 1, duration: 220, ease: 'Back.Out' });
    this.tweens.add({ targets: a, alpha: 0, delay: big ? 900 : 1000, duration: 250 });
  }

  // ------------------------------------------------------------------ frame

  update(): void {
    this.frame++;
    const sim = this.fight.sim;
    const g = this.g;
    g.clear();
    sim.f.forEach((f, i) => {
      const ratio = f.health / f.maxHealth;
      // red damage trail follows after a short delay
      if (f.health < this.trail[i]) {
        if (this.trailDelay[i] <= 0) this.trail[i] = Math.max(f.health, this.trail[i] - f.maxHealth * 0.006);
        else this.trailDelay[i]--;
      } else {
        this.trail[i] = f.health;
        this.trailDelay[i] = 35;
      }
      if (f.inHitState || f.state === 'knockdown') this.trailDelay[i] = Math.max(this.trailDelay[i], 20);
      const trailRatio = this.trail[i] / f.maxHealth;
      const x0 = i === 0 ? MARGIN : W - MARGIN - BAR_W;
      g.fillStyle(0x000000, 0.6).fillRect(x0 - 4, BAR_Y - 4, BAR_W + 8, BAR_H + 8);
      g.fillStyle(0x3a0d0d, 1).fillRect(x0, BAR_Y, BAR_W, BAR_H);
      // bars are anchored at the inner (timer) side and shrink outward
      const drawBar = (r: number, color: number) => {
        const w = BAR_W * r;
        const x = i === 0 ? x0 + BAR_W - w : x0;
        g.fillStyle(color, 1).fillRect(x, BAR_Y, w, BAR_H);
      };
      drawBar(trailRatio, 0xff3b30);
      const low = ratio < 0.25 && Math.floor(this.frame / 8) % 2 === 0;
      drawBar(ratio, low ? 0xfff2a0 : 0xffd23a);
      g.fillStyle(0xffffff, 0.25).fillRect(x0, BAR_Y, BAR_W, 6);
      g.lineStyle(3, 0xffffff, 0.9).strokeRect(x0 - 2, BAR_Y - 2, BAR_W + 4, BAR_H + 4);

      // round wins
      if (!sim.training) {
        for (let r = 0; r < FIGHT.roundsToWin; r++) {
          const cx = i === 0 ? x0 + BAR_W - 14 - r * 30 : x0 + 14 + r * 30;
          g.fillStyle(r < f.wins ? 0xffd23a : 0x000000, r < f.wins ? 1 : 0.5).fillCircle(cx, BAR_Y + BAR_H + 22, 10);
          g.lineStyle(2, 0xffffff, 0.8).strokeCircle(cx, BAR_Y + BAR_H + 22, 10);
        }
      }

      // super meter (3 levels)
      const mw = 300;
      const mx = i === 0 ? MARGIN : W - MARGIN - mw;
      const my = H - 34;
      const levels = Math.floor(f.meter / FIGHT.meterPerLevel);
      const part = (f.meter % FIGHT.meterPerLevel) / FIGHT.meterPerLevel;
      g.fillStyle(0x000000, 0.6).fillRect(mx - 3, my - 3, mw + 6, 20);
      const segW = mw / 3;
      for (let s = 0; s < 3; s++) {
        const sx = i === 0 ? mx + s * segW : mx + mw - (s + 1) * segW;
        const fill = s < levels ? 1 : s === levels ? part : 0;
        const flashOn = s < levels && Math.floor(this.frame / 10) % 2 === 0;
        g.fillStyle(s < levels ? (flashOn ? 0x9be7ff : 0x31b4ff) : 0x1f6fa8, 1);
        const fw = (segW - 4) * fill;
        g.fillRect(i === 0 ? sx + 2 : sx + segW - 2 - fw, my, fw, 14);
      }
      g.lineStyle(2, 0xffffff, 0.7).strokeRect(mx - 2, my - 2, mw + 4, 18);

      // combo text fade
      if (this.comboTimer[i] > 0) {
        this.comboTimer[i]--;
        if (this.comboTimer[i] < 20) this.comboText[i].setAlpha(this.comboTimer[i] / 20);
      }
    });

    this.timerText.setText(sim.training ? '∞' : String(Math.ceil(sim.timer / FIGHT.fps)));
    this.touch.draw();
    if (this.info) this.updateTraining();
  }

  // ------------------------------------------------------------------ buttons

  private button(x: number, y: number, w: number, label: string, onTap: () => void, color = 0x222233, h = 40): TButton {
    const bg = this.add.rectangle(x, y, w, h, color, 0.8).setStrokeStyle(2, 0xffffff, 0.6).setInteractive({ useHandCursor: true }).setDepth(45);
    const text = this.add.text(x, y, label, { fontFamily: FONT, fontSize: '17px', color: '#ffffff', rtl: true }).setOrigin(0.5).setDepth(46);
    bg.on('pointerdown', () => {
      bg.setFillStyle(0x555577, 0.9);
      onTap();
    });
    bg.on('pointerup', () => bg.setFillStyle(color, 0.8));
    bg.on('pointerout', () => bg.setFillStyle(color, 0.8));
    return { bg, text };
  }

  private buildMenuButton(): void {
    this.button(W / 2, 112, 110, 'תפריט', () => this.fight.exitToMenu());
  }

  private buildTraining(): void {
    const y = 112;
    this.tButtons.boxes = this.button(W / 2 - 400, y, 170, '', () => this.fight.toggleBoxes());
    this.tButtons.dummy = this.button(W / 2 - 210, y, 190, '', () => this.fight.cycleDummy());
    this.tButtons.meter = this.button(W / 2 + 210, y, 190, '', () => this.fight.toggleMeter());
    this.tButtons.reset = this.button(W / 2 + 400, y, 150, 'איפוס (R)', () => this.fight.sim.resetTraining());
    this.info = this.add
      .text(MARGIN, 165, '', { fontFamily: 'monospace', fontSize: '18px', color: '#e8f6ff', backgroundColor: '#00000088', padding: { x: 10, y: 8 }, lineSpacing: 4 })
      .setDepth(44);
  }

  private updateTraining(): void {
    const f = this.fight;
    const sim = f.sim;
    const dm = DUMMY_MODES.find((d) => d.id === f.dummy.mode)?.label ?? '';
    this.tButtons.boxes.text.setText(`${f.showBoxes ? '✓ ' : ''}היטבוקסים (1)`);
    this.tButtons.dummy.text.setText(`דמה: ${dm} (2)`);
    this.tButtons.meter.text.setText(`סופר מלא: ${sim.infiniteMeter ? 'כן' : 'לא'} (3)`);
    const fi = sim.lastFrameInfo;
    const victim = sim.f[1];
    const lines = [
      fi ? `MOVE  ${fi.move.toUpperCase()}` : 'MOVE  -',
      fi ? `FRAME ${fi.startup} / ${fi.active} / ${fi.recovery}` : 'FRAME startup / active / recovery',
      fi ? `${fi.contact.toUpperCase().padEnd(5)} ${fi.advantage === null ? '' : (fi.advantage > 0 ? '+' : '') + fi.advantage}` : '',
      `COMBO ${victim.combo} hits  ${victim.comboDamage} dmg`,
    ];
    this.info!.setText(lines.join('\n'));
  }

  private showEnd(winner: 0 | 1 | -1): void {
    if (this.endPanel) return;
    const sim = this.fight.sim;
    const c = this.add.container(W / 2, H / 2).setDepth(70);
    c.add(this.add.rectangle(0, 0, W, H, 0x000000, 0.55));
    const title = winner === -1 ? 'תיקו!' : `${sim.f[winner].data.nameHe} ניצח!`;
    const sub = winner === -1 ? '' : `"${sim.f[winner].data.nickname}"`;
    c.add(this.add.text(0, -110, title, { fontFamily: FONT, fontSize: '84px', color: '#ffe066', stroke: '#7a1e00', strokeThickness: 12, rtl: true }).setOrigin(0.5));
    c.add(this.add.text(0, -30, sub, { fontFamily: FONT, fontSize: '32px', color: '#ffffff', rtl: true }).setOrigin(0.5));
    this.endPanel = c;
    const again = this.button(W / 2 - 130, H / 2 + 80, 220, "ריוואנץ'", () => this.fight.rematch(), 0x9a2a1a, 56);
    const menu = this.button(W / 2 + 130, H / 2 + 80, 220, 'תפריט', () => this.fight.exitToMenu(), 0x222233, 56);
    for (const b of [again, menu]) {
      b.bg.setDepth(71);
      b.text.setDepth(72).setFontSize(26);
    }
    this.input.keyboard?.once('keydown-ENTER', () => this.fight.rematch());
  }
}
