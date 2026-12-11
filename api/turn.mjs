// Vercel serverless function: GET /api/turn → { iceServers, turn }
// Fetches short-lived TURN credentials from Metered (free plan). The key lives only in the Vercel
// environment variables METERED_API_KEY and METERED_APP (the app name: "<name>.metered.live").
// Without them it answers with STUN only, and the game still works where a direct connection does.
const STUN = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }];
let cache = null; // { at, servers }

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const key = process.env.METERED_API_KEY;
  const app = (process.env.METERED_APP || '').replace(/\.metered\.live$/, '').replace(/^https?:\/\//, '');
  if (!key || !app) return res.status(200).json({ iceServers: STUN, turn: false, reason: 'not-configured' });
  try {
    if (!cache || Date.now() - cache.at > 10 * 60 * 1000) {
      const r = await fetch(`https://${app}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(4000) });
      if (!r.ok) throw new Error(`metered ${r.status}`);
      const servers = await r.json();
      if (!Array.isArray(servers) || !servers.length) throw new Error('metered: empty');
      cache = { at: Date.now(), servers };
    }
    return res.status(200).json({ iceServers: [...STUN, ...cache.servers.filter((s) => String(s.urls).startsWith('turn'))], turn: true });
  } catch (e) {
    return res.status(200).json({ iceServers: STUN, turn: false, reason: String(e.message || e) });
  }
}
