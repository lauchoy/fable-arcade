/* Verifies the real fast-lens asset loader falls back cleanly to procedural geometry
   when a GLB returns 404 or manifest.json is missing. Run: node games/fast-lens/asset-loader.test.mjs */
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
    assert(info.loadedAssets >= 9, `expected remaining GLBs loaded, got ${info.loadedAssets}`);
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

    const info = await page.evaluate(() => ({
      frame: window.__game.frame,
      error: window.__game.error || null,
      assets: window.__game.assets,
      knurl0: window.__game.nodes.get('knurl-0')?.geometry || null,
    }));

    assert.deepEqual(pageErrors, [], `unexpected page errors on 404 manifest: ${pageErrors.join('; ')}`);
    assert(info.frame > 1, 'game must render frames when manifest.json returns 404');
    assert.equal(info.error, null);
    assert.equal(info.assets, null, 'missing manifest must return null assets');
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

  console.log('fast-lens asset-loader fallback test passed (single 404 GLB + 404 manifest + corrupt GLB decode failure).');
} catch (err) {
  console.error(err, stderr);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.kill('SIGTERM');
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
}
