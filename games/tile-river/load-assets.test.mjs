import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { playMove, startBoard, suggest, traceRiver } from './board.js';

const origin = process.env.RIVER_TEST_URL || 'http://localhost:8080';
const url = origin + '/games/tile-river/index.html?seed=2026';
const canvasMode = page => page.locator('#tiles').getAttribute('data-canvas-board');

async function open(t) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  return page;
}

test('a late core model does not block play; a missing bridge keeps its own SVG', async t => {
  const page = await open(t);
  await page.goto(origin);
  const board = startBoard(1, 2026);
  await page.evaluate(board => localStorage.setItem('fable-arcade.tile-river.v1.' + Arcade.player().id + '.2026',
    JSON.stringify({ version: 1, level: 1, moves: 0, hints: 0, elapsed: 0, sailed: false, board })), board);
  const gate = Promise.withResolvers();
  t.after(gate.resolve);
  await page.route('**/straight.glb', async route => { await gate.promise; await route.continue(); });
  const optional = Promise.withResolvers();
  t.after(optional.resolve);
  await page.route('**/mouth-cap.glb', async route => { await optional.promise; await route.continue(); });
  await page.route('**/bridge.glb', route => route.fulfill({ status: 404 }));
  await page.goto(url);
  await page.locator('#loading').waitFor({ state: 'hidden' });
  const tile = page.locator('[data-tile="10"]');
  const before = await tile.getAttribute('aria-label');
  await tile.click();
  assert.notEqual(await tile.getAttribute('aria-label'), before);
  assert.equal(await canvasMode(page), null);
  gate.resolve();
  await page.locator('#tiles[data-canvas-board]').waitFor();
  assert.equal(await tile.locator('svg').isVisible(), false);
  assert.equal(await page.locator('[data-tile="12"] svg').isVisible(), true);
  optional.resolve();
  assert.equal(await page.evaluate(() => window.__arcadeEnv.error), undefined);
});

for (const failure of ['bad manifest', 'missing core model']) {
  test(failure + ' leaves the entire interactive SVG board in place', async t => {
    const page = await open(t);
    if (failure === 'bad manifest') {
      await page.route('**/manifest.json', route => route.fulfill({ json: { version: 1, models: { straight: 'not-a-digest' } } }));
    } else {
      await page.route('**/bend.glb', route => route.fulfill({ status: 404 }));
    }
    await page.goto(url);
    await page.locator('#loading').waitFor({ state: 'hidden' });
    await page.locator('[data-tile="12"]').click();
    assert.match(await page.locator('[data-tile="12"]').getAttribute('aria-label'), /wet path/i);
    assert.equal(await canvasMode(page), null);
    assert.equal(await page.locator('[data-tile="12"] svg').isVisible(), true);
    assert.equal(await page.evaluate(() => window.__arcadeEnv.error), undefined);
  });
}

