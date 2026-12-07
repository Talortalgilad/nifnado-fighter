import Phaser from 'phaser';
import { DummyController } from '../ai/DummyController';
import { SparringBot } from '../ai/SparringBot';
import { FIGHT_ZOOM, FLOOR_Y, H, RES, W } from '../core/display';
import { FixedStep } from '../core/loop';
import { CHARS, FIGHT } from '../fight/config';
import { drawBoxes, drawFighter, drawShadow, Effects } from '../fight/render';
import { FighterSprite } from '../fight/spriteRender';
import { EntityView } from '../fight/entityRender';
import { Stage, STAGES } from '../fight/stage';
import { FightSim, type FightEvent } from '../fight/sim';
import { KeyboardInput } from '../ui/KeyboardInput';
import type { HudScene } from './HudScene';
import { RollbackSession } from '../net/rollback';
import { online, type LobbyMsg } from '../net/online';
import { saveState } from '../net/state';
import NET from '../data/net.json';

export type FightMode = 'training' | 'versus' | 'bot' | 'online';
export interface FightSceneData {
  mode: FightMode;
  p1: string;
  p2: string;
  /** online: both peers start from the same seed */
  seed?: number;
  /** stage id (default: the living room) */
  stage?: string;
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
  private gPlaceholder!: Phaser.GameObjects.Graphics;
  private gFx!: Phaser.GameObjects.Graphics;
  private gBoxes!: Phaser.GameObjects.Graphics;
  private effects = new Effects();
  /** per fighter: its pixel-art sprite, or null = placeholder figure */
  private sprites: (FighterSprite | null)[] = [];
  private entityView!: EntityView;
  private stage!: Stage;
  /** darkens the stage (not the fighters) during the super cinematic */
  private dim!: Phaser.GameObjects.Rectangle;
  private camX = FIGHT.stage.width / 2;
  private camY = H / 2;
  /** online play: rollback session (null offline) */
  session: RollbackSession | null = null;
  wantRematch = false;
  private leaving = false;
  /** online pause: when it started (0 = not paused) — the disconnect timeout counts from here */
  pausedAt = 0;
  /** online: end of the 3-2-1 countdown after a pause (0 = none) */
  resumeAt = 0;
  /** the other player said his app went to the background */
  private remoteAway = false;
  /** this page was in the background during the current pause (it is the one reconnecting) */
  private selfAway = false;
  /** the data channels are gone (a new connection is needed) */
  private linkDown = false;
  private lastKeepAlive = 0;
  private lastReconnect = 0;
  private rejoining = false;
  private cancelRejoin?: () => void;
  private rejoinStart = 0;
  private onVisibility?: () => void;

  constructor() {
    super('fight');
  }

  init(data: FightSceneData): void {
    this.cfg = data;
    this.mode = data.mode;
  }

  create(): void {
    const training = this.mode === 'training';
    this.sim = new FightSim(CHARS[this.cfg.p1], CHARS[this.cfg.p2], { training, seed: this.cfg.seed ?? (Date.now() & 0xffff) + 1 });
    this.session = null;
    this.wantRematch = false;
    this.leaving = false;
    this.pausedAt = 0;
    this.resumeAt = 0;
    this.remoteAway = false;
    this.selfAway = false;
    this.linkDown = false;
    this.rejoining = false;
    if (this.mode === 'online') this.startOnline();
    this.loop.reset();
    this.effects = new Effects();
    this.bot = new SparringBot();
    this.dummy.mode = 'stand';
    this.kb = new KeyboardInput(this);
    this.stage = new Stage(this, STAGES[this.cfg.stage ?? 'living-room'] ?? STAGES['living-room']);
    this.gFighters = this.add.graphics().setDepth(9);
    this.sprites = [this.cfg.p1, this.cfg.p2].map((id) => {
      const data = FighterSprite.available(this, id);
      return data ? new FighterSprite(this, id, data) : null;
    });
    this.gPlaceholder = this.add.graphics().setDepth(11);
    this.entityView = new EntityView(this);
    this.dim = this.add.rectangle(FIGHT.stage.width / 2, FLOOR_Y - 300, FIGHT.stage.width + 3000, 2400, 0x05030f, 0.78).setDepth(5).setAlpha(0);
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
      if (this.onVisibility) document.removeEventListener('visibilitychange', this.onVisibility);
      this.onVisibility = undefined;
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
    if (this.mode === 'online') online.close();
    this.scene.stop('hud');
    this.scene.start('menu');
  }

  rematch(): void {
    if (this.mode === 'online') {
      if (this.wantRematch) return;
      this.wantRematch = true;
      online.send({ t: 'rematch' });
      this.hud?.setOnlineNote('מחכה שהחבר ילחץ ריוואנץ\'...');
      this.maybeRestartOnline();
      return;
    }
    this.scene.stop('hud');
    this.scene.restart(this.cfg);
  }

  // ------------------------------------------------------------------ online

