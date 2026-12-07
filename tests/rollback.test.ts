import { describe, expect, it } from 'vitest';
import { Rng } from '../src/core/rng';
import { CHARS } from '../src/fight/config';
import { FightSim } from '../src/fight/sim';
import { RollbackSession, type FastMsg, type SyncMsg } from '../src/net/rollback';
import { randomPlayer } from './netstate.test';
import { saveState } from '../src/net/state';

type Msg = FastMsg | SyncMsg;
declare const process: { stdout: { write(s: string): void } };

/** Two peers on a virtual clock, with one-way latency, jitter and loss on the fast channel. */
function pair(opts: { latency: number; jitter: number; loss: number; seed: number; startGap?: number }) {
  let now = 0;
  const net = new Rng(opts.seed);
  const queue: { at: number; to: 0 | 1; m: Msg }[] = [];
  const sims = [new FightSim(CHARS.tal, CHARS.yoni, { seed: 77 }), new FightSim(CHARS.tal, CHARS.yoni, { seed: 77 })];
  const mkSend = (from: 0 | 1) => (m: Msg, reliable: boolean) => {
    if (!reliable && net.chance(opts.loss)) return;
    // the reliable channel is ordered: no jitter (TCP-like), the fast one can reorder
    const at = now + opts.latency + (reliable ? 0 : net.next() * opts.jitter);
    queue.push({ at, to: (1 - from) as 0 | 1, m: JSON.parse(JSON.stringify(m)) });
  };
  const s = [0, 1].map((i) => new RollbackSession(sims[i], i as 0 | 1, mkSend(i as 0 | 1), () => now)) as [RollbackSession, RollbackSession];
  const players = [randomPlayer(opts.seed + 1), randomPlayer(opts.seed + 2)];
  const startAt = [0, opts.startGap ?? 140];
  const ctl = { paused: false };
  const step = () => {
    now += 1000 / 60;
    queue.sort((a, b) => a.at - b.at);
    while (queue.length && queue[0].at <= now) {
      const q = queue.shift()!;
      s[q.to].onMessage(q.m);
    }
    if (!ctl.paused) for (const i of [0, 1]) if (now >= startAt[i]) s[i].tick(players[i]());
  };
  return { s, sims, step, now: () => now, ctl };
}

describe('rollback netcode', () => {
  it('a full match at 100 ms latency with jitter and 5% loss: no desync, both see the same fight', () => {
    const { s, sims, step } = pair({ latency: 100, jitter: 30, loss: 0.05, seed: 11 });
    let n = 0;
    while (n++ < 60 * 60 * 10 && (sims[0].matchWinner === null || sims[1].matchWinner === null)) step();
    expect(sims[0].matchWinner).not.toBeNull();
    expect(sims[0].matchWinner).toBe(sims[1].matchWinner);
    for (const p of s) {
      expect(p.stats.desyncs).toBe(0);
      expect(p.stats.maxDepth).toBeLessThanOrEqual(p.maxRollback);
    }
    expect(s[0].stats.checks).toBeGreaterThan(60);
    expect(s[0].stats.rollbacks).toBeGreaterThan(10); // prediction really was corrected
    // the two peers stay within a few frames of each other
    expect(Math.abs(s[0].frame - s[1].frame)).toBeLessThan(12);
    process.stdout.write(`\nrollback: frames ${s[0].frame}/${s[1].frame} · rollbacks ${s[0].stats.rollbacks}/${s[1].stats.rollbacks} · max depth ${s[0].stats.maxDepth} · stalls ${s[0].stats.stalls}/${s[1].stats.stalls} · checks ${s[0].stats.checks} · rtt ${s[0].rtt.toFixed(0)}\n`);
  });

  it('a corrupted guest state is detected by the checksum and repaired from the host', () => {
    const { s, sims, step } = pair({ latency: 60, jitter: 10, loss: 0.02, seed: 21 });
    for (let i = 0; i < 600; i++) step();
    sims[1].f[0].health -= 37; // something went wrong on the guest
    for (let i = 0; i < 600; i++) step();
    expect(s[1].stats.desyncs + s[0].stats.desyncs).toBeGreaterThan(0);
    expect(s[1].stats.resyncs).toBeGreaterThan(0);
    const d0 = s[0].stats.desyncs;
    for (let i = 0; i < 900; i++) step();
    expect(s[0].stats.desyncs).toBe(d0); // in sync again
  });

  it('pause mid-fight, then resume from the host state (as after a phone went to the background): no desync', () => {
    const { s, sims, step, ctl } = pair({ latency: 80, jitter: 20, loss: 0.03, seed: 31 });
    for (let i = 0; i < 900; i++) step();
    // the guest froze: nothing is simulated on either side for 20 s; old packets are still in flight
    ctl.paused = true;
    for (let i = 0; i < 60 * 20; i++) step();
    // the host sends its state with a new match id, both reset to it
    const st = JSON.parse(JSON.stringify(saveState(sims[0])));
    const f = s[0].frame;
    s[0].reset(f, null, 999);
    s[1].reset(f, st, 999);
    // a late packet from before the pause must be ignored
    s[1].onMessage({ t: 'i', g: 77, s: f, in: [0xff, 0xff, 0xff], ack: 0, fr: f, cf: 0, ch: 0 });
    ctl.paused = false;
    let n = 0;
    while (n++ < 60 * 60 * 10 && (sims[0].matchWinner === null || sims[1].matchWinner === null)) step();
    expect(sims[0].matchWinner).not.toBeNull();
    expect(sims[0].matchWinner).toBe(sims[1].matchWinner);
    expect(s[0].stats.desyncs + s[1].stats.desyncs).toBe(0);
    expect(s[0].stats.checks).toBeGreaterThan(20);
  });
});
