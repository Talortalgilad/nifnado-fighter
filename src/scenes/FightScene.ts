import Phaser from 'phaser';
import { DummyController } from '../ai/DummyController';
import { SparringBot } from '../ai/SparringBot';
import { FLOOR_Y, H, RES, W } from '../core/display';
import { FixedStep } from '../core/loop';
import { CHARS, FIGHT } from '../fight/config';
import { drawBoxes, drawFighter, Effects } from '../fight/render';
import { FightSim, type FightEvent } from '../fight/sim';
import { KeyboardInput } from '../ui/KeyboardInput';
import type { HudScene } from './HudScene';

export type FightMode = 'training' | 'versus' | 'bot';
export interface FightSceneData {
  mode: FightMode;
  p1: string;
  p2: string;
}

const SHAKE: Record<string, [number, number]> = { light: [0, 0], medium: [90, 0.003], heavy: [140, 0.006] };

export class FightScene extends Phaser.Scene {
  sim!: FightSim;
  mode: FightMode = 'training';
  cfg!: FightSceneData;
  showBoxes = false;
  readonly dummy = new DummyController();
  private bot = new SparringBot();
  private loop = new FixedStep();
  private kb!: KeyboardInput;
  private hud!: HudScene;
  private gFighters!: Phaser.GameObjects.Graphics;
  private gFx!: Phaser.GameObjects.Graphics;
  private gBoxes!: Phaser.GameObjects.Graphics;
  private effects = new Effects();
  private camZoom = 1;
  private camX = FIGHT.stage.width / 2;
  private camY = H / 2;
  private koZoom = 0;

  constructor() {
    super('fight');
  }

  init(data: FightSceneData): void {
    this.cfg = data;
    this.mode = data.mode;
  }

  create(): void {
    const training = this.mode === 'training';
    this.sim = new FightSim(CHARS[this.cfg.p1], CHARS[this.cfg.p2], { training, seed: (Date.now() & 0xffff) + 1 });
    this.loop.reset();
    this.effects = new Effects();
    this.bot = new SparringBot();
    this.dummy.mode = 'stand';
    this.kb = new KeyboardInput(this);
    this.drawStage();
    this.gFighters = this.add.graphics().setDepth(10);
    this.gFx = this.add.graphics().setDepth(20);
    this.gBoxes = this.add.graphics().setDepth(30);
    this.cameras.main.setZoom(RES);
    this.camX = FIGHT.stage.width / 2;
    this.updateCamera(1);

    this.scene.launch('hud', { fight: this });
    this.hud = this.scene.get('hud') as HudScene;

    this.input.keyboard?.on('keydown-ESC', () => this.exitToMenu());
    if (training) {
      this.input.keyboard?.on('keydown-ONE', () => this.toggleBoxes());
      this.input.keyboard?.on('keydown-TWO', () => this.cycleDummy());
      this.input.keyboard?.on('keydown-THREE', () => this.toggleMeter());
      this.input.keyboard?.on('keydown-R', () => this.sim.resetTraining());
    }
    this.events.once('shutdown', () => {
      this.input.keyboard?.removeAllListeners();
      this.scene.stop('hud');
    });
  }

  toggleBoxes(): void {
    this.showBoxes = !this.showBoxes;
  }

  cycleDummy(): void {
    const order = ['stand', 'block', 'randomBlock', 'crouch', 'jump', 'human'] as const;
    this.dummy.mode = order[(order.indexOf(this.dummy.mode) + 1) % order.length];
  }

  toggleMeter(): void {
    this.sim.infiniteMeter = !this.sim.infiniteMeter;
    if (!this.sim.infiniteMeter) for (const f of this.sim.f) f.meter = 0;
  }

  exitToMenu(): void {
    this.scene.stop('hud');
    this.scene.start('menu');
  }

  rematch(): void {
    this.scene.stop('hud');
    this.scene.restart(this.cfg);
  }

  update(_time: number, delta: number): void {
    const touch = this.hud?.touch ? this.hud.touch.poll() : 0;
    const steps = this.loop.advance(delta);
    for (let i = 0; i < steps; i++) {
      const p1 = this.kb.bits(0) | touch;
      let p2: number;
      if (this.mode === 'versus' || (this.mode === 'training' && this.dummy.mode === 'human')) p2 = this.kb.bits(1);
      else if (this.mode === 'training') p2 = this.dummy.next(this.sim, 1);
      else p2 = this.sim.controlsEnabled ? this.bot.next(this.sim, 1) : 0;
      this.sim.step(p1, p2);
      for (const ev of this.sim.events) this.onEvent(ev);
    }
    this.effects.update(Math.max(1, steps));
    this.render(steps);
  }

  /** Dev/test hook: advance exactly n frames with fixed inputs and render (used by automated screenshots). */
  debugStep(n: number, p1 = 0, p2 = 0): void {
    for (let i = 0; i < n; i++) {
      this.sim.step(p1, p2);
      for (const ev of this.sim.events) this.onEvent(ev);
    }
    this.effects.update(1);
    this.render(1);
  }

