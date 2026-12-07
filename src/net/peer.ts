import Peer, { type DataConnection } from 'peerjs';
import NET from '../data/net.json';

/**
 * Peer-to-peer link over WebRTC data channels (PeerJS: free public signalling server, Google STUN,
 * PeerJS public TURN as fallback). Two channels: "rel" (reliable, ordered) for lobby/control and
 * resync, "fast" (unordered) for inputs, which are sent redundantly so a lost packet doesn't matter.
 *
 * Test hook: ?netsim=LATENCY,LOSS adds LATENCY ms (one way, ±15% jitter) to everything sent and drops
 * LOSS % of the fast packets.
 */
export type NetErrorCode = 'not-found' | 'timeout' | 'network' | 'taken' | 'closed';

export class NetError extends Error {
  constructor(readonly code: NetErrorCode, msg?: string) {
    super(msg ?? code);
  }
}

const SIM = (() => {
  const v = new URLSearchParams(location.search).get('netsim');
  if (!v) return null;
  const [lat, loss] = v.split(',').map(Number);
  return { latency: lat || 0, loss: (loss || 0) / 100 };
})();

export class NetLink {
  onMessage: (m: any, reliable: boolean) => void = () => undefined;
  onClose: () => void = () => undefined;
  closed = false;

  constructor(
    private peer: Peer,
    private rel: DataConnection,
    private fast: DataConnection,
    /** guest links own their Peer; the host's Peer outlives every link (a guest can come back) */
    private ownsPeer = true,
  ) {
    const recv = (reliable: boolean) => (data: unknown) => {
      if (!this.closed) this.onMessage(data, reliable);
    };
    rel.on('data', recv(true));
    fast.on('data', recv(false));
    const end = () => this.close();
    rel.on('close', end);
    fast.on('close', end);
    peer.on('disconnected', () => undefined); // signalling lost: the data channels keep working
    rel.on('error', end);
  }

  send(m: unknown, reliable: boolean): void {
    if (this.closed) return;
    const c = reliable ? this.rel : this.fast;
    if (SIM) {
      if (!reliable && Math.random() < SIM.loss) return;
      const ms = SIM.latency * (reliable ? 1 : 0.85 + Math.random() * 0.3);
      setTimeout(() => !this.closed && c.open && c.send(m), ms);
      return;
    }
    if (c.open) c.send(m);
  }

  /** Test hook: what a phone does to a page in the background (channels and signalling dropped). */
  kill(): void {
    try {
      this.peer.disconnect();
    } catch {
      /* ignore */
    }
    this.close();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.rel.close();
      this.fast.close();
      if (this.ownsPeer) this.peer.destroy();
    } catch {
      /* already gone */
    }
    this.onClose();
  }
}

export function makeRoomCode(): string {
  const a = NET.roomCodeAlphabet;
  let s = '';
  const r = crypto.getRandomValues(new Uint32Array(NET.roomCodeLength));
  for (const x of r) s += a[x % a.length];
  return s;
}

export function normalizeCode(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function waitOpen(c: DataConnection): Promise<void> {
  return c.open ? Promise.resolve() : new Promise((res) => c.once('open', () => res()));
}

/**
 * Host: one Peer registered under the room code for the whole online session. Every guest connection
 * pair (rel + fast, grouped by the guest's attempt key) becomes a new NetLink, so a guest whose
 * phone dropped the connection can come back into the same room.
 */
export class HostRoom {
  private peer!: Peer;
  private destroyed = false;
  private pending = new Map<string, Record<string, DataConnection>>();
  onReady: () => void = () => undefined;
  onLink: (l: NetLink) => void = () => undefined;
  onError: (e: NetError) => void = () => undefined;

  constructor(readonly code: string) {
    this.open();
  }

  private open(): void {
    const peer = new Peer(NET.peerPrefix + this.code, { debug: 0 });
    this.peer = peer;
    peer.on('open', () => this.onReady());
    peer.on('error', (e: { type?: string }) => {
      if (this.destroyed) return;
      if (e.type === 'unavailable-id') this.onError(new NetError('taken'));
      else if (e.type === 'network' || e.type === 'server-error' || e.type === 'socket-error') this.onError(new NetError('network'));
    });
    peer.on('connection', async (c) => {
      const key = (c.metadata as { k?: string } | undefined)?.k ?? 'x';
      const pair = this.pending.get(key) ?? {};
      this.pending.set(key, pair);
      pair[c.label] = c;
      await waitOpen(c);
      if (pair.rel?.open && pair.fast?.open && !this.destroyed) {
        this.pending.delete(key);
        this.onLink(new NetLink(peer, pair.rel, pair.fast, false));
      }
    });
  }

  /** Back from the background: make sure the room is still registered with the signalling server. */
  ensure(): void {
    if (this.destroyed) return;
    if (this.peer.destroyed) this.open();
    else if (this.peer.disconnected) {
      try {
        this.peer.reconnect();
      } catch {
        /* retried on the next call */
      }
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.peer.destroy();
  }
}

/** Guest: connect to the host's room. */
export function joinRoom(code: string): { link: Promise<NetLink>; cancel: () => void } {
  const peer = new Peer({ debug: 0 });
  let done = false;
  const link = new Promise<NetLink>((resolve, reject) => {
    const fail = (e: NetError) => {
      if (done) return;
      done = true;
      peer.destroy();
      reject(e);
    };
    const timer = setTimeout(() => fail(new NetError('timeout')), NET.connectTimeoutMs);
    peer.on('error', (e: { type?: string }) => {
      if (e.type === 'peer-unavailable') fail(new NetError('not-found'));
      else if (e.type === 'network' || e.type === 'server-error' || e.type === 'socket-error' || e.type === 'webrtc') fail(new NetError('network'));
    });
    peer.on('open', async () => {
      const host = NET.peerPrefix + code;
      const k = Math.random().toString(36).slice(2);
      const rel = peer.connect(host, { label: 'rel', reliable: true, serialization: 'json', metadata: { k } });
      const fast = peer.connect(host, { label: 'fast', reliable: false, serialization: 'json', metadata: { k } });
      await Promise.all([waitOpen(rel), waitOpen(fast)]);
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(new NetLink(peer, rel, fast));
    });
  });
  return {
    link,
    cancel: () => {
      done = true;
      peer.destroy();
    },
  };
}