  private startOnline(): void {
    if (!online.active) {
      this.time.delayedCall(0, () => this.scene.start('online', { error: 'closed' }));
      return;
    }
    const s = new RollbackSession(this.sim, online.side, (m, r) => online.link?.send(m, r), () => performance.now(), { game: this.cfg.seed ?? 0 });
    s.onDesync = (f, a, b) => console.warn(`[net] desync frame ${f}`, a.toString(16), b.toString(16));
    this.session = s;
    // a page in the background answers nothing (as on a phone, where it is frozen)
    online.onNet = (m) => {
      if (!document.hidden) s.onMessage(m);
    };
    online.onLobby = (m) => this.onLobby(m);
    online.onClose = () => this.linkLost();
    online.onLinkUp = () => this.linkUp();
    this.onVisibility = () => this.visibilityChanged();
    document.addEventListener('visibilitychange', this.onVisibility);
    (window as unknown as { __net?: unknown }).__net = { session: s, sim: this.sim, scene: this };
  }

  // ---------------------------------------------- pause / reconnect / resume

  /** Stop simulating (both screens). Keeps the original start time if already paused. */
  private pause(): void {
    if (this.leaving) return;
    if (!this.pausedAt) this.pausedAt = performance.now();
    this.resumeAt = 0;
  }

  private visibilityChanged(): void {
    if (this.leaving || !this.session) return;
    if (document.hidden) {
      online.send({ t: 'away' });
      this.selfAway = true;
      this.pause();
      return;
    }
    // back: Phaser's clock restarts too; don't run the time spent away
    this.loop.reset();
    if (online.active && !this.linkDown) online.send({ t: 'back' });
    else this.reconnect(true);
  }

  private linkLost(): void {
    if (this.leaving) return;
    if (online.byeReceived) return this.disconnected(); // he left on purpose: no waiting
    this.linkDown = true;
    this.pause();
    this.reconnect(true);
  }

  private linkUp(): void {
    this.linkDown = false;
    this.rejoining = false;
    this.cancelRejoin = undefined;
    if (this.session) this.session.lastRecv = performance.now();
    if (!document.hidden) online.send({ t: 'back' });
  }

  /** Guest: connect to the room again. Host: make sure the room is still registered. */
  private reconnect(now = false): void {
    const t = performance.now();
    if (document.hidden || (!now && t - this.lastReconnect < NET.reconnectEveryMs)) return;
    this.lastReconnect = t;
    if (online.side === 0) {
      online.host?.ensure();
      return;
    }
    // an attempt made while the host was gone can hang until its timeout: give up on it and retry
    if (this.rejoining && t - this.rejoinStart < NET.rejoinAttemptMs) return;
    this.cancelRejoin?.();
    this.rejoining = true;
    this.rejoinStart = t;
    const j = online.rejoin();
    this.cancelRejoin = j.cancel;
    j.link.catch(() => {
      if (this.cancelRejoin === j.cancel) this.rejoining = false;
    });
  }

  /** Host: both are here again: send the current state, both count 3-2-1 and continue from it. */
  private tryResume(): void {
    const s = this.session!;
    const g = ((Math.random() * 0x7fffffff) | 0) + 1;
    const st = saveState(this.sim);
    const f = s.frame;
    s.reset(f, null, g);
    online.send({ t: 'resume', g, f, st });
    this.startCountdown();
  }

  private startCountdown(): void {
    this.pausedAt = 0;
    this.selfAway = false;
    this.resumeAt = performance.now() + NET.resumeCountdownMs;
  }

  /** One display frame while paused or counting down. Returns true while the fight must not run. */
  private updatePause(): boolean {
    const s = this.session!;
    const now = performance.now();
    // the other side went quiet (connection dropped, app frozen) → pause
    if (!this.pausedAt && !this.resumeAt && now - s.lastRecv > NET.pauseAfterMs) this.pause();
    if (!this.pausedAt && !this.resumeAt) return false;

    if (now - this.lastKeepAlive > NET.keepAliveMs) {
      this.lastKeepAlive = now;
      s.keepAlive();
    }
    if (this.resumeAt) {
      if (now >= this.resumeAt) {
        this.resumeAt = 0;
        this.loop.reset();
        s.lastRecv = now;
        this.hud?.hidePause();
        return false;
      }
      this.hud?.showPause('', String(Math.ceil((this.resumeAt - now) / 1000)), true);
      return true;
    }

    const left = NET.disconnectMs - (now - this.pausedAt);
    if (left <= 0) {
      this.disconnected();
      return true;
    }
    const stale = now - s.lastRecv > NET.staleLinkMs;
    if (this.linkDown || (stale && !this.remoteAway)) this.reconnect();
    const fresh = now - s.lastRecv < NET.pauseAfterMs;
    if (online.side === 0 && !document.hidden && online.active && !this.linkDown && !this.remoteAway && fresh) {
      this.tryResume();
      return true;
    }
    const other = this.sim.f[1 - online.side].data.nameHe;
    const title = this.selfAway ? 'מתחבר מחדש...' : `ממתין ל${other}...`;
    this.hud?.showPause(title, String(Math.ceil(left / 1000)));
    return true;
  }