  private onEvent(ev: FightEvent): void {
    switch (ev.type) {
      case 'hit': {
        this.effects.hit(ev.x, FLOOR_Y + ev.y, ev.strength);
        const [d, i] = SHAKE[ev.strength];
        if (d) this.cameras.main.shake(d, i);
        if (this.hud?.touch?.visible && navigator.vibrate) navigator.vibrate(ev.strength === 'heavy' ? 35 : 15);
        break;
      }
      case 'block':
        this.effects.block(ev.x, FLOOR_Y + ev.y, ev.strength);
        break;
      case 'land':
        this.effects.dust(ev.x, ev.heavy);
        if (ev.heavy) this.cameras.main.shake(80, 0.002);
        break;
      case 'tech':
        this.effects.block(ev.x, FLOOR_Y + ev.y, 'heavy');
        break;
      case 'ko':
        this.koZoom = 0.18;
        this.cameras.main.shake(300, 0.01);
        if (this.hud?.touch?.visible && navigator.vibrate) navigator.vibrate([60, 40, 120]);
        break;
    }
    this.hud?.onEvent(ev);
  }

  private updateCamera(lerp: number): void {
    const [a, b] = this.sim.f;
    const dist = Math.abs(a.x - b.x);
    // zoom in a little when the fighters are close
    const targetZoom = Phaser.Math.Clamp(1.32 - (dist - 200) * 0.0004, 1.1, 1.3) + this.koZoom;
    this.camZoom += (targetZoom - this.camZoom) * lerp * 0.6;
    const visW = W / this.camZoom;
    const visH = H / this.camZoom;
    const midX = (a.x + b.x) / 2;
    this.camX += (Phaser.Math.Clamp(midX, visW / 2, FIGHT.stage.width - visW / 2) - this.camX) * lerp;
    const air = Math.min(a.y, b.y, 0);
    const targetY = FLOOR_Y + 85 - visH * 0.5 + air * 0.3;
    this.camY += (targetY - this.camY) * lerp;
    const cam = this.cameras.main;
    cam.setZoom(RES * this.camZoom);
    cam.centerOn(this.camX, this.camY);
  }

  private render(steps: number): void {
    if (this.koZoom > 0 && this.sim.phase !== 'ko') this.koZoom = Math.max(0, this.koZoom - 0.004 * steps);
    this.updateCamera(steps > 0 ? 0.18 : 0);
    const g = this.gFighters;
    g.clear();
    // the fighter who attacked last is drawn on top
    const [a, b] = this.sim.f;
    const order = b.state === 'attack' && a.state !== 'attack' ? [a, b] : [b, a];
    for (const f of order) drawFighter(g, f);
    this.gFx.clear();
    this.effects.draw(this.gFx);
    this.gBoxes.clear();
    if (this.showBoxes) for (const f of this.sim.f) drawBoxes(this.gBoxes, f);
  }

  /** Placeholder stage: night sky, skyline (parallax), floor with perspective lines. */
  private drawStage(): void {
    const sw = FIGHT.stage.width;
    const sky = this.add.graphics().setScrollFactor(0.15, 0.6).setDepth(0);
    sky.fillGradientStyle(0x14102e, 0x14102e, 0x4a2a5e, 0x4a2a5e, 1);
    sky.fillRect(-400, -200, W + 1200, FLOOR_Y + 300);
    sky.fillStyle(0xfff3c4, 0.9).fillCircle(980, 140, 46);
    sky.fillStyle(0x14102e, 1).fillCircle(1000, 128, 40);

    const far = this.add.graphics().setScrollFactor(0.45, 0.85).setDepth(1);
    let x = -300;
    let i = 0;
    while (x < sw + 300) {
      const bw = 80 + ((i * 53) % 90);
      const bh = 140 + ((i * 97) % 220);
      far.fillStyle(0x231a3d, 1).fillRect(x, FLOOR_Y - 40 - bh, bw, bh + 60);
      far.fillStyle(0xffd77a, 0.5);
      for (let wy = FLOOR_Y - 20 - bh; wy < FLOOR_Y - 60; wy += 28) {
        for (let wx = x + 10; wx < x + bw - 14; wx += 22) if ((wx * 7 + wy * 3 + i) % 5 === 0) far.fillRect(wx, wy, 9, 13);
      }
      x += bw + 6;
      i++;
    }

    const floor = this.add.graphics().setDepth(2);
    floor.fillGradientStyle(0x5a3b2c, 0x5a3b2c, 0x2b1b14, 0x2b1b14, 1);
    floor.fillRect(-200, FLOOR_Y - 30, sw + 400, 400);
    floor.fillStyle(0x7a5440, 1).fillRect(-200, FLOOR_Y - 32, sw + 400, 6);
    for (let lx = -200; lx <= sw + 200; lx += 100) {
      floor.lineStyle(2, 0x000000, 0.18).lineBetween(lx, FLOOR_Y - 26, sw / 2 + (lx - sw / 2) * 1.5, FLOOR_Y + 300);
    }
    // stage edges
    floor.fillStyle(0x000000, 0.35).fillRect(-200, FLOOR_Y - 400, 200, 800).fillRect(sw, FLOOR_Y - 400, 200, 800);
  }
}
