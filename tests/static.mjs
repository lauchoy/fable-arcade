import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '..');
const config = JSON.parse(await readFile(path.join(root, 'vercel.json'), 'utf8'));
const output = path.join(root, config.outputDirectory);
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
};
const headers = config.headers.map(rule => ({
  pattern: new RegExp('^' + rule.source.replace(':path*', '.*').replace(/:\w+\(/g, '(') + '$'),
  values: Object.fromEntries(rule.headers.map(({ key, value }) => [key, value])),
}));
const server = http.createServer(async (req, res) => {
  const route = new URL(req.url, 'http://localhost').pathname;
  const file = config.rewrites.find(rule => rule.source === route)?.destination ?? (route === '/' ? '/index.html' : route);
  try {
    const type = mime[path.extname(file)];
    const bytes = await readFile(path.join(output, file));
    res.writeHead(200, Object.assign({ 'Content-Type': type }, ...headers
      .filter(rule => rule.pattern.test(route)).map(rule => rule.values)));
    res.end(bytes);
  } catch {
    res.writeHead(404).end();
  }
});

let browser;
try {
  let base = process.env.STATIC_ORIGIN;
  if (!base) {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    base = 'http://127.0.0.1:' + server.address().port;
  }
  for (const [url, cache] of [
    ['/', 'no-cache'],
    ['/games/delphi/index.html', 'no-cache'],
    ['/assets/host.js', 'public, max-age=300'],
    ['/games/delphi/scene.json', 'public, max-age=300'],
    ['/games/tile-river/board.js', 'public, max-age=300'],
    ['/games/tile-river/river.css', 'public, max-age=300'],
    ['/assets/scenes/delphi.webp', 'public, max-age=86400'],
    ['/assets/67js/mesh-recipe-BRDW7Uj_.js', 'public, max-age=31536000, immutable'],
  ]) {
    const response = await fetch(new URL(url, base));
    assert.equal(response.status, 200, url);
    await response.arrayBuffer();
    assert.equal(response.headers.get('cache-control'), cache, url);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff', url);
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer', url);
    assert.match(response.headers.get('content-security-policy') || '', /frame-src 'self'/, url);
  }
  const favicon = await fetch(new URL('/favicon.ico', base));
  assert.equal(favicon.status, 200);
  assert.match(favicon.headers.get('content-type') || '', /^image\/svg\+xml/);
  for (const url of ['/api/health', '/server/server.mjs', '/tests/smoke.mjs', '/scripts/build-static.mjs',
    '/data/progress.sqlite', '/assets/67js/mcp/server.mjs', '/assets/scene-builds.json', '/games/shared/river.js']) {
    const response = await fetch(new URL(url, base));
    assert.equal(response.status, 404, url);
    await response.arrayBuffer();
  }

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [], apiRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/')) apiRequests.push(request.method());
  });
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  assert.equal(await page.locator('.card').count(), 13);
  assert.equal(await page.locator('img.poster[loading="lazy"][decoding="async"]').count(), 13);
  await page.locator('#progressBtn').click();
  assert.match(await page.locator('#localProgressNote:visible').textContent(), /this browser only/);
  assert.equal(await page.locator('#restoreBtn').isVisible(), false);
  await page.locator('#closeDrawer').click();

  for (const id of ['delphi', 'tile-river']) {
    await page.locator('#card-' + id + ' [data-play]').click();
    const frame = await (await page.locator('#gameFrame').elementHandle()).contentFrame();
    await frame.waitForFunction(id => window.__arcadeEnv?.id === id && window.__arcadeEnv.frame > 1, id);
    assert.ok(await frame.evaluate(() => document.querySelector('#stage').getContext('webgl2') && !window.__arcadeEnv.error), id);
    if (id === 'tile-river') {
      const grid = frame.getByRole('grid');
      await grid.locator('[data-tile="10"]').focus();
      await page.keyboard.press('ArrowRight');
      assert.equal(await grid.locator(':focus').getAttribute('data-tile', { timeout: 5000 }), '11');
      await page.keyboard.press('Space');
      assert.match(await frame.locator('#status').textContent(), /^Wall 1\/6 · 1 moves/);
    } else {
      const canvas = await frame.locator('#stage').boundingBox();
      await page.mouse.click(canvas.x + canvas.width * 0.60, canvas.y + canvas.height * 0.55);
      await page.keyboard.press('ArrowDown');
      await frame.waitForFunction(() => window.__arcadeEnv.interactionCount > 1);
    }
    await page.locator('#gameBack').click();
  }
  await page.reload({ waitUntil: 'domcontentloaded' });
  assert.equal(await page.locator('#statPlays').textContent(), '2');
  assert.deepEqual(apiRequests, []);
  assert.deepEqual(errors, []);
  console.log('Static routes, cache/security headers, 13 catalog cards, Delphi and Tile River input, local progress after reload, no API calls.');

  const preview = await browser.newPage();
  let available = false;
  let reads = 0;
  await preview.route(base + '/', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace('data-progress-mode="local"', 'data-progress-mode="sync"') });
  });
  await preview.route(base + '/api/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/api/progress/')) reads++;
    const payload = url.pathname === '/api/stats' ? { players: 1, completions: 0 }
      : url.pathname === '/api/leaderboard' ? { rows: [] } : { found: false, doc: null };
    await route.fulfill({ status: available ? 200 : 503, json: available ? { ok: true, ...payload } : { ok: false } });
  });
  const unavailable = preview.waitForResponse(response => response.status() === 503);
  await preview.goto(base, { waitUntil: 'domcontentloaded' });
  await unavailable;
  assert.match(await preview.locator('#syncText').textContent(), /Saved on this device/);
  assert.equal(await preview.locator('#playerBtn').isVisible(), false);
  available = true;
  await preview.locator('#progressBtn').click();
  await preview.locator('#restoreBtn').waitFor({ state: 'visible' });
  assert.equal(await preview.locator('#syncText').textContent(), 'Synced');
  assert.equal(reads, 2);
  console.log('Sync-enabled catalog: local fallback on API outage and cloud controls restored on retry.');
} finally {
  await browser?.close();
  if (server.listening) server.close();
}
