import Phaser from 'phaser';
import { H, RES, W } from '../core/display';
import { CHARS } from '../fight/config';
import { iceServers, joinRoom, makeRoomCode, NetError, normalizeCode, turnAvailable, type NetLink } from '../net/peer';
import { online, type LobbyMsg } from '../net/online';
import { PixelText, ptext } from '../ui/PixelText';
import NET from '../data/net.json';

const ROSTER = ['tal', 'yoni'];

type View = 'menu' | 'host' | 'join' | 'connecting' | 'select' | 'error';

const ERRORS: Record<string, string> = {
  'not-found': 'החדר לא נמצא. בדקו את הקוד, ושהחבר עדיין מחכה בחדר',
  timeout: 'החיבור נכשל: ייתכן שהרשת חוסמת חיבור ישיר בין מכשירים.\nנסו Wi-Fi אחר או חבילת גלישה אחרת',
  ice: 'החיבור נכשל: הרשת חוסמת חיבור ישיר בין המכשירים\n(קורה הרבה בסלולר). נסו ששניכם על Wi-Fi',
  'ice-relay': 'החיבור נכשל גם דרך שרת הממסר.\nבדקו את האינטרנט ונסו שוב',
  network: 'אין חיבור לשרת החיבורים. בדקו את האינטרנט ונסו שוב',
  closed: 'השחקן השני התנתק',
};

/** With a TURN relay a failed connection isn't the mobile network's fault: say so. */
function errorText(code: string): string {
  if ((code === 'ice' || code === 'timeout') && turnAvailable) return ERRORS['ice-relay'];
  return ERRORS[code] ?? code;
}

/**
 * Online 1v1 lobby: create a room (code + WhatsApp share) or join one, then both players pick a
 * fighter. The host is player 1 (left), the guest player 2 (right).
 */
export class OnlineScene extends Phaser.Scene {
  private layer!: Phaser.GameObjects.Container;
  private cancelConn?: () => void;
  private input$?: HTMLInputElement;
  private joinCode?: string;
  private picks: [number, number] = [0, 1];
  private ready: [boolean, boolean] = [false, false];
  private pickTexts: PixelText[] = [];
  private readyTexts: PixelText[] = [];
  private status?: PixelText;

  constructor() {
    super('online');
  }

  init(data: { join?: string; error?: string }): void {
    this.joinCode = data?.join;
    this.pendingError = data?.error;
  }
  private pendingError?: string;

  create(): void {
    void iceServers(); // fetch the relay settings while the player is still in the menu
    this.cameras.main.setZoom(RES).centerOn(W / 2, H / 2);
    const g = this.add.graphics();
    g.fillGradientStyle(0x0f1a38, 0x0f1a38, 0x3c1f5a, 0x3c1f5a, 1).fillRect(0, 0, W, H);
    for (let i = 0; i < 18; i++) g.fillStyle(0xffffff, 0.04).fillRect(0, i * 40, W, 2);
    ptext(this, W / 2, 80, 'קרב אונליין', { size: 72, color: '#ffd23a', stroke: '#7a1e00', strokePx: 3 }).setOrigin(0.5);
    this.layer = this.add.container(0, 0);
    this.events.once('shutdown', () => this.cleanup());
    this.input.keyboard?.on('keydown-ESC', () => this.back());

    if (this.pendingError) this.show('error', errorText(this.pendingError));
    else if (online.active) {
      this.picks = [0, 1];
      this.ready = [false, false];
      this.show('select');
      this.sendPick();
    }
    else if (this.joinCode) this.connect(this.joinCode);
    else this.show('menu');
  }

  // ------------------------------------------------------------------ views

  private clear(): void {
    this.layer.removeAll(true);
    this.input$?.remove();
    this.input$ = undefined;
    this.status = undefined;
    this.pickTexts = [];
    this.readyTexts = [];
  }

