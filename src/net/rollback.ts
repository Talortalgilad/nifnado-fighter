import type { FightEvent, FightSim } from '../fight/sim';
import { checksum, loadState, saveState, type SimState } from './state';
import NET from '../data/net.json';

/**
 * GGPO-style rollback netcode. Only inputs travel; both peers run the same deterministic sim.
 *  - local input is scheduled `delay` frames ahead (hides small latency without any rollback)
 *  - a missing remote input is predicted (= its last known input); the frame is simulated anyway
 *  - when the real input arrives and differs, the sim is restored to that frame and re-run
 *  - a peer more than `maxRollback` frames ahead of the inputs it has waits (stall)
 *  - a checksum of the confirmed state is exchanged every `checksumEvery` frames; on mismatch the
 *    host sends its state and the guest reloads it (resync)
 */

/** Messages on the fast (unordered) channel */
export type FastMsg =
  | { t: 'i'; g: number; s: number; in: number[]; ack: number; fr: number; cf: number; ch: number }
  | { t: 'p'; ts: number }
  | { t: 'q'; ts: number };
/** Messages on the reliable channel (rollback part) */
export type SyncMsg = { t: 'sync'; g: number; f: number; st: SimState };

export interface NetStats {
  rollbacks: number;
  maxDepth: number;
  stalls: number;
  desyncs: number;
  resyncs: number;
  checks: number;
}

export class RollbackSession {
  /** next frame to simulate */
  frame = 0;
  readonly delay: number;
  readonly maxRollback: number;
  private local: number[] = [];
  private remote: number[] = [];
  /** highest frame f such that every remote input 0..f is known */
  private remoteContig = -1;
  /** remote input used when frame f was simulated */
  private used: number[] = [];
  private snaps = new Map<number, SimState>();
  private rollbackFrom = Infinity;
  /** highest local frame the remote has acknowledged */
  private remoteAck = -1;
  private remoteFrame = 0;
  rtt = 0;
  /** match id: packets from an earlier match (late after a rematch) are ignored */
  game: number;
  private myChecks = new Map<number, number>();
  private theirChecks = new Map<number, number>();
  private hostStates = new Map<number, SimState>();
  private lastCheck = 0;
  private lastSent = { f: -1, h: 0 };
  private syncSkip = 0;
  private ticks = 0;
  lastRecv: number;
  readonly stats: NetStats = { rollbacks: 0, maxDepth: 0, stalls: 0, desyncs: 0, resyncs: 0, checks: 0 };
  /** desync log hook (frame, my checksum, theirs) */
  onDesync?: (f: number, mine: number, theirs: number) => void;

  constructor(
    readonly sim: FightSim,
    readonly side: 0 | 1,
    private send: (msg: FastMsg | SyncMsg, reliable: boolean) => void,
    private now: () => number,
    opts: { delay?: number; maxRollback?: number; game?: number } = {},
  ) {
    this.game = opts.game ?? 0;
    this.delay = opts.delay ?? NET.inputDelay;
    this.maxRollback = opts.maxRollback ?? NET.maxRollback;
    for (let f = 0; f < this.delay; f++) this.local[f] = 0;
    this.lastRecv = now();
  }

  get isHost(): boolean {
    return this.side === 0;
  }

  /** Frames the local sim runs ahead of the last confirmed remote input. */
  get predicted(): number {
    return Math.max(0, this.frame - 1 - this.remoteContig);
  }

  /**
   * Start over from frame `f` (after a pause): optionally load the host's state, forget every input
   * and prediction, and take a new match id so packets from before the pause are ignored.
   */
  reset(f: number, st: SimState | null, game: number): void {
    if (st) loadState(this.sim, st);
    this.sim.events = [];
    this.game = game;
    this.frame = f;
    this.local = [];
    this.remote = [];
    this.used = [];
    for (let i = f; i < f + this.delay; i++) this.local[i] = 0;
    // inputs before f are irrelevant now: mark them known so remoteContig starts at f - 1
    this.remoteContig = f - 1;
    this.remoteAck = f - 1;
    this.remoteFrame = f;
    this.snaps.clear();
    this.rollbackFrom = Infinity;
    this.myChecks.clear();
    this.theirChecks.clear();
    this.hostStates.clear();
    this.lastCheck = Math.floor(f / NET.checksumEvery) * NET.checksumEvery;
    this.lastSent = { f: -1, h: 0 };
    this.syncSkip = 0;
    this.lastRecv = this.now();
  }

  /** While paused: a ping keeps the connection (and `lastRecv`) alive without simulating. */
  keepAlive(): void {
    this.send({ t: 'p', ts: this.now() }, false);
  }

  // ------------------------------------------------------------------ receiving

  onMessage(m: FastMsg | SyncMsg): void {
    if ((m.t === 'i' || m.t === 'sync') && m.g !== this.game) return;
    this.lastRecv = this.now();
    switch (m.t) {
      case 'i': {
        for (let i = 0; i < m.in.length; i++) {
          const f = m.s + i;
          if (this.remote[f] !== undefined) continue;
          this.remote[f] = m.in[i];
          if (f < this.frame && this.used[f] !== m.in[i]) this.rollbackFrom = Math.min(this.rollbackFrom, f);
        }
        while (this.remote[this.remoteContig + 1] !== undefined) this.remoteContig++;
        this.remoteAck = Math.max(this.remoteAck, m.ack);
        this.remoteFrame = Math.max(this.remoteFrame, m.fr);
        if (m.cf > 0 && !this.theirChecks.has(m.cf)) {
          this.theirChecks.set(m.cf, m.ch);
          this.compare(m.cf);
        }
        break;
      }
      case 'p':
        this.send({ t: 'q', ts: m.ts }, false);
        break;
      case 'q': {
        const r = this.now() - m.ts;
        this.rtt = this.rtt ? this.rtt * 0.8 + r * 0.2 : r;
        break;
      }
      case 'sync':
        if (!this.isHost) this.resync(m.f, m.st);
        break;
    }
  }

