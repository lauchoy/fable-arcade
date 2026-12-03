/* The Thirteen - one-file backend: static files + anonymous progress sync.
   Zero npm dependencies. Node >= 22 (node:sqlite). Run: node server/server.mjs
   There is no account, no PII and no auth: a player is a random 16-char code. */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createProgressHandler, json, preserveSavedAwards } from './progress.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.map': 'application/json', '.glb': 'model/gltf-binary'
};
const DENY = /^(\/(data|server|tests|scripts|migrations|node_modules|\.git)(\/|$)|\/\.|package(-lock)?\.json$|.*\.(sqlite|log)$)/i;

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'progress.sqlite'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA busy_timeout = 3000;
  CREATE TABLE IF NOT EXISTS players (
    id TEXT PRIMARY KEY,
    doc TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    synced_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS scores (
    player_id TEXT NOT NULL,
    game_id TEXT NOT NULL,
    best INTEGER NOT NULL DEFAULT 0,
    stars INTEGER NOT NULL DEFAULT 0,
    plays INTEGER NOT NULL DEFAULT 0,
    completed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (player_id, game_id)
  );
  CREATE INDEX IF NOT EXISTS idx_scores_game_best ON scores(game_id, best DESC);
`);

const upsertPlayer = db.prepare(`INSERT INTO players (id, doc, updated_at, synced_at)
  VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET doc=excluded.doc,
  updated_at=excluded.updated_at, synced_at=excluded.synced_at`);
const getPlayer = db.prepare('SELECT doc, updated_at FROM players WHERE id = ?');
const upsertScore = db.prepare(`INSERT INTO scores (player_id, game_id, best, stars, plays, completed)
  VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(player_id, game_id) DO UPDATE SET
  best=MAX(best, excluded.best), stars=MAX(stars, excluded.stars),
  plays=MAX(plays, excluded.plays), completed=MAX(completed, excluded.completed)`);
/* Tiny fixed-window rate limiter. No state beyond the current window, so it
   stays cheap even with 100k distinct player codes. */
const buckets = new Map();
let windowStart = Date.now();
function limited(key, max) {
  const now = Date.now();
  if (now - windowStart > 60000) { buckets.clear(); windowStart = now; }
  const n = (buckets.get(key) || 0) + 1;
  buckets.set(key, n);
  return n > max ? Math.max(1, Math.ceil((windowStart + 60000 - now) / 1000)) : 0;
}

const totals = db.prepare(`SELECT COUNT(DISTINCT player_id) players, COALESCE(SUM(plays),0) plays,
  COALESCE(SUM(completed),0) completed FROM scores`);
const byGame = db.prepare(`SELECT game_id, SUM(plays) plays, SUM(completed) cleared, MAX(best) best
  FROM scores GROUP BY game_id`);
const gameLeaders = db.prepare('SELECT player_id, game_id, best, stars FROM scores WHERE game_id=? ORDER BY best DESC, player_id LIMIT 10');
const globalLeaders = db.prepare('SELECT player_id, game_id, best, stars FROM scores WHERE best>0 ORDER BY best DESC, player_id LIMIT 12');
const playerCount = db.prepare('SELECT COUNT(*) n FROM players');

const api = createProgressHandler({
  countPlayers: () => playerCount.get().n,
  stats: () => [totals.get(), byGame.all()],
  leaderboard: game => game ? gameLeaders.all(game) : globalLeaders.all(),
  get(id) {
    const row = getPlayer.get(id);
    return row && { ...row, doc: JSON.parse(row.doc) };
  },
  put(id, doc, now) {
    const existing = getPlayer.get(id);
    if (existing && existing.updated_at > doc.updatedAt) return JSON.parse(existing.doc);
    db.exec('BEGIN');
    try {
      preserveSavedAwards(doc, existing && JSON.parse(existing.doc));
      upsertPlayer.run(id, JSON.stringify(doc), doc.updatedAt, now);
      for (const [gameId, g] of Object.entries(doc.games)) {
        upsertScore.run(id, gameId, g.best, g.stars, g.plays, g.completed ? 1 : 0);
      }
      db.exec('COMMIT');
    } catch (err) { db.exec('ROLLBACK'); throw err; }
  }
}, {
  rateLimit(req, id) {
    if (id !== undefined) {
      if (!id) return 0;
      return req.method === 'PUT' ? limited(id + ':write', 180) : limited(id + ':read', 300);
    }
    const ip = req.socket.remoteAddress || 'local';
    const loopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
    return limited(ip + ':all', loopback ? 1000000 : 6000);
  }
});

function statics(req, res, url) {
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch (e) { return json(res, 400, { ok: false, error: 'bad path' }); }
  if (pathname === '/') pathname = '/index.html';
  if (pathname === '/favicon.ico') pathname = '/assets/favicon.svg'; // no favicon 404s for top-level game pages
  if (DENY.test(pathname)) return json(res, 403, { ok: false, error: 'forbidden' });
  const file = path.resolve(ROOT, '.' + pathname);
  if (!file.startsWith(ROOT + path.sep) && file !== ROOT) return json(res, 403, { ok: false, error: 'forbidden' });
  const ext = path.extname(file).toLowerCase();
  const type = MIME[ext];
  if (!type) return json(res, 404, { ok: false, error: 'not found' });
  let st;
  try { st = fs.statSync(file); } catch (e) { return json(res, 404, { ok: false, error: 'not found' }); }
  if (!st.isFile()) return json(res, 404, { ok: false, error: 'not found' });
  res.writeHead(200, {
    'content-type': type,
    'content-length': st.size,
    'cache-control': ext === '.html' ? 'no-cache' : (ext === '.js' || ext === '.css' ? 'public, max-age=300' : 'public, max-age=86400'),
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'self'"
  });
  if (req.method === 'HEAD') { res.end(); return; }
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    void api(req, res);
  } else if (req.method === 'GET' || req.method === 'HEAD') {
    try { statics(req, res, url); } catch (err) { console.error('static error', err); json(res, 500, { ok: false, error: 'server error' }); }
  } else json(res, 405, { ok: false, error: 'method not allowed' });
});
server.requestTimeout = 15000;
server.headersTimeout = 20000;
server.listen(PORT, HOST, () => {
  console.log(`The Thirteen: http://localhost:${server.address().port}  (data: ${DATA_DIR})`);
});
function shutdown() { server.close(() => { try { db.close(); } catch (e) {} process.exit(0); }); }
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
