import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createPool } from '../server/postgres.mjs';
import { importProgress } from '../scripts/import-progress.mjs';
import { createPostgresRateLimit, vercelClientIP } from '../server/rate-limit.mjs';

assert.equal(vercelClientIP({ 'x-forwarded-for': '192.0.2.22', 'x-real-ip': '192.0.2.22' }), 'unknown');
assert.equal(vercelClientIP({ 'x-vercel-forwarded-for': '192.0.2.22, 192.0.2.23' }), 'unknown');
assert.equal(vercelClientIP({ 'x-vercel-forwarded-for': '192.0.2.22' }), '192.0.2.22');
assert.equal(vercelClientIP({ 'x-vercel-forwarded-for': '2001:0db8:0:0:0:0:0:22' }), '[2001:db8::22]');

const databaseUrl = new URL(process.env.TEST_DATABASE_URL);
const admin = createPool(databaseUrl.href);
const name = 'fable_contract_' + process.pid;
const dataDir = await mkdtemp(path.join(tmpdir(), 'fable-contract-'));
let child, pgServer, db, created;

function client(base) {
  return async (route, { status = 200, cache = 'no-store', method = 'GET', raw } = {}) => {
    const res = await fetch(base + '/api/' + route, {
      method, body: raw, duplex: 'half', headers: raw !== undefined ? { 'content-type': 'application/json' } : undefined
    });
    const body = await res.json();
    assert.equal(res.status, status, route);
    assert.equal(res.headers.get('cache-control'), cache, route);
    if (status === 429) assert.match(res.headers.get('retry-after'), /^(?:[1-9]|[1-5]\d|60)$/);
    return body;
  };
}
function put(api, code, doc, status = 200) {
  return api('progress/' + code, { method: 'PUT', raw: JSON.stringify(doc), status });
}
const id = 'TEST0001';
const baseline = {
  updatedAt: 1234, achievements: ['ignored'], playerId: 'WRONG',
  games: {
    delphi: { plays: 100500, best: 21.5, stars: 9, completed: 1, seconds: -5, lastPlayed: 8000000000000, checkpoints: ['x'.repeat(52), 42] },
    'tile-river': { plays: 1, best: 0 },
    fake: { best: 99999 }
  }
};
const latest = { updatedAt: 1235, games: { delphi: { completed: true, best: 2 } } };
const publicCache = 'public, max-age=0, s-maxage=10, stale-while-revalidate=30';
const expectedStats = {
  ok: true, players: 1, plays: 100001, completions: 1,
  games: { delphi: { plays: 100000, cleared: 1, best: 22 }, 'tile-river': { plays: 1, cleared: 0, best: 0 } }
};