  private show(v: View, msg = ''): void {
    this.clear();
    const L = this.layer;
    const text = (x: number, y: number, s: string, size = 32, color = '#ffffff') => {
      const t = ptext(this, x, y, s || ' ', { size, color, strokePx: size > 40 ? 2 : 0, shadow: '#000000aa', align: 'center' }).setOrigin(0.5);
      L.add(t);
      return t;
    };
    switch (v) {
      case 'menu':
        this.button(W / 2, 260, 440, 'צור חדר', () => this.create$());
        this.button(W / 2, 350, 440, 'הצטרף לחדר', () => this.show('join'));
        this.button(W / 2, 470, 260, 'חזרה', () => this.back(), 0x222233);
        text(W / 2, 600, 'צרו חדר ושלחו את הקישור לחבר. אפשר לשחק מהטלפון או מהמחשב', 22, '#ffffffaa');
        break;
      case 'host': {
        text(W / 2, 200, 'קוד החדר', 30, '#c9b8ff');
        text(W / 2, 270, online.code.split('').join(' '), 96, '#ffffff');
        this.button(W / 2, 390, 440, 'שלח בוואטסאפ', () => this.shareWhatsApp(), 0x1f8a4c);
        this.button(W / 2, 470, 440, 'העתק קישור', () => this.copyLink(), 0x2a1d4a);
        this.status = text(W / 2, 560, 'מתחבר לשרת...', 28, '#ffe066');
        this.button(W / 2, 650, 220, 'ביטול', () => this.back(), 0x222233);
        break;
      }
      case 'join': {
        text(W / 2, 220, 'הקלידו את קוד החדר', 36);
        this.makeInput();
        this.button(W / 2, 430, 340, 'הצטרף', () => this.connect(normalizeCode(this.input$?.value ?? '')));
        this.button(W / 2, 520, 220, 'חזרה', () => this.show('menu'), 0x222233);
        break;
      }
      case 'connecting':
        text(W / 2, 300, `מתחבר לחדר ${online.code}...`, 40);
        this.button(W / 2, 450, 220, 'ביטול', () => this.back(), 0x222233);
        break;
      case 'error':
        text(W / 2, 290, msg, 32, '#ffb3a8');
        this.button(W / 2, 450, 260, 'חזרה', () => this.show('menu'), 0x222233);
        break;
      case 'select':
        this.buildSelect();
        break;
    }
  }

  private button(x: number, y: number, w: number, label: string, onTap: () => void, color = 0x5a3a9a): void {
    const bg = this.add.rectangle(x, y, w, 64, color, 0.92).setStrokeStyle(3, 0xffd23a, 0.8).setInteractive({ useHandCursor: true });
    const t = ptext(this, x, y, label, { size: 32 }).setOrigin(0.5);
    bg.on('pointerdown', () => {
      bg.setFillStyle(0x8a6ac9, 1);
      onTap();
    });
    bg.on('pointerup', () => bg.setFillStyle(color, 0.92));
    bg.on('pointerout', () => bg.setFillStyle(color, 0.92));
    this.layer.add([bg, t]);
  }

