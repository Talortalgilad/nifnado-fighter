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

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.rel.close();
      this.fast.close();
      this.peer.destroy();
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

/** Host: register the room code with the signalling server; resolves once a guest is connected. */
export function hostRoom(code: string, onReady: () => void): { link: Promise<NetLink>; cancel: () => void } {
  const peer = new Peer(NET.peerPrefix + code, { debug: 0 });
  let cancelled = false;
  const link = new Promise<NetLink>((resolve, reject) => {
    const conns: Record<string, DataConnection> = {};
    peer.on('open', () => onReady());
    peer.on('error', (e: { type?: string }) => {
      if (e.type === 'unavailable-id') reject(new NetError('taken'));
      else if (e.type === 'network' || e.type === 'server-error' || e.type === 'socket-error') reject(new NetError('network'));
    });
    peer.on('connection', async (c) => {
      if (conns[c.label]) return c.close(); // the room is full
      conns[c.label] = c;
      await waitOpen(c);
      if (conns.rel?.open && conns.fast?.open && !cancelled) resolve(new NetLink(peer, conns.rel, conns.fast));
    });
  });
  return {
    link,
    cancel: () => {
      cancelled = true;
      peer.destroy();
    },
  };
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
      const rel = peer.connect(host, { label: 'rel', reliable: true, serialization: 'json' });
      const fast = peer.connect(host, { label: 'fast', reliable: false, serialization: 'json' });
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
