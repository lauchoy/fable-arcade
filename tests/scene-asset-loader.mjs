/* Verifies boot() optional asset loader hook and .glb serving. Run: node tests/scene-asset-loader.mjs */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = 8098;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fable-asset-loader-'));
const GLB_DIR = path.join(ROOT, 'test-results');
const GLB_FILE = path.join(GLB_DIR, 'sample-asset-loader.glb');
const ASSET_ID = 'a'.repeat(64);

function buildMinimalGlb() {
  const positions = new Float32Array([0, 0, 0, 0.5, 0, 0, 0, 0.5, 0]);
  const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const indices = new Uint16Array([0, 1, 2]);
  const binLen = Math.ceil((positions.byteLength + normals.byteLength + indices.byteLength) / 4) * 4;
  const bin = Buffer.alloc(binLen);
  Buffer.from(positions.buffer).copy(bin, 0);
  Buffer.from(normals.buffer).copy(bin, positions.byteLength);
  Buffer.from(indices.buffer).copy(bin, positions.byteLength + normals.byteLength);

  const gltf = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'sample_mesh', mesh: 0 }],
    meshes: [{
      name: 'sample_mesh',
      primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 }]
    }],
    materials: [{
      name: 'sample_mat',
      pbrMetallicRoughness: { baseColorFactor: [0.85, 0.35, 0.2, 1], metallicFactor: 0.1, roughnessFactor: 0.6 }
    }],
    buffers: [{ byteLength: bin.byteLength }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positions.byteLength, target: 34962 },
      { buffer: 0, byteOffset: positions.byteLength, byteLength: normals.byteLength, target: 34962 },
      { buffer: 0, byteOffset: positions.byteLength + normals.byteLength, byteLength: indices.byteLength, target: 34963 }
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [0.5, 0.5, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 2, componentType: 5123, count: 3, type: 'SCALAR' }
    ]
  };

  const jsonRaw = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = (4 - (jsonRaw.length % 4)) % 4;
  const jsonBuf = Buffer.concat([jsonRaw, Buffer.alloc(jsonPad, 0x20)]);
  const totalLen = 12 + 8 + jsonBuf.length + 8 + bin.length;
  const out = Buffer.alloc(totalLen);
  out.writeUInt32LE(0x46546C67, 0); // glTF
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(totalLen, 8);
  out.writeUInt32LE(jsonBuf.length, 12);
  out.writeUInt32LE(0x4E4F534A, 16); // JSON
  jsonBuf.copy(out, 20);
  const binChunkOffset = 20 + jsonBuf.length;
  out.writeUInt32LE(bin.length, binChunkOffset);
  out.writeUInt32LE(0x004E4942, binChunkOffset + 4); // BIN\0
  bin.copy(out, binChunkOffset + 8);
  return out;
}

fs.mkdirSync(GLB_DIR, { recursive: true });
fs.writeFileSync(GLB_FILE, buildMinimalGlb());

const server = spawn(process.execPath, ['server/server.mjs'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR },
  stdio: 'pipe'
});
let stderr = '';
server.stderr.on('data', d => { stderr += d; });

