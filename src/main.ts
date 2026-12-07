import Phaser from 'phaser';
import { H, RES, W } from './core/display';
import { FightScene } from './scenes/FightScene';
import { HudScene } from './scenes/HudScene';
import { OnlineScene } from './scenes/OnlineScene';
import { MenuScene } from './scenes/MenuScene';
import { BootScene } from './scenes/BootScene';
import { setupOrientation } from './core/orientation';

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  backgroundColor: '#000000',
  width: W * RES,
  height: H * RES,
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH, fullscreenTarget: document.body },
  input: { activePointers: 5 },
  pixelArt: true,
  roundPixels: true,
  render: { antialias: false, pixelArt: true, roundPixels: true, powerPreference: 'high-performance' },
  fps: { target: 60, smoothStep: false },
  scene: [BootScene, MenuScene, FightScene, HudScene, OnlineScene],
});

declare global {
  interface Window {
    __game?: Phaser.Game;
  }
}
window.__game = game;
setupOrientation(game);
