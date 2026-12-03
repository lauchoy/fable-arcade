/* Fast host smoke test (no games needed). Run: node tests/smoke.mjs */
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = 8093, BASE = `http://127.0.0.1:${PORT}`;
const DATA = '/tmp/fable-arcade-smoke-data';
fs.rmSync(DATA, { recursive: true, force: true });
fs.mkdirSync('/tmp/fable-arcade-shots', { recursive: true });
const server = spawn(process.execPath, ['server/server.mjs'], {
  cwd: ROOT, env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, HOST: '127.0.0.1' }, stdio: ['ignore','pipe','pipe']
});
let log = ''; server.stdout.on('data', d => log += d); server.stderr.on('data', d => log += d);
let browser;
try {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE + '/api/health')).ok) break; } catch(e){} await new Promise(r=>setTimeout(r,100)); }
  const health = await (await fetch(BASE + '/api/health')).json();
  browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('response', r => { if (r.status() >= 400) errors.push('HTTP ' + r.status() + ' ' + r.url()); });
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1000);
  for (const poster of await page.locator('.poster').all()) {
    await poster.scrollIntoViewIfNeeded();
    await poster.evaluate(img => img.decode());
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  const info = await page.evaluate(() => ({
    cards: document.querySelectorAll('.card').length,
    steps: document.querySelectorAll('.step').length,
    posters: [...document.querySelectorAll('.poster')].every(img => img.src.includes('/assets/scenes/') && img.complete && img.naturalWidth > 0),
    webp: [...document.querySelectorAll('.poster')].every(img => img.currentSrc.endsWith('.webp')),
    code: document.getElementById('syncCode').textContent.trim(),
    sync: document.getElementById('syncText').textContent,
    font: getComputedStyle(document.querySelector('h1')).fontFamily,
    railRects: ['sync','playerBtn','progressBtn'].map(id => { const b = document.getElementById(id).getBoundingClientRect(); return { id, x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; })
  }));
  await page.screenshot({ path: '/tmp/fable-arcade-shots/host-desktop.png', fullPage: false });
  await page.screenshot({ path: '/tmp/fable-arcade-shots/host-full.png', fullPage: true });
  await page.locator('#progressBtn').click();
  await page.waitForTimeout(400);
  const drawer = await page.evaluate(() => ({ open: document.getElementById('drawer').classList.contains('open'), badges: document.querySelectorAll('.badge').length, rows: document.querySelectorAll('.rr').length }));
  await page.locator('#closeDrawer').click();
  await page.evaluate(() => window.Arcade.complete('delphi', { score: 1234, stars: 2, seconds: 42 }));
  await page.waitForTimeout(2200);
  const after = await page.evaluate(() => ({ count: document.getElementById('clearCount').textContent, sync: document.getElementById('syncText').textContent, code: JSON.parse(localStorage.getItem('fable-arcade.progress.v1')).playerId }));
  const api = await (await fetch(BASE + '/api/progress/' + after.code)).json();
  const stats = await (await fetch(BASE + '/api/stats')).json();
  const board = await (await fetch(BASE + '/api/leaderboard')).json();
  const secondDoc = JSON.parse(JSON.stringify(api.doc));
  secondDoc.updatedAt = Date.now() + 2000;
  secondDoc.games.delphi.best = 5678;
  secondDoc.games.delphi.stars = 1;
  const put2 = await (await fetch(BASE + '/api/progress/' + after.code, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(secondDoc)
  })).json();
  const api2 = await (await fetch(BASE + '/api/progress/' + after.code)).json();
  const secondWrite = { newer: put2.newer, best: api2.doc && api2.doc.games.delphi.best };
  assert.equal(put2.doc.games.delphi.stars, 2, 'a later write from a stale device cannot lower the saved award');
  assert.equal(api2.doc.games.delphi.stars, 2, 'restoring the record keeps the best award');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: '/tmp/fable-arcade-shots/host-mobile.png', fullPage: false });
  console.log(JSON.stringify({ health, info, drawer, after, apiCompleted: !!(api.doc && api.doc.games.delphi && api.doc.games.delphi.completed), secondWrite, stats, leaderboard: board.rows.length, errors }, null, 2));
  if (errors.length || info.cards !== 13 || info.steps !== 13 || !info.posters || !info.webp || !drawer.open || after.count !== '1/13' || !api.doc.games.delphi.completed || !put2.newer || secondWrite.best !== 5678) process.exitCode = 1;
  const legacyId = 'TESTLEGACY000001';
  const legacyGames = Object.fromEntries(['many-hands', 'the-seed', 'fast-lens'].map(id =>
    [id, { completed: true, stars: 3, plays: 1, best: 800 }]));
  legacyGames['crystal-tumbler'] = { completed: false, plays: 1, best: 250 };
  const legacy = await fetch(BASE + '/api/progress/' + legacyId, {
    method: 'PUT', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ playerId: legacyId, updatedAt: Date.now(), games: legacyGames })
  });
  assert.ok(legacy.ok, 'legacy progress seeded');
  const restored = await browser.newPage();
  await restored.goto(BASE);
  await restored.locator('#progressBtn').click();
  await restored.locator('#restoreInput').fill(legacyId);
  await restored.locator('#restoreBtn').click();
  await restored.locator('#restoreBtn').click();
  const fourGames = restored.locator('.badge').filter({ hasText: 'Clear four games' });
  await restored.waitForFunction(() => document.querySelector('#clearCount').textContent === '3/13');
  assert.equal(await fourGames.evaluate(b => b.classList.contains('got')), false, 'three clears and one unfinished game do not unlock the badge');
  const waitForSync = () => restored.waitForResponse(r => r.request().method() === 'PUT' && r.url().endsWith('/api/progress/' + legacyId));
  const firstSync = waitForSync();
  await restored.evaluate(() => window.Arcade.complete('crystal-tumbler', { score: 750, stars: 1 }));
  await restored.waitForFunction(() => document.querySelector('#clearCount').textContent === '4/13');
  assert.equal(await fourGames.evaluate(b => b.classList.contains('got')), true, 'four clears outside the first four games unlock the badge');
  console.log('Four games badge unlocks on the fourth clear, including restored clears.');
  await firstSync;
  const fasterDoc = { playerId: legacyId, updatedAt: Date.now(), games: {
    ...legacyGames, 'crystal-tumbler': { completed: true, plays: 1, stars: 3, best: 750 },
    'cork-gallery': { completed: true, plays: 1, stars: 2, best: 500 },
    'box-fort': { completed: true, plays: 1, stars: 2, best: 700 },
    breakwater: { completed: true, plays: 1, stars: 2, best: 500 }
  } };
  assert.ok((await fetch(BASE + '/api/progress/' + legacyId, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(fasterDoc)
  })).ok);
  const sync = waitForSync();
  await restored.evaluate(() => {
    window.Arcade.start('cork-gallery');
    window.Arcade.start('breakwater');
    window.Arcade.score('breakwater', 800);
    window.Arcade.complete('crystal-tumbler', { score: 750, stars: 2 });
  });
  const synced = await (await sync).json();
  assert.equal(synced.newer, true);
  assert.equal(synced.doc.games['crystal-tumbler'].stars, 3);
  assert.equal(synced.doc.games['box-fort'].completed, true, 'a stale device cannot remove a clear it has never seen');
  const { completed, stars, best } = synced.doc.games['cork-gallery'];
  assert.deepEqual({ completed, stars, best }, { completed: true, stars: 2, best: 500 }, 'an unfinished run must not separate a saved clear from its score');
  await restored.waitForFunction(() => window.Arcade.state('crystal-tumbler').stars === 3);
  console.log('A slower run on a stale device preserves and re-syncs the best star award.');
  console.log('An unfinished run preserves the saved clear, stars, and score together.');
  assert.equal(synced.doc.games.breakwater.best, 800);
  await restored.waitForFunction(() => window.Arcade.state('breakwater').completed);
  assert.deepEqual(await restored.evaluate(() => {
    const { completed, stars, best } = window.Arcade.state('breakwater');
    return { completed, stars, best };
  }), { completed: true, stars: 2, best: 800 });
  console.log('A higher unfinished score stays in the browser after syncing without losing the saved clear.');
} catch (e) { console.error('smoke failed', e, '\nserver log:', log); process.exitCode = 1; }
finally { if (browser) await browser.close(); server.kill('SIGTERM'); }
