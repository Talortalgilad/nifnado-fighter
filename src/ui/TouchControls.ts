import Phaser from 'phaser';
import { Btn } from '../core/input';
import { FONT, H, RES, W } from '../core/display';

interface TouchButton {
  bit: number;
  x: number;
  y: number;
  r: number;
  label: string;
  sub: string;
  color: number;
  pressed: boolean;
  disabled?: boolean;
}

const STICK_R = 90;
const DEADZONE = 0.15;
const STICK_HOME = { x: 190, y: 540 };
/** pointers that start above this line belong to the menu buttons, not the game controls */
const TOP_UI = 150;

/**
 * Virtual joystick (left) + attack buttons (right). Multi-touch: every pointer is tracked by id,
 * a finger can slide between buttons. Mouse works too, for testing on desktop.
 */
export class TouchControls {
  bits = 0;
  visible = false;
  private stick = { active: false, id: -1, ox: STICK_HOME.x, oy: STICK_HOME.y, kx: 0, ky: 0 };
  private roles = new Map<number, 'stick' | 'buttons' | 'ignore'>();
  readonly buttons: TouchButton[];
  private g: Phaser.GameObjects.Graphics;
  private labels: Phaser.GameObjects.Text[] = [];

  constructor(private scene: Phaser.Scene) {
    this.buttons = [
      { bit: Btn.LP, x: 975, y: 495, r: 52, label: 'P', sub: 'אגרוף קל', color: 0x3fa7ff, pressed: false },
      { bit: Btn.HP, x: 1100, y: 455, r: 52, label: 'P', sub: 'אגרוף חזק', color: 0xff5a4f, pressed: false },
      { bit: Btn.LK, x: 1005, y: 610, r: 52, label: 'K', sub: 'בעיטה קלה', color: 0x3fa7ff, pressed: false },
      { bit: Btn.HK, x: 1130, y: 570, r: 52, label: 'K', sub: 'בעיטה חזקה', color: 0xff5a4f, pressed: false },
      { bit: Btn.SP, x: 1045, y: 350, r: 40, label: 'מיוחד', sub: '', color: 0xffc23f, pressed: false, disabled: true },
      { bit: Btn.SU, x: 1180, y: 330, r: 40, label: 'סופר', sub: '', color: 0xc070ff, pressed: false, disabled: true },
    ];
    this.g = scene.add.graphics().setDepth(50);
    for (const b of this.buttons) {
      const t = scene.add
        .text(b.x, b.y - (b.sub ? 8 : 0), b.label, { fontFamily: FONT, fontSize: b.sub ? '34px' : '18px', color: '#ffffff', rtl: !b.sub })
        .setOrigin(0.5)
        .setDepth(51);
      this.labels.push(t);
      if (b.sub) this.labels.push(scene.add.text(b.x, b.y + 24, b.sub, { fontFamily: FONT, fontSize: '13px', color: '#ffffffcc', rtl: true }).setOrigin(0.5).setDepth(51));
    }
    const touchDevice = scene.sys.game.device.input.touch || navigator.maxTouchPoints > 0;
    this.setVisible(touchDevice);
    scene.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (p.wasTouch && !this.visible) this.setVisible(true);
    });
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.g.setVisible(v);
    for (const t of this.labels) t.setVisible(v);
  }

  /** Super button lights up when the meter has a full level (stage 2 uses it). */
  setSuperReady(ready: boolean): void {
    const su = this.buttons.find((b) => b.bit === Btn.SU);
    if (su) su.disabled = !ready;
  }

  poll(): number {
    if (!this.visible) {
      this.bits = 0;
      return 0;
    }
    const pointers = this.scene.input.manager.pointers;
    const seen = new Set<number>();
    let bits = 0;
    for (const b of this.buttons) b.pressed = false;
    let stickHeld = false;

    for (const p of pointers) {
      if (!p.isDown) continue;
      seen.add(p.id);
      const x = p.x / RES;
      const y = p.y / RES;
      let role = this.roles.get(p.id);
      if (!role) {
        const sx = p.downX / RES;
        const sy = p.downY / RES;
        role = sy < TOP_UI ? 'ignore' : sx < W * 0.45 ? 'stick' : 'buttons';
        if (role === 'stick' && this.stick.active) role = 'ignore';
        this.roles.set(p.id, role);
        if (role === 'stick') {
          this.stick.active = true;
          this.stick.id = p.id;
          this.stick.ox = Phaser.Math.Clamp(sx, STICK_R + 10, W * 0.45 - STICK_R);
          this.stick.oy = Phaser.Math.Clamp(sy, TOP_UI + STICK_R, H - STICK_R - 10);
        }
      }
      if (role === 'stick' && p.id === this.stick.id) {
        stickHeld = true;
        let dx = x - this.stick.ox;
        let dy = y - this.stick.oy;
        const len = Math.hypot(dx, dy);
        if (len > STICK_R) {
          // drag the base along so the stick never "runs out"
          this.stick.ox += (dx / len) * (len - STICK_R);
          this.stick.oy += (dy / len) * (len - STICK_R);
          dx = (dx / len) * STICK_R;
          dy = (dy / len) * STICK_R;
        }
        this.stick.kx = dx;
        this.stick.ky = dy;
        if (Math.hypot(dx, dy) > STICK_R * DEADZONE) {
          // 8 sectors of 45°
          const a = Math.atan2(dy, dx);
          const sector = Math.round(a / (Math.PI / 4));
          const dirs: Record<number, number> = {
            0: Btn.RIGHT,
            1: Btn.RIGHT | Btn.DOWN,
            2: Btn.DOWN,
            3: Btn.LEFT | Btn.DOWN,
            4: Btn.LEFT,
            [-4]: Btn.LEFT,
            [-3]: Btn.LEFT | Btn.UP,
            [-2]: Btn.UP,
            [-1]: Btn.RIGHT | Btn.UP,
          };
          bits |= dirs[sector] ?? 0;
        }
      } else if (role === 'buttons') {
        let best: TouchButton | null = null;
        let bestD = Infinity;
        for (const b of this.buttons) {
          const d = Math.hypot(x - b.x, y - b.y);
          if (d < b.r * 1.25 && d < bestD) {
            best = b;
            bestD = d;
          }
        }
        if (best) {
          best.pressed = true;
          bits |= best.bit;
        }
      }
    }
    for (const id of [...this.roles.keys()]) if (!seen.has(id)) this.roles.delete(id);
    if (!stickHeld) {
      this.stick.active = false;
      this.stick.id = -1;
      this.stick.kx = this.stick.ky = 0;
      this.stick.ox = STICK_HOME.x;
      this.stick.oy = STICK_HOME.y;
    }
    this.bits = bits;
    return bits;
  }

  draw(): void {
    if (!this.visible) return;
    const g = this.g;
    g.clear();
    const s = this.stick;
    g.fillStyle(0xffffff, s.active ? 0.14 : 0.08).fillCircle(s.ox, s.oy, STICK_R);
    g.lineStyle(3, 0xffffff, 0.35).strokeCircle(s.ox, s.oy, STICK_R);
    g.fillStyle(0xffffff, s.active ? 0.6 : 0.35).fillCircle(s.ox + s.kx, s.oy + s.ky, 38);
    for (const b of this.buttons) {
      const alpha = b.disabled ? 0.18 : b.pressed ? 0.9 : 0.45;
      g.fillStyle(b.color, alpha).fillCircle(b.x, b.y, b.pressed ? b.r * 0.94 : b.r);
      g.lineStyle(3, 0xffffff, b.disabled ? 0.2 : 0.6).strokeCircle(b.x, b.y, b.r);
    }
  }
}
