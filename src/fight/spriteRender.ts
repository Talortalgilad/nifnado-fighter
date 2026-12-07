import Phaser from 'phaser';
import { FLOOR_Y, WORLD_PER_PX } from '../core/display';
import type { SpriteManifest } from '../scenes/BootScene';
import type { Fighter } from './fighter';

type CharSprites = SpriteManifest['chars'][string];

/** sim state -> animation name (the manifest already resolves missing animations to the closest pose) */
const STATE_ANIM: Record<string, string> = {
  idle: 'idle',
  walkF: 'walk',
  walkB: 'walk',
  crouch: 'crouch',
  jumpSquat: 'crouch',
  land: 'crouch',
  jump: 'jump',
  block: 'block',
  hitstun: 'hit',
  airHit: 'hit',
  thrown: 'hit',
  knockdown: 'knockdown',
  getup: 'crouch',
  ko: 'ko',
  victory: 'victory',
  throwing: 'punch_heavy',
};
/** move animations the pose list doesn't have (yet) */
const MOVE_ALIAS: Record<string, string[]> = {
  jump_punch: ['jump_kick', 'jump'],
  throw: ['punch_heavy'],
};
/** game frames per image for looping animations */
const LOOP_RATE: Record<string, number> = { idle: 14, walk: 8 };
/** art px the struck fighter shakes left/right during hit-stop */
const SHAKE_PX = 2;

/**
 * Draws a fighter from its pixel-art atlas, driven only by the simulation state
 * (same contract as the placeholder renderer in render.ts).
 */
export class FighterSprite {
  readonly img: Phaser.GameObjects.Image;
  private key: string;

  constructor(
    scene: Phaser.Scene,
    id: string,
    private data: CharSprites,
  ) {
    this.key = `char-${id}`;
    this.img = scene.add.image(0, 0, this.key, data.frames[0]).setScale(WORLD_PER_PX).setDepth(10);
  }

  static available(scene: Phaser.Scene, id: string): CharSprites | null {
    const m = scene.registry.get('sprites') as SpriteManifest | undefined;
    const c = m?.chars?.[id];
    return c && scene.textures.exists(`char-${id}`) ? c : null;
  }

  private anim(name: string): string[] {
    const a = this.data.anims;
    if (a[name]?.length) return a[name];
    for (const alt of MOVE_ALIAS[name] ?? []) if (a[alt]?.length) return a[alt];
    return a.idle ?? [this.data.frames[0]];
  }

  private pick(f: Fighter): string {
    const st = f.state;
    if (st === 'attack' && f.move) {
      const m = f.move;
      const all = this.anim(m.anim);
      const frames = m.frames ? m.frames.map((i) => all[Math.min(i, all.length - 1)]) : all;
      const activeEnd = m.startup + m.active - 1;
      const n = frames.length;
      if (n === 1) {
        // a single "extended" pose: wind up from idle, hold through active and half the recovery.
        // specials / supers show their pose from the first frame (it reads as the cast)
        const cast = m.special || m.super;
        const show = f.mf >= (cast ? 1 : Math.max(1, m.startup - 2)) && f.mf <= activeEnd + Math.ceil(m.recovery * (cast ? 0.7 : 0.5));
        return show ? frames[0] : this.anim(f.crouching ? 'crouch' : 'idle')[0];
      }
      // several images: wind-up images over the startup, last image while active, back down in recovery
      if (f.mf < m.startup) return frames[Math.min(n - 2, Math.floor(((f.mf - 1) / Math.max(1, m.startup - 1)) * (n - 1)))];
      // hold the extended image through the active frames and the first half of the recovery
      if (f.mf <= activeEnd + Math.ceil(m.recovery / 2)) return frames[n - 1];
      return this.anim(f.crouching ? 'crouch' : 'idle')[0];
    }
    let name = STATE_ANIM[st] ?? 'idle';
    // KO: the falling pose while flying back, lying on the floor once landed
    if (st === 'airHit' && f.health <= 0 && !this.data.borrowed?.ko) name = 'ko';
    if (st === 'ko') name = this.data.borrowed?.ko ? 'ko' : 'knockdown';
    if (st === 'block' && f.crouching) name = 'crouch_block';
    if (st === 'hitstun' && f.crouching) name = 'crouch';
    const frames = this.anim(name);
    const rate = LOOP_RATE[name];
    if (rate && frames.length > 1) {
      const i = Math.floor(f.sf / rate) % frames.length;
      // walking backward plays the walk cycle in reverse
      return frames[st === 'walkB' ? frames.length - 1 - i : i];
    }
    return frames[0];
  }

  /** hitstop: frames of hit-stop left in the sim; the fighter who was hit shakes during it */
  update(f: Fighter, depth: number, hitstop = 0): void {
    const img = this.img;
    img.setFrame(this.pick(f), true, true);
    const struck = hitstop > 0 && (f.state === 'hitstun' || f.state === 'airHit' || f.state === 'block');
    const shake = struck ? (hitstop % 2 ? 1 : -1) * SHAKE_PX * WORLD_PER_PX * (f.state === 'block' ? 0.5 : 1) : 0;
    img.setPosition(f.x + shake, FLOOR_Y + f.y);
    img.setFlipX(f.facing < 0);
    img.setDepth(depth);
    img.setAlpha(f.state === 'getup' && Math.floor(f.sf / 3) % 2 ? 0.55 : 1);
    if (f.flash > 0) img.setTintFill(0xffffff);
    else img.clearTint();
  }

  destroy(): void {
    this.img.destroy();
  }
}