for (const failure of ['decode error', 'mount throw']) {
  test(failure + ' leaves only the failed bridge procedural and keeps rendering', async t => {
    const page = await open(t);
    await page.goto(origin);
    const board = startBoard(1, 2026);
    await page.evaluate(board => localStorage.setItem('fable-arcade.tile-river.v1.' + Arcade.player().id + '.2026',
      JSON.stringify({ version: 1, level: 1, moves: 0, hints: 0, elapsed: 0, sailed: false, board })), board);
    const corrupt = Buffer.from('Not a GLB');
    const digest = createHash('sha256').update(corrupt).digest('hex');
    if (failure === 'decode error') {
      await page.route('**/manifest.json', async route => {
        const response = await route.fetch();
        const manifest = await response.json();
        manifest.models.bridge = digest;
        await route.fulfill({ response, json: manifest });
      });
    }
    const release = Promise.withResolvers();
    t.after(release.resolve);
    await page.route('**/bridge.glb', async route => {
      await release.promise;
      if (failure === 'decode error') await route.fulfill({ body: corrupt, contentType: 'model/gltf-binary' });
      else await route.continue();
    });
    await page.goto(url);
    await page.locator('#loading').waitFor({ state: 'hidden' });
    await page.locator('#tiles[data-canvas-board]').waitFor();
    const baseline = await page.evaluate(inject => {
      const { frame, renderer } = window.__arcadeEnv;
      if (inject) {
        const replace = renderer.replaceParts;
        renderer.replaceParts = function(parts, options) {
          const result = replace.call(this, parts, options);
          if (parts.some(part => part.name.startsWith('river-bridge-0/'))) {
            window.bridgeMountThrewAt = window.__arcadeEnv.frame;
            throw new Error('Bridge replacement failed after changing part identities');
          }
          return result;
        };
      }
      return frame;
    }, failure === 'mount throw');
    const response = page.waitForResponse(response => response.url().endsWith('/bridge.glb'));
    release.resolve();
    const received = await response;
    assert.equal(received.status(), 200);
    assert.equal(await received.finished(), null);
    if (failure === 'mount throw') await page.waitForFunction(() => window.bridgeMountThrewAt > 0);
    await page.waitForFunction(frame => window.__arcadeEnv.frame >
      Math.max(frame, window.bridgeMountThrewAt ?? 0) + 3, baseline);
    assert.notEqual(await canvasMode(page), null);
    assert.equal(await page.evaluate(() => window.__arcadeEnv.renderer.fitParts
      .some(part => part.name.startsWith('river-bridge-0/'))), false);
    assert.equal(await page.locator('[data-tile="12"] svg').isVisible(), true);
    const neighbor = page.locator('[data-tile="10"]');
    assert.equal(await neighbor.locator('svg').isVisible(), false);
    const before = await neighbor.getAttribute('aria-label');
    await neighbor.click();
    assert.notEqual(await neighbor.getAttribute('aria-label'), before);
    const frame = await page.evaluate(() => window.__arcadeEnv.frame);
    await page.waitForFunction(frame => window.__arcadeEnv.frame > frame + 3, frame);
    assert.equal(await page.evaluate(() => window.__arcadeEnv.error), undefined);
  });
}

test('the loader fits the frame and terminal basins while 3D tiles track the inset on resize', async t => {
  const page = await open(t);
  await page.goto(url);
  await page.locator('#tiles[data-canvas-board]').waitFor();
  await page.waitForFunction(() => {
    const { assets, renderer } = window.__arcadeEnv;
    return assets.size === 16 && ['bridge', 'lock', 'lock-open', 'cap', 'sea-water'].every(model =>
      renderer.fitParts.some(part => part.name.startsWith('river-' + model + '-0/')
        || (model === 'cap' && part.name.startsWith('river-cap-0-'))
        || (model === 'sea-water' && part.name.startsWith('river-sea-water/'))));
  });
  const check = async () => {
    await page.waitForFunction(() => {
      const inset = window.tileRiver.getBoard().inset;
      const canvas = document.querySelector('#stage').getBoundingClientRect();
      const button = document.querySelector('[data-tile="0"]').getBoundingClientRect();
      return inset && Math.abs(inset.left - button.width * .7) < .1 &&
        Math.abs(inset.left - button.left + canvas.left) < .1;
    });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const result = await page.evaluate(() => {
      const { renderer, canvas } = window.__arcadeEnv;
      const matrix = renderer.viewProjection;
      const rect = canvas.getBoundingClientRect();
      const project = (x, y, z) => [
        rect.left + rect.width * (1 + matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12]) / 2,
        rect.top + rect.height * (1 - matrix[1] * x - matrix[5] * y - matrix[9] * z - matrix[13]) / 2,
      ];
      const errors = [0, 4, 12, 20, 24].map(index => {
        const tile = document.querySelector(`[data-tile="${index}"]`).getBoundingClientRect();
        const [x, y] = project((index % 5 - 2) * 1.16, (2 - Math.floor(index / 5)) * 1.16, .19);
        return Math.hypot(x - tile.left - tile.width / 2, y - tile.top - tile.height / 2);
      });
      const [west] = project(-3.505, 0, .19), [east] = project(3.4, 0, .19);
      return { maxError: Math.max(...errors), frameFits: west > rect.left && east < rect.right };
    });
    assert.ok(result.maxError < 1, JSON.stringify(result));
    assert.equal(result.frameFits, true);
  };
  await check();
  await page.setViewportSize({ width: 390, height: 844 });
  await check();
});

