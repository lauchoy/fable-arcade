import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';

const base = process.env.DELPHI_TEST_URL || 'http://localhost:8080';

async function assertProceduralScan(t, scanResponse) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  const errors = [];
  const scanUrl = new URL('/games/delphi/assets/scan.glb', base).href;
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && !(scanResponse.status === 404 && message.location().url === scanUrl)) {
      errors.push(message.text());
    }
  });
  await page.route(scanUrl, route => route.fulfill(scanResponse));

  const [response, fallback] = await Promise.all([
    page.waitForResponse(scanUrl),
    page.waitForEvent('console', message =>
      message.type() === 'warning' && message.text().startsWith('Delphi scan model unavailable')),
    page.goto(new URL('/games/delphi/index.html', base).href),
  ]);
  assert.equal(response.status(), scanResponse.status);
  if (scanResponse.status === 200) assert.match(fallback.text(), /Invalid GLB version or declared length/);

  const mountedAt = await page.waitForFunction(() => {
    const env = window.__arcadeEnv;
    return env?.assets.size === 2 && document.querySelector('#loading').hidden && env.frame;
  });
  await page.waitForFunction(frame => window.__arcadeEnv.frame > frame + 1, await mountedAt.jsonValue());

  const state = await page.evaluate(() => {
    const env = window.__arcadeEnv;
    return {
      scanGeometry: env.nodes.get('scan')?.geometry,
      proceduralScanRendered: env.scene.parts.some(part => part.name === 'scan'),
      assetNodes: env.scene.inspect().assets.map(asset => asset.node).sort(),
      runtimeError: env.error ?? null,
    };
  });
  assert.deepEqual(state, {
    scanGeometry: 'box',
    proceduralScanRendered: true,
    assetNodes: ['mark-0', 'mark-1', 'mark-2', 'studio-art'],
    runtimeError: null,
  });
  assert.deepEqual(errors, []);
}

test('Delphi keeps the procedural scan when scan.glb returns 404', async t => {
  await assertProceduralScan(t, { status: 404, body: 'Not found' });
});

test('Delphi keeps the procedural scan when scan.glb cannot be decoded', async t => {
  await assertProceduralScan(t, { status: 200, contentType: 'model/gltf-binary', body: Buffer.from('glTF') });
});

test('Delphi keeps rendering when the studio exceeds the GPU budget', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  let releaseStudio;
  const studioGate = new Promise(resolve => { releaseStudio = resolve; });
  await page.route('**/games/delphi/assets/studio.glb', async route => {
    await studioGate;
    await route.continue();
  });
  await page.goto(new URL('/games/delphi/index.html', base).href);
  await page.waitForFunction(() => window.__arcadeEnv?.assets.size === 2);
  await page.evaluate(() => {
    const { renderer, scene } = window.__arcadeEnv;
    window.originalHead = scene.parts.find(part => part.name === 'head');
    const replaceParts = renderer.replaceParts;
    renderer.replaceParts = function (parts, ...options) {
      if (!parts.some(part => part.name.startsWith('studio-art/'))) return replaceParts.call(this, parts, ...options);
      const budget = this.memoryBudgetMiB;
      this.memoryBudgetMiB = 0;
      try {
        return replaceParts.call(this, parts, ...options);
      } catch (error) {
        window.studioMountFailure = { message: error.message, frame: window.__arcadeEnv.frame };
        throw error;
      } finally {
        this.memoryBudgetMiB = budget;
      }
    };
  });
  releaseStudio();

  const state = await page.waitForFunction(() => {
    const env = window.__arcadeEnv;
    const failure = window.studioMountFailure;
    if (!failure || (!env.error && env.frame < failure.frame + 3)) return;
    return {
      failure: failure.message,
      keptHead: !!window.originalHead && env.scene.parts.includes(window.originalHead),
      assetNodes: env.scene.inspect().assets?.map(asset => asset.node).sort(),
      runtimeError: env.error ?? null,
    };
  }).then(handle => handle.jsonValue());
  assert.match(state.failure, /budget/i);
  assert.equal(state.runtimeError, null);
  assert.equal(state.keptHead, true);
  assert.deepEqual(state.assetNodes, ['mark-0', 'mark-1', 'mark-2', 'scan']);
  assert.deepEqual(errors, []);
});
