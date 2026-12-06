import Phaser from 'phaser';
import { H, RES, W } from './core/display';
import { FightScene } from './scenes/FightScene';
import { HudScene } from './scenes/HudScene';
import { MenuScene } from './scenes/MenuScene';

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  backgroundColor: '#000000',
  width: W * RES,
  height: H * RES,
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH, fullscreenTarget: 'game' },
  input: { activePointers: 5 },
  render: { antialias: true, powerPreference: 'high-performance' },
  fps: { target: 60, smoothStep: false },
  scene: [MenuScene, FightScene, HudScene],
});

declare global {
  interface Window {
    __game?: Phaser.Game;
  }
}
window.__game = game;