async function checkContract(api, cache) {
  const health = await api('health');
  assert.equal(health.players, 0);
  assert.ok(health.ok && health.uptime >= 0);
  assert.deepEqual(await api('stats', { cache }), { ok: true, players: 0, plays: 0, completions: 0, games: {} });
  assert.deepEqual(await api('progress/' + id), { ok: true, found: false, doc: null });
  assert.deepEqual(await api('missing', { status: 404 }), { ok: false, error: 'not found' });
  assert.deepEqual(await api('progress/short', { status: 400 }), { ok: false, error: 'bad player code' });
  assert.deepEqual(await api('progress/' + id, { method: 'POST', status: 405 }), { ok: false, error: 'method not allowed' });
  assert.deepEqual(await api('progress/' + id, { method: 'PUT', raw: '{', status: 400 }), { ok: false, error: 'bad json' });
  assert.deepEqual(await api('progress/' + id, { method: 'PUT', raw: 'x'.repeat(32769), status: 413 }), { ok: false, error: 'too large' });
  async function* streamedBody() {
    yield 'x'.repeat(16384);
    yield 'x'.repeat(16385);
  }
  assert.deepEqual(await api('progress/' + id, { method: 'PUT', raw: streamedBody(), status: 413 }), { ok: false, error: 'too large' });

  const first = await put(api, id.toLowerCase(), baseline);
  assert.ok(first.ok && first.newer && first.syncedAt >= first.doc.updatedAt);
  assert.deepEqual(first.doc, {
    v: 1, playerId: id, updatedAt: 1234, achievements: [],
    games: {
      delphi: { plays: 100000, best: 22, stars: 3, completed: true, seconds: 0, lastPlayed: 4102444800000, checkpoints: ['x'.repeat(48)] },
      'tile-river': { plays: 1, best: 0, stars: 0, completed: false, seconds: 0, lastPlayed: 0, checkpoints: [] }
    }
  });
  const second = await put(api, id, latest);
  const stale = await put(api, id, { updatedAt: 1234, games: { delphi: { best: 999 } } });
  assert.deepEqual(stale, { ok: true, doc: second.doc, newer: false, kept: 'server' });
  const equal = await put(api, id, latest);
  assert.equal(equal.newer, true);
  assert.deepEqual(await api('progress/' + id), { ok: true, found: true, doc: second.doc, syncedAt: 1235 });
  assert.deepEqual(await api('stats', { cache }), expectedStats);
  const leaderboard = { ok: true, rows: [{ player: 'TEST…01', game: 'delphi', score: 22, stars: 3 }] };
  for (const route of ['leaderboard', 'leaderboard/delphi', 'leaderboard/unknown']) {
    assert.deepEqual(await api(route, { cache }), leaderboard);
  }
  assert.equal((await api('leaderboard/tile-river', { cache })).rows[0].score, 0);
  assert.equal((await api('health')).players, 1);
}

async function checkSavedAwards(api, cache) {
  const code = 'AWARDS01';
  const award = { completed: true, stars: 2, best: 500 };
  const first = await put(api, code, { updatedAt: 4000, games: {
    delphi: { ...award, stars: 3 },
    tarn: award,
    comb: { stars: 1 },
    'box-fort': award,
    'tile-river': { plays: 1 },
  } });
  const next = await put(api, code, { updatedAt: 4001, games: {
    delphi: { completed: true, stars: 1, best: 400 },
    tarn: { best: 800, plays: 2 },
  } });
  assert.equal(next.newer, true);
  const games = next.doc.games;
  assert.equal(games.delphi.stars, 3);
  assert.equal(games.delphi.best, 500);
  const { completed, stars, best, plays } = games.tarn;
  assert.deepEqual({ completed, stars, best, plays }, { ...award, best: 800, plays: 2 });
  assert.deepEqual((await api('leaderboard/tarn', { cache })).rows[0],
    { player: 'AWAR…01', game: 'tarn', score: 800, stars: 2 });
  assert.deepEqual(games.comb, first.doc.games.comb);
  assert.deepEqual(games['box-fort'], first.doc.games['box-fort']);
  assert.equal(games['tile-river'], undefined);
  assert.deepEqual((await api('progress/' + code)).doc, next.doc);
  const stale = await put(api, code, { updatedAt: 4000, games: { 'fast-lens': award } });
  assert.equal(stale.newer, false);
  assert.deepEqual(stale.doc, next.doc);
}

async function avoidWindowBoundary(pool) {
  const { rows: [clock] } = await pool.query('SELECT extract(second FROM statement_timestamp())::int AS second');
  if (clock.second >= 55) await new Promise(resolve => setTimeout(resolve, (61 - clock.second) * 1000));
}