let browser;
try {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok) break; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }

  // 1. Verify server serves .glb with model/gltf-binary
  const glbRes = await fetch(`http://127.0.0.1:${PORT}/test-results/sample-asset-loader.glb`);
  assert.equal(glbRes.status, 200, 'server must serve .glb files');
  assert.equal(glbRes.headers.get('content-type'), 'model/gltf-binary');

  browser = await chromium.launch({ headless: true });

  // 2. Verify real game pages still boot and render (whether or not they ship a loader)
  for (const id of ['tile-river', 'the-seed', 'delphi']) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => {
      if (m.type() === 'error' && !(id === 'delphi' && m.location().url.endsWith('/scan.glb'))) errors.push(m.text());
    });
    const requests = [];
    let release;
    if (id === 'delphi') {
      const gate = new Promise(resolve => { release = resolve; });
      await page.route('**/games/delphi/assets/*.glb', async route => {
        const file = path.basename(new URL(route.request().url()).pathname);
        requests.push(file);
        await gate;
        return route.fulfill(file === 'scan.glb' ? { status: 404, body: 'missing' } : {
          contentType: 'model/gltf-binary', path: GLB_FILE,
        });
      });
    }
    await page.goto(`http://127.0.0.1:${PORT}/games/${id}/index.html?t=1`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__arcadeEnv?.frame > 0, null, { timeout: 25000 });
    const info = await page.evaluate(() => ({
      frame: window.__arcadeEnv.frame,
      error: window.__arcadeEnv.error || null,
      originalDelphi: window.__arcadeEnv.assets?.size === 0 && window.__arcadeEnv.nodes.has('head'),
    }));
    assert.deepEqual(errors, [], `${id}: unexpected errors`);
    assert(info.frame > 0, `${id}: expected rendered frames`);
    assert.equal(info.error, null, `${id}: unexpected runtime error`);
    if (id === 'delphi') {
      assert(info.originalDelphi, 'render fallback before any asset response');
      await page.getByRole('group', { name: 'Scan marks' }).getByRole('button', { name: 'Scan collar mark' }).click();
      assert.equal(await page.evaluate(() => window.__arcadeEnv.state.scanned.includes(0)), true,
        'load events must not block user actions');
      release();
      await page.waitForFunction(() => window.__arcadeEnv?.assets?.size === 2);
      assert.deepEqual(requests.sort(), ['marker.glb', 'scan.glb', 'studio.glb']);
      const partial = await page.evaluate(() => {
        const env = window.__arcadeEnv;
        return { scan: env.nodes.get('scan').geometry, studio: env.nodes.has('studio-art'),
          hidden: env.nodes.get('mark-0').scale[0] < .001, error: env.error };
      });
      assert.deepEqual(partial, { scan: 'box', studio: true, hidden: true, error: undefined });
      assert.deepEqual(errors, []);
    }
    await page.close();
  }

  const delphi = await browser.newPage();
  const delphiErrors = [];
  delphi.on('pageerror', error => delphiErrors.push(error.message));
  delphi.on('console', msg => { if (msg.type() === 'error') delphiErrors.push(msg.text()); });
  const delphiAssets = process.env.DELPHI_TEST_EXPORT_DIR;
  await delphi.route('**/games/delphi/assets/*.glb', route => {
    const file = path.basename(new URL(route.request().url()).pathname);
    return route.fulfill({
      contentType: 'model/gltf-binary',
      path: delphiAssets ? path.join(delphiAssets, file) : GLB_FILE,
    });
  });
  await delphi.goto(`http://127.0.0.1:${PORT}/games/delphi/index.html`);
  await delphi.waitForFunction(() => {
    const env = window.__arcadeEnv;
    return env?.assets?.size === 3 && env.light?.map && env.renderer.activeMap === env.light.map;
  }, null, { timeout: 25000 });
  const mounted = await delphi.evaluate(() => {
    const env = window.__arcadeEnv;
    const marker = env.point('mark-0');
    const gold = env.scene.parts.find(({ name, material }) => name.startsWith('studio-art/')
      && material.metallic === 1 && material.map)?.material;
    const columns = env.scene.parts.filter(({ name, material }) => name.startsWith('studio-art/')
      && material.map?.image.width === 1024);
    env.hide('mark-0');
    return {
      assets: env.assets.size,
      placements: env.scene.inspect().assets.map(asset => asset.node).sort(),
      marker,
      markerScale: env.nodes.get('mark-0').scale,
      scanY: env.point('scan')[1],
      hasPrototype: env.nodes.has('head'),
      goldAtlases: gold && [gold.map, gold.metallicRoughnessMap, gold.normalMap]
        .map(({ image, colorSpace }) => [image.width, image.height, colorSpace]),
      columnAtlases: columns.map(({ material: { map } }) => [map.image.height, map.colorSpace]),
      studioLighting: env.renderer.activeMap === env.light?.map && {
        size: [env.light.map.width, env.light.map.height],
        viewTransform: env.renderer.viewTransform,
      },
    };
  });
  assert.deepEqual(delphiErrors, []);
  assert.equal(mounted.assets, 3, 'all three markers share one decoded asset');
  assert.deepEqual(mounted.placements, ['mark-0', 'mark-1', 'mark-2', 'scan', 'studio-art']);
  assert.deepEqual(mounted.marker, [-0.5, 2.12, 0.58], 'keep the gameplay anchor');
  assert.deepEqual(mounted.markerScale, [0.0001, 0.0001, 0.0001], 'markers still hide by recipe ID');
  assert.notEqual(mounted.scanY, 2.5, 'the authored scan still moves');
  assert.equal(mounted.hasPrototype, false, 'prototype geometry is not rendered under the GLBs');
  assert.deepEqual(mounted.studioLighting, { size: [512, 256], viewTransform: 'agx' });
  if (delphiAssets) {
    assert.deepEqual(mounted.goldAtlases, [[2048, 2048, 'srgb'], [2048, 2048, 'linear'], [2048, 2048, 'linear']],
      'gold remains fully metallic and uses baked albedo, roughness and normal atlases');
    assert.equal(mounted.columnAtlases.length, 10, 'both columns and capitals use the dedicated atlas');
    assert(mounted.columnAtlases.every(([height, colorSpace]) => height === 1024 && colorSpace === 'srgb'));
  }
  await delphi.close();
  console.log(`Delphi asset loader: plays before downloads finish; ${delphiAssets ? 'test exports' : 'fixture GLBs'} stream in, scan moves, markers remain interactive, and a missing scan GLB keeps only its fallback.`);

  const lightsOnly = await browser.newPage();
  const lightsOnlyErrors = [];
  await lightsOnly.addInitScript(() => {
    const getExtension = WebGL2RenderingContext.prototype.getExtension;
    WebGL2RenderingContext.prototype.getExtension = function (name) {
      return name === 'EXT_color_buffer_float' ? null : getExtension.call(this, name);
    };
  });
  lightsOnly.on('pageerror', e => lightsOnlyErrors.push(e.message));
  lightsOnly.on('console', m => { if (m.type() === 'error') lightsOnlyErrors.push(m.text()); });
  let requestedHdri = false;
  lightsOnly.on('request', r => { if (r.url().endsWith('/studio-small-09.json')) requestedHdri = true; });
  await lightsOnly.route('**/games/delphi/assets/*.glb', route => route.fulfill({
    contentType: 'model/gltf-binary', path: GLB_FILE,
  }));
  await lightsOnly.goto(`http://127.0.0.1:${PORT}/games/delphi/index.html`);
  const frame = await lightsOnly.waitForFunction(() => {
    const env = window.__arcadeEnv;
    return env?.assets.size === 3 && env.light?.areaLights?.length && env.frame;
  });
  await lightsOnly.waitForFunction(previous => window.__arcadeEnv.frame >= previous + 2, await frame.jsonValue());
  await lightsOnly.getByRole('group', { name: 'Scan marks' }).getByRole('button', { name: 'Scan collar mark' }).click();
  assert.deepEqual(await lightsOnly.evaluate(() => {
    const { renderer, light, state, error } = window.__arcadeEnv;
    return { hdr: renderer.hdr, map: light.map, scanned: state.scanned.includes(0), error };
  }), { hdr: false, map: undefined, scanned: true, error: undefined });
  assert.equal(requestedHdri, false, 'skip the HDRI download when float color buffers are unavailable');
  assert.deepEqual(lightsOnlyErrors, []);
  await lightsOnly.close();
  console.log('Delphi without EXT_color_buffer_float: all models stream, lights-only rendering continues, and the collar scan works.');

  // 3. Verify boot() itself on a fixture page: the host game's own game.js is stubbed out and any
  // authored asset placements are stripped from its scene.json, so per-game loaders never affect this check.
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('**/games/many-hands/game.js', route => route.fulfill({
    contentType: 'text/javascript', body: 'window.__fixtureReady = true;'
  }));
  await page.route('**/games/many-hands/scene.json', async route => {
    const recipe = await (await route.fetch()).json();
    for (const node of recipe.nodes) delete node.asset;
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(recipe) });
  });
  await page.goto(`http://127.0.0.1:${PORT}/games/many-hands/index.html?t=1`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__fixtureReady === true, null, { timeout: 25000 });

  const result = await page.evaluate(async ({ assetId }) => {
    const { boot } = await import('/games/shared/scene-runtime.js');
    const { loadGltf } = await import('/assets/67js/gltf.js');

    let disposedCount = 0;
    const loaderArgs = {};
    async function loadSample(recipe, ctx) {
      loaderArgs.hasNodes = Array.isArray(recipe.nodes) && recipe.nodes.length > 0;
      loaderArgs.id = ctx.id;
      loaderArgs.hasEntry = Boolean(ctx.entry?.title);
      loaderArgs.hasParams = ctx.params instanceof URLSearchParams;
      const glb = await loadGltf('/test-results/sample-asset-loader.glb');
      const origDispose = glb.dispose;
      glb.dispose = () => { disposedCount++; origDispose?.(); };
      recipe.nodes.push({
        id: 'asset-fixture', parent: null, translation: [0, 0.5, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
        asset: { id: assetId }
      });
      return new Map([[`${assetId}:0`, glb]]);
    }

    // Explicit 2-arg boot() with no loader
    const env0 = await boot('many-hands', () => {});
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const noLoaderAssets = env0.assets;
    const noLoaderFrame = env0.frame;
    env0.dispose();

    // Callback form
    const env1 = await boot('many-hands', env => {
      env.set('asset-fixture', { translation: [1.25, 0.5, -0.5] });
    }, loadSample);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const inspected1 = env1.scene.inspect();
    const hasPart1 = env1.scene.parts.some(p => p.name === 'asset-fixture/0');
    const frame1 = env1.frame;
    const error1 = env1.error || null;
    env1.dispose();
    const disposedAfter1 = disposedCount;

    // Options-object form
    const env2 = await boot('many-hands', () => {}, { loadAssets: loadSample });
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const inspected2 = env2.scene.inspect();
    env2.dispose();
    const disposedAfter2 = disposedCount;

    // Invalid return type check
    let invalidError = null;
    try {
      await boot('many-hands', () => {}, async () => ({ notAMap: true }));
    } catch (e) {
      invalidError = e.name + ': ' + e.message;
    }

    return {
      noLoaderAssets,
      noLoaderFrame,
      loaderArgs,
      assets1: inspected1.assets,
      hasPart1,
      frame1,
      error1,
      disposedAfter1,
      assets2: inspected2.assets,
      disposedAfter2,
      invalidError
    };
  }, { assetId: ASSET_ID });

  assert.deepEqual(errors, [], `unexpected browser errors: ${errors.join('; ')}`);
  assert.equal(result.noLoaderAssets, null, '2-arg boot() without a loader must leave env.assets null');
  assert(result.noLoaderFrame > 0, '2-arg boot() without a loader must render frames');
  assert.deepEqual(result.loaderArgs, { hasNodes: true, id: 'many-hands', hasEntry: true, hasParams: true });
  assert.equal(result.assets1?.length, 1);
  assert.equal(result.assets1[0].node, 'asset-fixture');
  assert.equal(result.assets1[0].assetId, ASSET_ID);
  assert.equal(result.assets1[0].parts, 1);
  assert.deepEqual(result.assets1[0].materials, ['sample_mat']);
  assert.equal(result.hasPart1, true, 'expanded GLB part asset-fixture/0 must be in scene.parts');
  assert(result.frame1 > 0, 'scene with GLB asset must render frames');
  assert.equal(result.error1, null, 'scene with GLB asset must not error during render');
  assert.equal(result.disposedAfter1, 1, 'env.dispose() must dispose decoded GLB assets');
  assert.equal(result.assets2?.length, 1, 'options object { loadAssets } must also load GLB assets');
  assert.equal(result.disposedAfter2, 2);
  assert.match(result.invalidError || '', /^TypeError:/);

  console.log('Scene asset loader tests passed: .glb MIME, 3 existing games unchanged, GLB decode/mount/transform/dispose via boot() callback & options.');
} catch (err) {
  console.error(err, stderr);
  process.exitCode = 1;
} finally {
  await browser?.close();
  server.kill('SIGTERM');
  fs.rmSync(GLB_FILE, { force: true });
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
}
