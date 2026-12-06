import Phaser from 'phaser';
import { Btn } from '../core/input';

export type Action = 'up' | 'down' | 'left' | 'right' | 'lp' | 'hp' | 'lk' | 'hk' | 'sp' | 'su';
export type KeyMap = Record<Action, string[]>;

const BIT: Record<Action, number> = {
  up: Btn.UP,
  down: Btn.DOWN,
  left: Btn.LEFT,
  right: Btn.RIGHT,
  lp: Btn.LP,
  hp: Btn.HP,
  lk: Btn.LK,
  hk: Btn.HK,
  sp: Btn.SP,
  su: Btn.SU,
};

export const DEFAULT_KEYS: [KeyMap, KeyMap] = [
  { up: ['W'], down: ['S'], left: ['A'], right: ['D'], lp: ['U'], hp: ['I'], lk: ['J'], hk: ['K'], sp: ['L'], su: ['O'] },
  {
    up: ['UP'],
    down: ['DOWN'],
    left: ['LEFT'],
    right: ['RIGHT'],
    lp: ['NUMPAD_FOUR'],
    hp: ['NUMPAD_FIVE'],
    lk: ['NUMPAD_ONE'],
    hk: ['NUMPAD_TWO'],
    sp: ['NUMPAD_THREE'],
    su: ['NUMPAD_SIX'],
  },
];

const STORAGE = 'nifnado.keys.v1';

export function loadKeyMaps(): [KeyMap, KeyMap] {
  try {
    const raw = localStorage.getItem(STORAGE);
    if (raw) {
      const saved = JSON.parse(raw) as [Partial<KeyMap>, Partial<KeyMap>];
      return [
        { ...DEFAULT_KEYS[0], ...saved[0] },
        { ...DEFAULT_KEYS[1], ...saved[1] },
      ];
    }
  } catch {
    /* ignore corrupt settings */
  }
  return DEFAULT_KEYS;
}

export function saveKeyMaps(maps: [KeyMap, KeyMap]): void {
  localStorage.setItem(STORAGE, JSON.stringify(maps));
}

/** Reads both players' keys and turns them into input bits. */
export class KeyboardInput {
  private keys: { bit: number; key: Phaser.Input.Keyboard.Key }[][] = [[], []];
  /** presses since the last poll: a tap shorter than one frame still counts */
  private latched = [0, 0];

  constructor(scene: Phaser.Scene) {
    const kb = scene.input.keyboard;
    if (!kb) return;
    const maps = loadKeyMaps();
    maps.forEach((map, p) => {
      for (const a of Object.keys(map) as Action[]) {
        for (const name of map[a]) {
          const code = Phaser.Input.Keyboard.KeyCodes[name as keyof typeof Phaser.Input.Keyboard.KeyCodes];
          if (code === undefined) continue;
          const key = kb.addKey(code, true);
          const bit = BIT[a];
          key.on('down', () => (this.latched[p] |= bit));
          this.keys[p].push({ bit, key });
        }
      }
    });
  }

  bits(player: 0 | 1): number {
    let b = this.latched[player];
    this.latched[player] = 0;
    for (const k of this.keys[player]) if (k.key.isDown) b |= k.bit;
    // opposite directions cancel (SOCD: neutral)
    if ((b & Btn.LEFT) && (b & Btn.RIGHT)) b &= ~(Btn.LEFT | Btn.RIGHT);
    if ((b & Btn.UP) && (b & Btn.DOWN)) b &= ~Btn.DOWN;
    return b;
  }
}