async function checkSharedLimits(poolA, poolB) {
  const options = { limits: { readsPerIP: 16, writesPerIP: 24, writesPerCode: 8 }, random: () => 1 };
  const instances = [poolA, poolB].map(pool => createPostgresRateLimit(pool, options));
  const hit = (n, method, ip, code) => instances[n % 2]({ method, headers: { 'x-vercel-forwarded-for': ip } }, code);
  await avoidWindowBoundary(poolA);

  let good = 0;
  await Promise.all(Array.from({ length: 32 }, async (_, i) => {
    const ip = '192.0.2.' + (1 + Math.floor(i / 4)), code = 'GOOD' + String(i).padStart(4, '0');
    assert.equal(await hit(i, 'GET', ip, code), 0);
    good++;
    for (let write = 0; write < 3; write++) {
      assert.equal(await hit(i + write, 'PUT', ip, code), 0);
      good++;
    }
  }));
  async function countBlocked(n, method, ip, code) {
    const retries = await Promise.all(Array.from({ length: n }, (_, i) =>
      hit(i, method, typeof ip === 'function' ? ip(i) : ip, typeof code === 'function' ? code(i) : code)));
    return retries.filter(retry => retry >= 1 && retry <= 60).length;
  }
  assert.equal(await countBlocked(24, 'GET', '198.51.100.1', i => 'GUESS' + String(i).padStart(3, '0')), 8);
  assert.equal(await countBlocked(32, 'PUT', '198.51.100.1', i => 'FLOOD' + String(i).padStart(3, '0')), 8);
  assert.equal(await countBlocked(16, 'PUT', i => '203.0.113.' + (i + 1), 'SHARED01'), 8);
  console.log(`Shared Postgres limiter (two pools): ${good}/128 legitimate requests allowed, 24 abusive requests blocked across read-IP, write-IP and write-code buckets.`);

  await poolA.query("UPDATE progress_rate_limits SET window_start = now() - interval '2 minutes'");
  const cleanup = createPostgresRateLimit(poolB, { ...options, random: () => 0 });
  assert.equal(await cleanup({ method: 'GET', headers: { 'x-vercel-forwarded-for': '198.51.100.1' } }, 'GUESS000'), 0);
  const { rows: [expired] } = await poolA.query("SELECT count(*)::int AS n FROM progress_rate_limits WHERE window_start < now() - interval '2 minutes'");
  assert.equal(expired.n, 0);
}