  // ------------------------------------------------------------------ frame

  /**
   * One display step: fix past predictions, then advance one frame unless too far ahead.
   * Returns the events of the newly simulated frame (re-simulated frames produce none).
   */
  tick(localBits: number): FightEvent[] {
    this.ticks++;
    if (this.rollbackFrom < this.frame) this.rollback(this.rollbackFrom);
    this.rollbackFrom = Infinity;
    this.confirmChecks();
    if (this.ticks % NET.pingEvery === 0) this.send({ t: 'p', ts: this.now() }, false);

    let events: FightEvent[] = [];
    if (this.shouldWait()) this.stats.stalls++;
    else {
      this.local[this.frame + this.delay] = localBits;
      this.snaps.set(this.frame, saveState(this.sim));
      this.simulate(this.frame);
      events = this.sim.events;
      this.frame++;
      this.prune();
    }
    this.sendInputs();
    return events;
  }

  private shouldWait(): boolean {
    // too far ahead of what we know from the other side
    if (this.frame - (this.remoteContig + 1) >= this.maxRollback) return true;
    // time sync: the peer that runs ahead gives up a frame now and then
    const theirs = this.remoteFrame + this.rtt / 2 / (1000 / 60);
    const ahead = this.frame - theirs;
    if (ahead >= NET.syncAhead) {
      if (++this.syncSkip >= NET.syncSkipEvery) {
        this.syncSkip = 0;
        return true;
      }
    } else this.syncSkip = 0;
    return false;
  }

  private remoteInput(f: number): number {
    const r = this.remote[f];
    if (r !== undefined) return r;
    // prediction: the opponent keeps doing what he did last
    return this.remote[this.remoteContig] ?? 0;
  }

  private simulate(f: number): void {
    const r = this.remoteInput(f);
    this.used[f] = r;
    const l = this.local[f] ?? 0;
    if (this.side === 0) this.sim.step(l, r);
    else this.sim.step(r, l);
  }

  private rollback(from: number): void {
    const s = this.snaps.get(from);
    if (!s) {
      // should not happen (stalls keep us within the window): treat as a desync
      console.warn(`[net] no snapshot for frame ${from} (at ${this.frame})`);
      return;
    }
    this.stats.rollbacks++;
    this.stats.maxDepth = Math.max(this.stats.maxDepth, this.frame - from);
    loadState(this.sim, s);
    for (let f = from; f < this.frame; f++) {
      if (f > from) this.snaps.set(f, saveState(this.sim));
      this.simulate(f);
    }
    this.sim.events = [];
  }

  private prune(): void {
    const keep = this.frame - this.maxRollback - 4;
    for (const f of this.snaps.keys()) if (f < keep) this.snaps.delete(f);
  }

  private sendInputs(): void {
    const last = this.local.length - 1;
    const start = Math.max(0, this.remoteAck + 1, last - NET.maxInputsPerPacket + 1);
    const inputs = this.local.slice(start, last + 1);
    this.send({ t: 'i', g: this.game, s: start, in: inputs, ack: this.remoteContig, fr: this.frame, cf: this.lastSent.f, ch: this.lastSent.h }, false);
  }

  // ------------------------------------------------------------------ desync check

  /** Checksum every N frames once the state before that frame only depends on confirmed inputs. */
  private confirmChecks(): void {
    const every = NET.checksumEvery;
    for (let F = this.lastCheck + every; F - 1 <= this.remoteContig && F < this.frame; F += every) {
      const s = this.snaps.get(F);
      this.lastCheck = F;
      if (!s) continue;
      const h = checksum(s);
      this.myChecks.set(F, h);
      this.lastSent = { f: F, h };
      this.stats.checks++;
      if (this.isHost) {
        this.hostStates.set(F, s);
        for (const k of this.hostStates.keys()) if (k < F - every * 4) this.hostStates.delete(k);
      }
      this.compare(F);
    }
  }

  private compare(F: number): void {
    const a = this.myChecks.get(F);
    const b = this.theirChecks.get(F);
    if (a === undefined || b === undefined) return;
    this.myChecks.delete(F);
    this.theirChecks.delete(F);
    if (a === b) return;
    this.stats.desyncs++;
    console.warn(`[net] desync at frame ${F}: mine ${a.toString(16)} theirs ${b.toString(16)}`);
    this.onDesync?.(F, a, b);
    if (this.isHost) {
      const st = this.hostStates.get(F);
      if (st) this.send({ t: 'sync', g: this.game, f: F, st }, true);
    }
  }

  /** Guest: reload the host's state at frame F and re-run up to the present with the known inputs. */
  private resync(F: number, st: SimState): void {
    if (F > this.frame) return;
    this.stats.resyncs++;
    loadState(this.sim, st);
    for (let f = F; f < this.frame; f++) {
      this.snaps.set(f, saveState(this.sim));
      this.simulate(f);
    }
    this.sim.events = [];
  }
}