  private onLobby(m: LobbyMsg): void {
    if (m.t === 'away') {
      this.remoteAway = true;
      this.pause();
    } else if (m.t === 'back') {
      this.remoteAway = false;
      if (this.session) this.session.lastRecv = performance.now();
    } else if (m.t === 'resume') {
      if (online.side === 1 && this.session) {
        this.remoteAway = false;
        this.session.reset(m.f, m.st, m.g);
        this.startCountdown();
      }
    } else if (m.t === 'rematch') {
      if (!this.wantRematch) this.hud?.setOnlineNote('החבר רוצה ריוואנץ\'!');
      this.maybeRestartOnline();
    } else if (m.t === 'start') online.startFight(this, m);
  }

  /** Both asked for a rematch: the host starts the next match (new seed, same fighters). */
  private maybeRestartOnline(): void {
    if (online.side !== 0 || !this.wantRematch || !online.theyWantRematch) return;
    const m: LobbyMsg = { t: 'start', seed: (Math.random() * 0xffffff) | 1, p1: this.cfg.p1, p2: this.cfg.p2 };
    online.send(m);
    online.startFight(this, m);
  }

  private disconnected(): void {
    if (this.leaving) return;
    this.leaving = true;
    this.hud?.showOnlineMessage('השחקן השני התנתק');
    online.reset();
    this.time.delayedCall(2600, () => {
      this.scene.stop('hud');
      this.scene.start('menu');
    });
  }

  update(_time: number, delta: number): void {
    const touch = this.hud?.touch ? this.hud.touch.poll() : 0;
    const steps = this.loop.advance(delta);
    if (this.session) {
      // online: the local player can use either keyboard layout or the touch controls
      const paused = this.leaving || this.updatePause();
      for (let i = 0; i < steps && !paused && !this.leaving; i++) {
        const evs = this.session.tick(this.kb.bits(0) | this.kb.bits(1) | touch);
        for (const ev of evs) this.onEvent(ev);
      }
      const run = paused ? 0 : steps;
      if (!paused) this.effects.update(Math.max(1, steps));
      this.stage.update(run);
      this.render(run);
      return;
    }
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
    this.stage.update(steps);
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
        if (ev.strength === 'heavy' || ev.combo >= 3) this.stage.cheer(40);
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
      case 'super':
        this.stage.cheer(120);
        this.cameras.main.flash(120, 255, 255, 255);
        this.cameras.main.shake(420, 0.006);
        if (this.hud?.touch?.visible && navigator.vibrate) navigator.vibrate([30, 30, 60]);
        break;
      case 'counter':
        this.effects.block(ev.x, FLOOR_Y + ev.y, 'heavy');
        this.stage.cheer(60);
        this.cameras.main.flash(80, 255, 240, 200);
        break;
      case 'clash':
        this.effects.block(ev.x, FLOOR_Y + ev.y, 'heavy');
        break;
      case 'ko':
        this.stage.cheer(150);
        this.cameras.main.shake(300, 0.01);
        if (this.hud?.touch?.visible && navigator.vibrate) navigator.vibrate([60, 40, 120]);
        break;
    }
    this.hud?.onEvent(ev);
  }

  private updateCamera(lerp: number): void {
    const [a, b] = this.sim.f;
    // zoom in a little when the fighters are close
    const visW = W / FIGHT_ZOOM;
    const visH = H / FIGHT_ZOOM;
    const midX = (a.x + b.x) / 2;
    this.camX += (Phaser.Math.Clamp(midX, visW / 2, FIGHT.stage.width - visW / 2) - this.camX) * lerp;
    const air = Math.min(a.y, b.y, 0);
    const targetY = FLOOR_Y + 85 - visH * 0.5 + air * 0.3;
    this.camY += (targetY - this.camY) * lerp;
    const cam = this.cameras.main;
    cam.setZoom(RES * FIGHT_ZOOM);
    cam.centerOn(this.camX, this.camY);
  }

  private render(steps: number): void {
    this.updateCamera(steps > 0 ? 0.18 : 0);
    const g = this.gFighters;
    g.clear();
    this.gPlaceholder.clear();
    // the fighter who attacked last is drawn on top
    const [a, b] = this.sim.f;
    const order = b.state === 'attack' && a.state !== 'attack' ? [a, b] : [b, a];
    for (const f of this.sim.f) drawShadow(g, f);
    order.forEach((f, k) => {
      const spr = this.sprites[this.sim.f.indexOf(f)];
      if (spr) spr.update(f, 10 + k * 2, this.sim.hitstop);
      else drawFighter(this.gPlaceholder.setDepth(10 + k * 2), f);
    });
    this.entityView.render(this.sim.entities);
    // super: stage goes dark at once, fades back after the freeze
    this.dim.setAlpha(this.sim.superFreeze > 0 ? 1 : Math.max(0, this.dim.alpha - 0.1));
    this.gFx.clear();
    this.effects.draw(this.gFx);
    this.gBoxes.clear();
    if (this.showBoxes) for (const f of this.sim.f) drawBoxes(this.gBoxes, f);
  }
}