  /** HTML text field over the canvas (the phone keyboard needs a real input). */
  private makeInput(): void {
    const el = document.createElement('input');
    el.maxLength = NET.roomCodeLength;
    el.autocapitalize = 'characters';
    el.autocomplete = 'off';
    el.spellcheck = false;
    el.placeholder = 'ABCDE';
    el.setAttribute('aria-label', 'קוד חדר');
    const r = this.game.canvas.getBoundingClientRect();
    const s = r.width / W;
    Object.assign(el.style, {
      position: 'fixed',
      left: `${r.left + (W / 2 - 170) * s}px`,
      top: `${r.top + (320 - 36) * s}px`,
      width: `${340 * s}px`,
      height: `${72 * s}px`,
      fontSize: `${44 * s}px`,
      textAlign: 'center',
      letterSpacing: `${8 * s}px`,
      textTransform: 'uppercase',
      background: '#120b26',
      color: '#fff',
      border: '3px solid #ffd23a',
      borderRadius: '6px',
      zIndex: '10',
      fontFamily: 'monospace',
    });
    el.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') this.connect(normalizeCode(el.value));
    });
    document.body.appendChild(el);
    el.focus();
    this.input$ = el;
  }

  // ------------------------------------------------------------------ connecting

  private create$(): void {
    online.reset();
    const code = makeRoomCode();
    online.code = code;
    online.side = 0;
    this.show('host');
    online.onLinkUp = () => this.connected();
    online.startHost(
      code,
      () => this.status?.setText('מחכה לחבר שיצטרף...'),
      (e: NetError) => {
        if (e.code === 'taken') return this.create$(); // code already in use: pick another
        this.show('error', errorText(e.code));
      },
    );
  }

  private connect(code: string): void {
    if (code.length < NET.roomCodeLength) {
      this.show('error', 'קוד החדר צריך להיות 5 תווים');
      return;
    }
    online.reset();
    online.code = code;
    online.side = 1;
    this.show('connecting');
    const j = joinRoom(code);
    this.cancelConn = j.cancel;
    j.link
      .then((l) => {
        online.onLinkUp = () => this.connected();
        online.attach(l);
      })
      .catch((e: NetError) => this.show('error', errorText(e.code)));
  }

  private connected(): void {
    this.cancelConn = undefined;
    online.onLinkUp = undefined;
    this.picks = [0, 1];
    this.ready = [false, false];
    this.show('select');
    this.sendPick();
  }

  // ------------------------------------------------------------------ fighter select

  private buildSelect(): void {
    const me = online.side;
    online.onLobby = (m) => this.onLobby(m);
    online.onClose = () => this.show('error', ERRORS.closed);
    const L = this.layer;
    L.add(ptext(this, W / 2, 170, 'בחרו לוחם', { size: 44, strokePx: 2 }).setOrigin(0.5));
    L.add(ptext(this, W / 2, 330, 'VS', { size: 64, color: '#ff5a4f', strokePx: 2 }).setOrigin(0.5));
    for (const side of [0, 1] as const) {
      const x = side === 0 ? W / 2 - 330 : W / 2 + 330;
      const mine = side === me;
      L.add(ptext(this, x, 230, mine ? 'אתה' : 'החבר', { size: 28, color: mine ? '#ffe066' : '#c9b8ff', strokePx: 0 }).setOrigin(0.5));
      const key = `portrait-${ROSTER[this.picks[side]]}`;
      if (this.textures.exists(key)) {
        const img = this.add.image(x, 350, key).setScale(1 / RES / 1.6).setFlipX(side === 1);
        img.setData('side', side);
        L.add(img);
      }
      const t = ptext(this, x, 505, ' ', { size: 36, background: '#00000088', padding: 4, strokePx: 0 }).setOrigin(0.5);
      this.pickTexts[side] = t;
      L.add(t);
      this.readyTexts[side] = ptext(this, x, 562, ' ', { size: 28, color: '#7dff8a', strokePx: 0 }).setOrigin(0.5);
      L.add(this.readyTexts[side]);
      if (mine) {
        this.button(x - 175, 505, 70, '<', () => this.cycle(-1), 0x2a1d4a);
        this.button(x + 175, 505, 70, '>', () => this.cycle(1), 0x2a1d4a);
      }
    }
    this.button(W / 2, 645, 300, 'מוכן!', () => this.setReady(), 0x9a2a1a);
    L.add(ptext(this, 30, H - 26, `חדר ${online.code}`, { size: 20, color: '#ffffff88', strokePx: 0 }).setOrigin(0, 0.5));
    if (online.lastPick) this.onLobby({ t: 'pick', ...online.lastPick });
    this.refreshSelect();
    const kb = this.input.keyboard;
    kb?.on('keydown-LEFT', () => this.cycle(-1));
    kb?.on('keydown-RIGHT', () => this.cycle(1));
    kb?.on('keydown-A', () => this.cycle(-1));
    kb?.on('keydown-D', () => this.cycle(1));
    kb?.on('keydown-ENTER', () => this.setReady());
  }

  private refreshSelect(): void {
    for (const side of [0, 1] as const) {
      const c = CHARS[ROSTER[this.picks[side]]];
      this.pickTexts[side]?.setText(`${c.nameHe} "${c.nickname}"`);
      this.readyTexts[side]?.setText(this.ready[side] ? 'מוכן ✓' : ' ');
    }
    // portraits follow the picks
    for (const o of this.layer.list) {
      if (o instanceof Phaser.GameObjects.Image && o.getData('side') !== undefined) {
        const key = `portrait-${ROSTER[this.picks[o.getData('side') as 0 | 1]]}`;
        if (this.textures.exists(key)) o.setTexture(key);
      }
    }
  }

  private cycle(d: number): void {
    const me = online.side;
    if (this.ready[me]) return;
    this.picks[me] = (this.picks[me] + d + ROSTER.length) % ROSTER.length;
    this.refreshSelect();
    this.sendPick();
  }

  private setReady(): void {
    const me = online.side;
    this.ready[me] = !this.ready[me];
    this.refreshSelect();
    this.sendPick();
    this.maybeStart();
  }

  private sendPick(): void {
    online.send({ t: 'pick', ch: ROSTER[this.picks[online.side]], ready: this.ready[online.side] });
  }

  private onLobby(m: LobbyMsg): void {
    const other = (1 - online.side) as 0 | 1;
    if (m.t === 'pick') {
      this.picks[other] = Math.max(0, ROSTER.indexOf(m.ch));
      this.ready[other] = m.ready;
      this.refreshSelect();
      this.maybeStart();
    } else if (m.t === 'start') {
      online.startFight(this, m);
    }
  }

  /** The host decides the start (and the seed) when both are ready. */
  private maybeStart(): void {
    if (online.side !== 0 || !this.ready[0] || !this.ready[1]) return;
    const m: LobbyMsg = { t: 'start', seed: (Math.random() * 0xffffff) | 1, p1: ROSTER[this.picks[0]], p2: ROSTER[this.picks[1]] };
    online.send(m);
    online.startFight(this, m);
  }

  // ------------------------------------------------------------------ share

  private link(): string {
    return `${location.origin}${location.pathname}?room=${online.code}`;
  }

  private shareWhatsApp(): void {
    const msg = `בוא לקרב בניפנדו פייטר! 🥊\nקוד חדר: ${online.code}\n${this.link()}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank');
  }

  private copyLink(): void {
    navigator.clipboard?.writeText(this.link()).then(
      () => this.status?.setText('הקישור הועתק! מחכה לחבר...'),
      () => this.status?.setText(this.link()),
    );
  }

  private back(): void {
    this.cancelConn?.();
    this.cancelConn = undefined;
    online.close();
    this.scene.start('menu');
  }

  private cleanup(): void {
    this.input$?.remove();
    this.input.keyboard?.removeAllListeners();
    if (online.onLobby) online.onLobby = undefined;
  }
}
