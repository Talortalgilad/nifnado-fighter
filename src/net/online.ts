import type Phaser from 'phaser';
import type { NetLink } from './peer';
import type { FastMsg, SyncMsg } from './rollback';

/** Lobby / control messages on the reliable channel. */
export type LobbyMsg =
  | { t: 'pick'; ch: string; ready: boolean }
  | { t: 'start'; seed: number; p1: string; p2: string }
  | { t: 'rematch' }
  | { t: 'bye' };

/**
 * The online connection lives across scenes (lobby → fight → rematch → fight). Messages are routed
 * here: rollback traffic to the fight's session, lobby traffic to whichever scene listens.
 */
class Online {
  link: NetLink | null = null;
  side: 0 | 1 = 0;
  code = '';
  onLobby?: (m: LobbyMsg) => void;
  onNet?: (m: FastMsg | SyncMsg) => void;
  onClose?: () => void;
  /** the other player's last pick (it can arrive before the select screen is built) */
  lastPick: { ch: string; ready: boolean } | null = null;
  /** the other player asked for a rematch */
  theyWantRematch = false;

  get active(): boolean {
    return !!this.link && !this.link.closed;
  }

  reset(): void {
    this.close();
    this.lastPick = null;
    this.theyWantRematch = false;
  }

  attach(link: NetLink): void {
    this.link = link;
    link.onMessage = (m: { t: string }, reliable) => {
      if (m.t === 'i' || m.t === 'p' || m.t === 'q' || m.t === 'sync') this.onNet?.(m as FastMsg | SyncMsg);
      else if (reliable) {
        const l = m as LobbyMsg;
        if (l.t === 'pick') this.lastPick = { ch: l.ch, ready: l.ready };
        if (l.t === 'rematch') this.theyWantRematch = true;
        if (l.t === 'bye') return link.close();
        this.onLobby?.(l);
      }
    };
    link.onClose = () => this.onClose?.();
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
    this.link = null;
    this.onNet = undefined;
    this.onLobby = undefined;
    this.onClose = undefined;
    if (l && !l.closed) {
      l.send({ t: 'bye' }, true);
      setTimeout(() => l.close(), 200);
    }
  }
}

export const online = new Online();

// test hook (automated two-browser tests read the room code and session stats)
(globalThis as unknown as { __online?: Online }).__online = online;
