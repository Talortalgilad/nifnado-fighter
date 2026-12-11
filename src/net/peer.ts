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
export type NetErrorCode = 'not-found' | 'timeout' | 'network' | 'taken' | 'closed' | 'ice';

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

/**
 * ICE servers for WebRTC. A direct connection (STUN) is blocked on many mobile networks (CGNAT), so a
 * TURN relay is needed there: /api/turn (a Vercel function) hands out Metered TURN credentials. If it
 * isn't configured or doesn't answer, STUN only. (PeerJS's own default TURN servers no longer exist.)
 */
const STUN: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }];
let ice: { at: number; p: Promise<RTCIceServer[]> } | null = null;
/** whether the last /api/turn answer included a TURN relay (for the error message) */
export let turnAvailable = false;

export function iceServers(): Promise<RTCIceServer[]> {
  if (ice && Date.now() - ice.at < 10 * 60 * 1000) return ice.p;
  const p = (async () => {
    try {
      const r = await fetch('/api/turn', { signal: AbortSignal.timeout(NET.iceFetchTimeoutMs) });
      const j = (await r.json()) as { iceServers?: RTCIceServer[]; turn?: boolean };
      if (!Array.isArray(j.iceServers) || !j.iceServers.length) throw new Error('bad answer');
      turnAvailable = !!j.turn;
      return j.iceServers;
    } catch {
      turnAvailable = false;
      ice = null; // try again next time
      return STUN;
    }
  })();
  ice = { at: Date.now(), p };
  return p;
}

function peerOptions(servers: RTCIceServer[]) {
  return { debug: 0, config: { iceServers: servers, sdpSemantics: 'unified-plan' } };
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
  private peer: Peer | null = null;
  private opening = false;
  private destroyed = false;
  private pending = new Map<string, Record<string, DataConnection>>();
  onReady: () => void = () => undefined;
  onLink: (l: NetLink) => void = () => undefined;
  onError: (e: NetError) => void = () => undefined;

  constructor(readonly code: string) {
    void this.open();
  }

  private async open(): Promise<void> {
    if (this.opening) return;
    this.opening = true;
    const servers = await iceServers();
    this.opening = false;
    if (this.destroyed) return;
    const peer = new Peer(NET.peerPrefix + this.code, peerOptions(servers));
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
    if (this.destroyed || !this.peer) return;
    if (this.peer.destroyed) void this.open();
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
    this.peer?.destroy();
  }
}

/** Guest: connect to the host's room. */
export function joinRoom(code: string): { link: Promise<NetLink>; cancel: () => void } {
  let peer: Peer | null = null;
  let done = false;
  const link = new Promise<NetLink>((resolve, reject) => {
    const fail = (e: NetError) => {
      if (done) return;
      done = true;
      peer?.destroy();
      reject(e);
    };
    const timer = setTimeout(() => fail(new NetError('timeout')), NET.connectTimeoutMs);
    void iceServers().then((servers) => {
      if (done) return;
      const p = new Peer(peerOptions(servers));
      peer = p;
      p.on('error', (e: { type?: string }) => {
        if (e.type === 'peer-unavailable') fail(new NetError('not-found'));
        else if (e.type === 'network' || e.type === 'server-error' || e.type === 'socket-error') fail(new NetError('network'));
        else if (e.type === 'webrtc') fail(new NetError('ice'));
      });
      p.on('open', async () => {
        const host = NET.peerPrefix + code;
        const k = Math.random().toString(36).slice(2);
        const rel = p.connect(host, { label: 'rel', reliable: true, serialization: 'json', metadata: { k } });
        const fast = p.connect(host, { label: 'fast', reliable: false, serialization: 'json', metadata: { k } });
        // no route between the two devices (direct blocked and no relay): fail now, not at the timeout
        for (const c of [rel, fast]) {
          c.on('iceStateChanged', (st: RTCIceConnectionState) => {
            if (st === 'failed') fail(new NetError('ice'));
          });
          c.on('error', (e: { type?: string }) => {
            if (e.type === 'negotiation-failed') fail(new NetError('ice'));
          });
        }
        await Promise.all([waitOpen(rel), waitOpen(fast)]);
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(new NetLink(p, rel, fast));
      });
    });
  });
  return {
    link,
    cancel: () => {
      done = true;
      peer?.destroy();
    },
  };
}
