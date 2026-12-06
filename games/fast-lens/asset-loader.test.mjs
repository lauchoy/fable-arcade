/* Verifies the real fast-lens asset loader:
   1) Single 404 GLB falls back to procedural geometry while remaining GLBs mount.
   2) Missing manifest.json boots cleanly on the procedural scene.
   3) Corrupt GLB decode failure rolls back to procedural geometry with frame loop alive.
   4) Mount-time throw rolls back the failed model to procedural geometry with frame loop alive.
   5) Non-blocking boot: play starts immediately before delayed GLBs finish downloading,
      then models swap in as they arrive.
   Run: node games/fast-lens/asset-loader.test.mjs */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const PORT = Number(process.env.FAST_LENS_LOADER_TEST_PORT || 8099);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fable-fast-lens-loader-'));

const server = spawn(process.execPath, ['server/server.mjs'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR },
  stdio: 'pipe',
});
let stderr = '';
server.stderr.on('data', d => { stderr += d; });

let browser;
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }

  browser = await chromium.launch({ headless: true });

  // Case 1: One GLB (barrel_ring_brass.glb) returns 404 -> game still boots,
  // brass ring nodes keep their procedural 'ring' geometry, other GLBs still mount.
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.route('**/games/fast-lens/models/barrel_ring_brass.glb', route =>
      route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not Found' }));

    await page.goto(`${BASE}/games/fast-lens/index.html`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game?.frame > 1 && document.querySelector('#loading')?.hidden === true, null, { timeout: 25000 });
    await page.evaluate(() => window.__game.assetsReady);

    const info = await page.evaluate(() => {
      const env = window.__game;
      const brass = env.nodes.get('barrel-ring-0');
      const alum = env.nodes.get('barrel-ring-1');
      const grip = env.nodes.get('focus-grip');
      return {
        frame: env.frame,
        error: env.error || null,
        brassGeom: brass?.geometry || null,
        brassAsset: brass?.asset || null,
        alumAsset: alum?.asset?.id || null,
        gripAsset: grip?.asset?.id || null,
        loadedAssets: env.assets?.size || 0,
      };
    });

    assert.deepEqual(pageErrors, [], `unexpected page errors on 404 GLB: ${pageErrors.join('; ')}`);
    assert(info.frame > 1, 'game must render frames when one GLB returns 404');
    assert.equal(info.error, null, 'game must not record a runtime error on 404 GLB');
    assert.equal(info.brassGeom, 'ring', '404 brass ring must keep procedural ring geometry');
    assert.equal(info.brassAsset, null, '404 brass ring must not bind a missing asset id');
    assert.match(info.alumAsset || '', /^[a-f0-9]{64}$/, 'other GLBs (aluminum ring) must still load');
    assert.match(info.gripAsset || '', /^[a-f0-9]{64}$/, 'focus-grip GLB must still load');
    assert(info.loadedAssets >= 11, `expected remaining 11 GLBs loaded, got ${info.loadedAssets}`);
    await page.close();
  }

  // Case 2: manifest.json returns 404 -> game still boots cleanly on full procedural scene.
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.route('**/games/fast-lens/models/manifest.json', route =>
      route.fulfill({ status: 404, contentType: 'text/plain', body: 'Not Found' }));

    await page.goto(`${BASE}/games/fast-lens/index.html`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game?.frame > 1 && document.querySelector('#loading')?.hidden === true, null, { timeout: 25000 });
    await page.evaluate(() => window.__game.assetsReady);

    const info = await page.evaluate(() => ({
      frame: window.__game.frame,
      error: window.__game.error || null,
      assetCount: window.__game.assets?.size || 0,
      knurl0: window.__game.nodes.get('knurl-0')?.geometry || null,
    }));

    assert.deepEqual(pageErrors, [], `unexpected page errors on 404 manifest: ${pageErrors.join('; ')}`);
    assert(info.frame > 1, 'game must render frames when manifest.json returns 404');
    assert.equal(info.error, null);
    assert.equal(info.assetCount, 0, 'missing manifest must mount 0 GLBs');
    assert.equal(info.knurl0, 'box', 'procedural knurl geometry must remain intact when manifest fails');
    await page.close();
  }

  // Case 3: Corrupt GLB bytes (HTTP 200 invalid payload on optical_bench_floor.glb) -> decode failure
  // rolls back cleanly to procedural floor box, frame loop keeps running, other GLBs still load.
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    await page.route('**/games/fast-lens/models/optical_bench_floor.glb', route =>
      route.fulfill({ status: 200, contentType: 'model/gltf-binary', body: Buffer.from('NOT_A_VALID_GLB_FILE') }));

    await page.goto(`${BASE}/games/fast-lens/index.html`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game?.frame > 3 && document.querySelector('#loading')?.hidden === true, null, { timeout: 25000 });
    await page.evaluate(() => window.__game.assetsReady);

    const info = await page.evaluate(() => {
      const env = window.__game;
      const floor = env.nodes.get('floor');
      return {
        frame: env.frame,
        error: env.error || null,
        floorGeom: floor?.geometry || null,
        floorAsset: floor?.asset || null,
        loadedAssets: env.assets?.size || 0,
      };
    });

    assert.deepEqual(pageErrors, [], `unexpected page errors on corrupt GLB: ${pageErrors.join('; ')}`);
    assert(info.frame > 3, 'frame loop must keep running after a corrupt GLB decode failure');
    assert.equal(info.error, null, 'corrupt GLB must not cause a runtime error');
    assert.equal(info.floorGeom, 'box', 'corrupt floor GLB must fall back to procedural box geometry');
    assert.equal(info.floorAsset, null, 'corrupt floor GLB must not leave a broken asset binding');
    assert(info.loadedAssets >= 11, `expected remaining 11 GLBs loaded, got ${info.loadedAssets}`);
    await page.close();
  }

  // Case 4: Mount-time throw on a decoded GLB (optical_bench_floor.glb) -> rolls back to procedural
  // floor geometry, frame loop keeps advancing, zero uncaught errors, remaining 11 GLBs still mount.
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));

    // Hold floor GLB briefly so we can inject a real mount throw on env.renderer.replaceParts
    // right as the decoded floor GLB attempts to mount into the live scene.
    let releaseFloor;
    const floorHeld = new Promise(resolve => { releaseFloor = resolve; });
    await page.route('**/games/fast-lens/models/optical_bench_floor.glb', async route => {
      await floorHeld;
      await route.continue();
    });

    await page.goto(`${BASE}/games/fast-lens/index.html`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__game?.frame > 1 && document.querySelector('#loading')?.hidden === true, null, { timeout: 25000 });

    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'games/fast-lens/models/manifest.json'), 'utf8'));
    const floorAssetId = manifest.optical_bench_floor.id;

    // Wrap the real renderer.replaceParts so mounting the decoded floor GLB throws once,
    // while allowing the rollback replaceParts call and all other GLBs to proceed normally.
    await page.evaluate(targetId => {
      const env = window.__game;
      const origReplace = env.renderer.replaceParts.bind(env.renderer);
      window.__mountThrowTriggered = 0;
      env.renderer.replaceParts = parts => {
        if (env.assets.has(targetId + ':0') && window.__mountThrowTriggered === 0) {
          window.__mountThrowTriggered++;
          throw new Error('Simulated mount failure for optical_bench_floor');
        }
        return origReplace(parts);
      };
    }, floorAssetId);

    releaseFloor();
    await page.evaluate(() => window.__game.assetsReady);
    const frameBefore = await page.evaluate(() => window.__game.frame);
    await page.waitForFunction(f => window.__game.frame > f + 3, frameBefore, { timeout: 10000 });

    const info = await page.evaluate(targetId => {
      const env = window.__game;
      const floor = env.nodes.get('floor');
      const inspectedFloor = env.scene.inspect().nodes.find(n => n.id === 'floor');
      return {
        mountThrowTriggered: window.__mountThrowTriggered,
        frame: env.frame,
        error: env.error || null,
        floorGeom: floor?.geometry || null,
        floorAsset: floor?.asset || null,
        floorInAssets: env.assets.has(targetId + ':0'),
        inspectedFloorGeom: inspectedFloor?.geometry || null,
        inspectedFloorAsset: inspectedFloor?.asset || null,
        loadedAssets: env.assets?.size || 0,
      };
    }, floorAssetId);

    assert.deepEqual(pageErrors, [], `unexpected page errors on mount throw: ${pageErrors.join('; ')}`);
    assert.equal(info.mountThrowTriggered, 1, 'simulated mount throw must have executed');
    assert(info.frame > frameBefore + 3, 'frame loop must keep advancing after a mount throw');
    assert.equal(info.error, null, 'mount throw must not break the game loop');
    assert.equal(info.floorGeom, 'box', 'failed floor node must stay procedural in env.nodes');
    assert.equal(info.floorAsset, null, 'failed floor node must have no asset binding in env.nodes');
    assert.equal(info.floorInAssets, false, 'failed floor asset must be removed from env.assets on rollback');
    assert.equal(info.inspectedFloorGeom, 'box', 'failed floor node must be rolled back to procedural box in env.scene');
    assert.equal(info.inspectedFloorAsset, null, 'failed floor node must have no asset binding in env.scene');
    assert(info.loadedAssets >= 11, `expected remaining 11 GLBs mounted, got ${info.loadedAssets}`);
    await page.close();
  }

  // Case 5: Non-blocking boot — hold all GLB downloads behind a gate and verify play starts
  // immediately (loading screen hidden, controls enabled, frames rendering) before any GLB arrives,
  // then release the downloads and verify all 12 GLBs swap in cleanly.
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(e.message));

    let releaseAllGlbs;
    const glbGate = new Promise(resolve => { releaseAllGlbs = resolve; });
    await page.route('**/games/fast-lens/models/*.glb', async route => {
      await glbGate;
      await route.continue();
    });

    await page.goto(`${BASE}/games/fast-lens/index.html`, { waitUntil: 'load' });
    await page.waitForFunction(
      () => window.__game?.frame > 2 && document.querySelector('#loading')?.hidden === true && document.querySelector('#bench')?.inert === false,
      null,
      { timeout: 10000 }
    );

    const beforeGlbs = await page.evaluate(() => ({
      frame: window.__game.frame,
      loadedAssets: window.__game.assets?.size || 0,
      loadingHidden: document.querySelector('#loading').hidden,
      benchInert: document.querySelector('#bench').inert,
      knurl0: window.__game.nodes.get('knurl-0')?.geometry || null,
    }));

    assert.equal(beforeGlbs.loadingHidden, true, 'loading screen must hide before GLBs finish downloading');
    assert.equal(beforeGlbs.benchInert, false, 'controls must be interactive before GLBs finish downloading');
    assert(beforeGlbs.frame > 2, 'frame loop must run before GLBs finish downloading');
    assert.equal(beforeGlbs.loadedAssets, 0, '0 GLBs should be loaded while downloads are gated');
    assert.equal(beforeGlbs.knurl0, 'box', 'procedural scene must render immediately while GLBs download');

    releaseAllGlbs();
    await page.evaluate(() => window.__game.assetsReady);

    const afterGlbs = await page.evaluate(() => ({
      frame: window.__game.frame,
      error: window.__game.error || null,
      loadedAssets: window.__game.assets?.size || 0,
      gripAsset: window.__game.nodes.get('focus-grip')?.asset?.id || null,
      floorAsset: window.__game.nodes.get('floor')?.asset?.id || null,
    }));

    assert.deepEqual(pageErrors, [], `unexpected page errors during progressive swap-in: ${pageErrors.join('; ')}`);
    assert.equal(afterGlbs.error, null, 'progressive swap-in must not error');
    assert.equal(afterGlbs.loadedAssets, 12, `expected all 12 GLBs swapped in, got ${afterGlbs.loadedAssets}`);
    assert.match(afterGlbs.gripAsset || '', /^[a-f0-9]{64}$/, 'focus-grip must swap in once GLBs arrive');
    assert.match(afterGlbs.floorAsset || '', /^[a-f0-9]{64}$/, 'floor must swap in once GLBs arrive');
    await page.close();
  }

  console.log('fast-lens asset-loader fallback test passed (404 GLB + 404 manifest + corrupt GLB + mount throw rollback + non-blocking progressive boot).');
} catch (err) {
  console.error(err, stderr);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.kill('SIGTERM');
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
}
