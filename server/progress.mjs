const MAX_BODY = 32 * 1024;
const SCORE_CAPS = {
  delphi: 2000, 'tile-river': 10000, tarn: 3000, comb: 3000, 'many-hands': 6000,
  'the-seed': 5000, 'fast-lens': 3000, 'crystal-tumbler': 3000, 'cork-gallery': 12000,
  'shareware-1996': 5000, 'under-the-glass': 15000, 'box-fort': 12000, breakwater: 15000
};
const GAME_IDS = new Set(Object.keys(SCORE_CAPS));
function clampNum(v, max = 99999999) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.min(max, Math.round(n))) : 0;
}
function validCode(id) { return typeof id === 'string' && /^[A-Z0-9]{8,16}$/.test(id); }
function sanitize(raw, id, capScores) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const games = {};
  const input = (src.games && typeof src.games === 'object') ? src.games : {};
  for (const gameId of GAME_IDS) {
    const g = input[gameId];
    if (!g || typeof g !== 'object') continue;
    games[gameId] = {
      plays: clampNum(g.plays, 100000),
      best: clampNum(g.best, capScores ? SCORE_CAPS[gameId] : undefined),
      stars: clampNum(g.stars, 3),
      completed: !!g.completed,
      checkpoints: Array.isArray(g.checkpoints)
        ? g.checkpoints.filter(k => typeof k === 'string').slice(0, 64).map(k => k.slice(0, 48)) : [],
      seconds: clampNum(g.seconds),
      lastPlayed: clampNum(g.lastPlayed, 4102444800000)
    };
  }
  return {
    v: 1, playerId: id, updatedAt: clampNum(src.updatedAt, 4102444800000),
    games, achievements: []
  };
}
export function preserveSavedAwards(doc, existing) {
  if (!existing) return;
  for (const [gameId, saved] of Object.entries(existing.games)) {
    const incoming = doc.games[gameId];
    if (!incoming) {
      if (saved.completed || saved.stars) doc.games[gameId] = saved;
    } else {
      incoming.completed = incoming.completed || saved.completed;
      incoming.best = Math.max(incoming.best, saved.best);
      incoming.stars = Math.max(incoming.stars, saved.stars);
    }
  }
}

function json(res, code, body, extra = {}) {
  const data = JSON.stringify(body);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(data),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    ...extra
  });
  res.end(data);
}
async function readBody(req) {
  if (Number(req.headers['content-length']) > MAX_BODY) {
    req.resume();
    throw new Error('too large');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BODY) { req.resume(); throw new Error('too large'); }
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new Error('bad json'); }
}

function limitedResponse(res, retryAfter) {
  return json(res, 429, { ok: false, error: 'rate limit' }, { 'retry-after': String(retryAfter) });
}

export function createProgressHandler(store, { rateLimit = () => 0, cachePublic = false, capScores = false } = {}) {
  async function dispatch(req, res) {
    const parts = new URL(req.url, 'http://localhost').pathname.split('/').filter(Boolean);
    const globalRetry = await rateLimit(req);
    if (globalRetry) return limitedResponse(res, globalRetry);
    const publicCache = cachePublic ? { 'cache-control': 'public, max-age=0, s-maxage=10, stale-while-revalidate=30' } : {};
    if (parts[1] === 'health' && req.method === 'GET') {
      return json(res, 200, { ok: true, players: await store.countPlayers(), uptime: process.uptime() });
    }
    if (parts[1] === 'stats' && req.method === 'GET') {
      const [totals, byGame] = await store.stats();
      const games = Object.fromEntries(byGame.map(r => [r.game_id, { plays: r.plays, cleared: r.cleared, best: r.best }]));
      return json(res, 200, { ok: true, players: totals.players, plays: totals.plays, completions: totals.completed, games }, publicCache);
    }
    if (parts[1] === 'leaderboard' && req.method === 'GET') {
      const game = GAME_IDS.has(parts[2]) ? parts[2] : null;
      const rows = await store.leaderboard(game);
      return json(res, 200, { ok: true, rows: rows.map(r => ({
        player: r.player_id.slice(0, 4) + '…' + r.player_id.slice(-2), game: r.game_id,
        score: r.best, stars: r.stars
      })) }, publicCache);
    }
    if (parts[1] !== 'progress' || !parts[2]) return json(res, 404, { ok: false, error: 'not found' });
    const id = parts[2].toUpperCase();
    if (req.method === 'GET' || req.method === 'PUT') {
      const retryAfter = await rateLimit(req, validCode(id) ? id : null);
      if (retryAfter) return limitedResponse(res, retryAfter);
    }
    if (!validCode(id)) return json(res, 400, { ok: false, error: 'bad player code' });
    if (req.method === 'GET') {
      const row = await store.get(id);
      if (!row) return json(res, 200, { ok: true, found: false, doc: null });
      return json(res, 200, { ok: true, found: true, doc: row.doc, syncedAt: row.updated_at });
    }
    if (req.method === 'PUT') {
      let raw;
      try { raw = await readBody(req); }
      catch (err) {
        if (err.message === 'too large') return json(res, 413, { ok: false, error: 'too large' });
        return json(res, 400, { ok: false, error: 'bad json' });
      }
      const doc = sanitize(raw, id, capScores);
      const now = Date.now();
      doc.updatedAt = Math.min(doc.updatedAt, now + 60000);
      const kept = await store.put(id, doc, now);
      if (kept) return json(res, 200, { ok: true, doc: kept, newer: false, kept: 'server' });
      return json(res, 200, { ok: true, doc, newer: true, syncedAt: now });
    }
    return json(res, 405, { ok: false, error: 'method not allowed' });
  }

  return async function handleProgress(req, res) {
    try { await dispatch(req, res); }
    catch { json(res, 503, { ok: false, error: 'server error' }); }
  };
}

export { json };