test('idle 3D frames do not invalidate shadows but board changes and boat movement do', async t => {
  const page = await open(t);
  await page.goto(url);
  await page.waitForFunction(() => window.__arcadeEnv?.assets.size === 16
    && document.querySelector('#tiles').hasAttribute('data-canvas-board'));
  await page.waitForFunction(() => window.__arcadeEnv.renderer.fitParts.some(part => part.name.startsWith('river-sea-water/')));
  await page.evaluate(() => {
    const { renderer } = window.__arcadeEnv;
    let dirty = renderer.shadowsDirty;
    window.shadowInvalidations = 0;
    window.instanceUploads = 0;
    const gl = renderer.context;
    const upload = gl.bufferSubData;
    gl.bufferSubData = function(...args) {
      if (renderer.batches.some(batch => batch.instanceData === args[2])) window.instanceUploads++;
      return upload.apply(this, args);
    };
    Object.defineProperty(renderer, 'shadowsDirty', {
      get: () => dirty,
      set: value => { if (value) window.shadowInvalidations++; dirty = value; },
    });
  });
  const idle = await page.evaluate(() => new Promise(resolve => {
    const { frame } = window.__arcadeEnv;
    function check() {
      if (window.__arcadeEnv.frame >= frame + 3) resolve([window.shadowInvalidations, window.instanceUploads]);
      else requestAnimationFrame(check);
    }
    requestAnimationFrame(check);
  }));
  assert.deepEqual(idle, [0, 0]);
  await page.locator('[data-tile="12"]').click();
  await page.waitForFunction(() => window.shadowInvalidations > 0);
  await page.locator('[data-tile="14"]').click();
  await page.evaluate(() => {
    let now = performance.now();
    performance.now = () => now;
    window.advanceBoat = () => { now += 700; };
  });
  await page.getByRole('button', { name: 'Sail boat', exact: true }).click();
  const moving = await page.evaluate(() => {
    const boat = window.__arcadeEnv.nodes.get('boat');
    return { x: boat.translation[0], invalidations: window.shadowInvalidations };
  });
  await page.evaluate(() => window.advanceBoat());
  await page.waitForFunction(({ x, invalidations }) =>
    window.__arcadeEnv.nodes.get('boat').translation[0] > x && window.shadowInvalidations > invalidations, moving);
});

test('the 3D whirlpool shows water only while the spring reaches it', async t => {
  const page = await open(t);
  await page.goto(origin);
  const level = 3;
  let board = startBoard(level, 2026), moves = 0;
  const index = board.tiles.findIndex(tile => tile.type === 'whirlpool');
  for (;;) {
    const next = suggest(level, board);
    assert.ok(next && moves < 25);
    const advanced = playMove(board, next);
    if (traceRiver(advanced).wet.some(step => step.index === index)) {
      assert.deepEqual(next, { kind: 'turn', index });
      break;
    }
    board = advanced;
    moves++;
  }
  await page.evaluate(run => localStorage.setItem('fable-arcade.tile-river.v1.' + Arcade.player().id + '.2026',
    JSON.stringify(run)), { version: 1, level, moves, hints: 0, elapsed: 0, sailed: false, board });
  await page.goto(url);
  const check = wet => page.waitForFunction(({ index, wet }) => {
    const { renderer } = window.__arcadeEnv ?? {};
    const parts = renderer?.fitParts.filter(part => part.name.startsWith('river-vortex-kit-0/')) ?? [];
    return document.querySelector('#tiles').hasAttribute('data-canvas-board')
      && window.tileRiver.getBoard().cells[index].wet === wet
      && parts.some(part => part.material.name === 'Cobalt Glaze · web')
      && parts.some(part => part.material.name === 'Flowing Water · Vortex Core · web') === wet;
  }, { index, wet });
  await check(false);
  await page.locator(`[data-tile="${index}"]`).click();
  await check(true);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await check(false);
});
