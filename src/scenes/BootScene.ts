import Phaser from 'phaser';

export interface SpriteManifest {
  version: number;
  chars: Record<string, { frames: string[]; anims: Record<string, string[]>; borrowed?: Record<string, string>; portrait?: boolean; scale: number }>;
}

/**
 * Loads the pixel-art atlases produced by `npm run assets:build` (public/sprites).
 * No manifest yet = no sprites: the fight renders its placeholder figures.
 */
export class BootScene extends Phaser.Scene {
  constructor() {
    super('boot');
  }

  create(): void {
    // a missing manifest is normal before stage 2 (dev servers may answer with index.html)
    fetch('sprites/manifest.json')
      .then((r) => (r.ok ? r.text() : ''))
      .then((t) => {
        let m: SpriteManifest | undefined;
        try {
          m = t ? (JSON.parse(t) as SpriteManifest) : undefined;
        } catch {
          m = undefined;
        }
        this.loadSprites(m);
      })
      .catch(() => this.loadSprites(undefined));
  }

  private loadSprites(manifest: SpriteManifest | undefined): void {
    if (!manifest?.chars || !Object.keys(manifest.chars).length) {
      this.scene.start('menu');
      return;
    }
    const webp = document.createElement('canvas').toDataURL('image/webp').startsWith('data:image/webp');
    for (const id of Object.keys(manifest.chars)) {
      this.load.atlas(`char-${id}`, `sprites/${id}/atlas.${webp ? 'webp' : 'png'}`, `sprites/${id}/atlas.json`);
      if (manifest.chars[id].portrait) this.load.image(`portrait-${id}`, `sprites/${id}/portrait.png`);
    }
    this.registry.set('sprites', manifest);
    this.load.once('complete', () => this.scene.start('menu'));
    this.load.start();
  }
}