try {
  await admin.query('CREATE DATABASE ' + name);
  created = true;
  databaseUrl.pathname = '/' + name;
  db = createPool(databaseUrl.href);
  child = spawn(process.execPath, ['server/server.mjs'], {
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'inherit']
  });
  const [ready] = await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(([code]) => { throw new Error('SQLite server exited: ' + code); })
  ]);
  const base = ready.toString().match(/http:\/\/localhost:(\d+)/);
  await checkContract(client('http://127.0.0.1:' + base[1]), 'no-store');
  console.log('SQLite: HTTP contract, validation, timestamp and score semantics.');

  const { createHandler } = await import('../api/progress-service.mjs');
  const handler = createHandler(db);
  pgServer = http.createServer(async (req, res) => {
    const body = ['GET', 'HEAD'].includes(req.method) ? undefined : req;
    const url = new URL(req.url, 'http://localhost');
    url.searchParams.set('arcadeRoute', url.pathname.slice('/api/'.length));
    url.pathname = '/api/progress-service';
    const response = await handler(new Request(url, {
      method: req.method, headers: req.headers, body, duplex: 'half'
    }));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  }).listen(0, '127.0.0.1');
  await once(pgServer, 'listening');
  const api = client('http://127.0.0.1:' + pgServer.address().port);
  const unavailable = { ok: false, error: 'server error' };
  for (const route of ['health', 'stats', 'leaderboard', 'leaderboard/delphi', 'progress/' + id]) {
    assert.deepEqual(await api(route, { status: 503 }), unavailable);
  }
  assert.deepEqual(await put(api, id, baseline, 503), unavailable);
  console.log('Unmigrated Postgres: health, stats, both leaderboards, and valid progress GET/PUT return 503 server error (no-store).');

  await db.query(await readFile(new URL('../migrations/001_progress.sql', import.meta.url), 'utf8'));
  assert.equal((await api('health')).players, 0);
  assert.deepEqual(await api('progress/' + id, { status: 503 }), unavailable);
  const migration = await readFile(new URL('../migrations/002_progress_rate_limits.sql', import.meta.url), 'utf8');
  await db.query(migration);
  await db.query(migration);
  await checkContract(api, publicCache);
  console.log('Postgres Vercel handler: same contract, CDN cache on public reads only.');

  const writes = await Promise.all(Array.from({ length: 16 }, (_, i) =>
    put(api, 'RACE0001', { updatedAt: 3000 - i, games: { delphi: { best: i + 1 }, tarn: { best: i + 1 } } })));
  const highestAccepted = Math.max(...writes.flatMap((write, i) => write.newer ? [i + 1] : []));
  const { doc } = await api('progress/RACE0001');
  assert.equal(doc.updatedAt, 3000);
  assert.equal(doc.games.delphi.best, highestAccepted);
  const { rows } = await db.query("SELECT best FROM scores WHERE player_id = 'RACE0001' ORDER BY game_id");
  assert.deepEqual(rows.map(row => row.best), [highestAccepted, highestAccepted]);

  await db.query("ALTER TABLE scores ADD CONSTRAINT contract_write_failure CHECK (game_id <> 'comb') NOT VALID");
  try {
    await put(api, id, { updatedAt: 2000, games: { comb: { best: 100 }, delphi: { best: 995 } } }, 503);
    const saved = await api('progress/' + id);
    assert.equal(saved.syncedAt, 1235);
    const { rows: [score] } = await db.query('SELECT best FROM scores WHERE player_id = $1 AND game_id = $2', [id, 'delphi']);
    assert.equal(score.best, 22);
  } finally { await db.query('ALTER TABLE scores DROP CONSTRAINT contract_write_failure'); }
  console.log('Postgres concurrency: newest document, accepted score maxima only, and rollback on score failure.');

  await db.query('TRUNCATE scores, players');
  const sqlite = path.join(dataDir, 'progress.sqlite');
  assert.equal(await importProgress(sqlite, db), 1);
  const imported = (await api('progress/' + id)).doc;
  assert.equal(imported.games.delphi.best, 22);
  const cloud = await put(api, id, { updatedAt: latest.updatedAt, games: { delphi: { completed: true, checkpoints: ['cloud'] } } });
  assert.equal(cloud.newer, true);
  assert.notDeepEqual(cloud.doc, imported);
  assert.equal(await importProgress(sqlite, db), 1);
  assert.deepEqual(await api('stats', { cache: publicCache }), expectedStats);
  assert.deepEqual((await api('progress/' + id)).doc, cloud.doc, 're-import must retain the cloud document on a timestamp tie');
  console.log('SQLite import: cloud document wins timestamp ties; historical score maxima survive re-import.');

  await checkSavedAwards(client('http://127.0.0.1:' + base[1]), 'no-store');
  await checkSavedAwards(api, publicCache);
  console.log('SQLite and Postgres: accepted writes preserve saved awards; stale writes leave the saved document unchanged.');

  const sqliteAPI = client('http://127.0.0.1:' + base[1]);
  const oversizedScores = { games: { delphi: { best: 99999999 }, 'tile-river': { best: 99999999 } } };
  const localScores = (await put(sqliteAPI, 'HIGH0001', oversizedScores)).doc.games;
  assert.equal(localScores.delphi.best, 99999999);
  const capped = (await put(api, 'HIGH0001', oversizedScores)).doc.games;
  assert.equal(capped.delphi.best, 2000);
  assert.equal(capped['tile-river'].best, 10000);
  const blocked = { ok: false, error: 'rate limit' };
  await avoidWindowBoundary(db);
  for (const backend of [sqliteAPI, api]) {
    for (let i = 0; i < 180; i++) await put(backend, 'LIMIT001', { updatedAt: i });
    assert.deepEqual(await put(backend, 'LIMIT001', { updatedAt: 180 }, 429), blocked);
  }
  console.log('SQLite and Postgres: both oversized body paths return 413 and write throttling returns 429/no-store/Retry-After.');

  const poolB = createPool(databaseUrl.href);
  try { await checkSharedLimits(db, poolB); }
  finally { await poolB.end(); }
} finally {
  if (pgServer?.listening) await new Promise(resolve => pgServer.close(resolve));
  if (child && child.exitCode === null) {
    child.kill('SIGTERM');
    await once(child, 'exit');
  }
  await db?.end();
  if (created) await admin.query('DROP DATABASE ' + name);
  await admin.end();
  await rm(dataDir, { force: true, recursive: true });
}
