import type Phaser from 'phaser';
import { HostRoom, joinRoom, type NetError, type NetLink } from './peer';
import type { FastMsg, SyncMsg } from './rollback';

/** Lobby / control messages on the reliable channel. */
export type LobbyMsg =
  | { t: 'pick'; ch: string; ready: boolean }
  | { t: 'start'; seed: number; p1: string; p2: string }
  | { t: 'rematch' }
  | { t: 'bye' }
  /** the sender's app went to the background */
  | { t: 'away' }
  /** the sender is back (visible and connected) */
  | { t: 'back' }
  /** host: continue the fight from this state (match id g, frame f) after a pause */
  | { t: 'resume'; g: number; f: number; st: import('./state').SimState };

/**
 * The online connection lives across scenes (lobby → fight → rematch → fight). Messages are routed
 * here: rollback traffic to the fight's session, lobby traffic to whichever scene listens.
 */
class Online {
  link: NetLink | null = null;
  /** host only: the room stays open the whole session (a guest can drop and come back) */
  host: HostRoom | null = null;
  side: 0 | 1 = 0;
  /** a (new) connection is up */
  onLinkUp?: () => void;
  code = '';
  onLobby?: (m: LobbyMsg) => void;
  onNet?: (m: FastMsg | SyncMsg) => void;
  onClose?: () => void;
  /** the other player's last pick (it can arrive before the select screen is built) */
  lastPick: { ch: string; ready: boolean } | null = null;
  /** the other player asked for a rematch */
  theyWantRematch = false;
  /** the other player left on purpose (menu): no waiting for him */
  byeReceived = false;

  get active(): boolean {
    return !!this.link && !this.link.closed;
  }

  reset(): void {
    this.close();
    this.lastPick = null;
    this.theyWantRematch = false;
    this.byeReceived = false;
  }

  /** Host: open the room. */
  startHost(code: string, onReady: () => void, onError: (e: NetError) => void): void {
    this.code = code;
    this.side = 0;
    const h = new HostRoom(code);
    this.host = h;
    h.onReady = onReady;
    h.onError = onError;
    h.onLink = (l) => this.attach(l);
  }

  /** Guest: connect (again) to the room. */
  rejoin(): { link: Promise<NetLink>; cancel: () => void } {
    const j = joinRoom(this.code);
    j.link.then((l) => this.attach(l)).catch(() => undefined);
    return j;
  }

  attach(link: NetLink): void {
    const old = this.link;
    if (old && old !== link) {
      old.onClose = () => undefined;
      old.close();
    }
    this.link = link;
    link.onMessage = (m: { t: string }, reliable) => {
      if (m.t === 'i' || m.t === 'p' || m.t === 'q' || m.t === 'sync') this.onNet?.(m as FastMsg | SyncMsg);
      else if (reliable) {
        const l = m as LobbyMsg;
        if (l.t === 'pick') this.lastPick = { ch: l.ch, ready: l.ready };
        if (l.t === 'rematch') this.theyWantRematch = true;
        if (l.t === 'bye') {
          this.byeReceived = true;
          return link.close();
        }
        this.onLobby?.(l);
      }
    };
    link.onClose = () => {
      if (this.link === link) this.onClose?.();
    };
    this.onLinkUp?.();
  }

  send(m: LobbyMsg): void {
    this.link?.send(m, true);
  }

  startFight(scene: Phaser.Scene, m: Extract<LobbyMsg, { t: 'start' }>): void {
    this.theyWantRematch = false;
    this.lastPick = null;
    this.onLobby = undefined;
    scene.scene.stop('hud');
    scene.scene.start('fight', { mode: 'online', p1: m.p1, p2: m.p2, seed: m.seed });
  }

  close(): void {
    const l = this.link;
    const h = this.host;
    this.link = null;
    this.host = null;
    this.onNet = undefined;
    this.onLobby = undefined;
    this.onClose = undefined;
    this.onLinkUp = undefined;
    if (h) setTimeout(() => h.destroy(), 300);
    if (l && !l.closed) {
      l.send({ t: 'bye' }, true);
      setTimeout(() => l.close(), 200);
    }
  }
}

export const online = new Online();

// test hook (automated two-browser tests read the room code and session stats)
(globalThis as unknown as { __online?: Online }).__online = online;
