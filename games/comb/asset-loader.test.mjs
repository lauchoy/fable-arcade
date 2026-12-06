// With npm start running, run node --test games/comb/asset-loader.test.mjs.
// Set COMB_TEST_URL if the server is not at http://127.0.0.1:8080.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { chromium } from 'playwright';

test('Comb renders on desktop WebGL2 without float color buffers', async () => {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
    await page.addInitScript(() => {
      const getExtension = WebGL2RenderingContext.prototype.getExtension;
      WebGL2RenderingContext.prototype.getExtension = function (name) {
        return name === 'EXT_color_buffer_float' ? null : getExtension.call(this, name);
      };
    });
    const base = process.env.COMB_TEST_URL || 'http://127.0.0.1:8080';
    await page.goto(new URL('/games/comb/index.html?t=0', base).href);
    await page.waitForFunction(() => window.__game?.error || window.__game?.frame > 2, null, { timeout: 30000, polling: 150 });
    const state = await page.evaluate(() => {
      const { error, renderer, light } = window.__game;
      return { error, hdr: renderer.capabilities.hdr, map: Boolean(light?.map) };
    });
    assert.deepEqual(state, { error: undefined, hdr: false, map: false });
  } finally {
    await browser.close();
  }
});

test('Comb stays playable when one GLB is missing and another fails to mount', async () => {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const floorGate = Promise.withResolvers();
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
    const errors = [];
    const missing = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', response => {
      if (new URL(response.url()).pathname.endsWith('/assets/label.glb')) missing.push(response.status());
    });
    await page.route('**/games/comb/assets/label.glb', route => route.fulfill({ status: 404 }));
    await page.route('**/games/comb/assets/floor.glb', async route => {
      await floorGate.promise;
      await route.continue();
    });
    const base = process.env.COMB_TEST_URL || 'http://127.0.0.1:8080';
    await page.goto(new URL('/games/comb/index.html', base).href, { waitUntil: 'domcontentloaded' });
    const wait = { timeout: 30000, polling: 150 };
    await page.waitForFunction(() => window.__game?.frame > 0 && document.querySelector('#loading').hidden, null, wait);
    assert.equal(await page.evaluate(() => window.__game.scene.exportRecipe().nodes.find(node => node.id === 'floor').geometry), 'box');
    assert(await page.getByRole('button', { name: 'Start pouring', exact: true }).isEnabled());
    await page.evaluate(() => {
      const game = window.__game;
      const { renderer, scene } = game;
      const { context } = renderer;
      const replaceParts = renderer.replaceParts;
      renderer.replaceParts = function (...args) {
        if (!scene.exportRecipe().nodes.find(node => node.id === 'floor').asset) return replaceParts.apply(this, args);
        renderer.replaceParts = replaceParts;
        const getError = context.getError;
        context.getError = () => context.INVALID_OPERATION;
        try {
          return replaceParts.apply(this, args);
        } catch (error) {
          window.testMountFailure = { message: error.message, frame: game.frame };
          throw error;
        } finally {
          context.getError = getError;
        }
      };
    });
    floorGate.resolve();
    await page.waitForFunction(() => {
      const game = window.__game;
      const caustic = game.scene.exportRecipe().nodes.find(node => node.id === 'caustic-pool');
      return window.testMountFailure && game.frame > window.testMountFailure.frame + 1
        && game.assets.size - Number(Boolean(caustic.asset)) === 10;
    }, null, wait);

    const aim = await page.evaluate(() => window.__game.state.aim);
    await page.getByRole('button', { name: 'Right →', exact: true }).press('Enter');
    await page.waitForFunction(previous => window.__game.state.aim > previous, aim, wait);

    const state = await page.evaluate(() => {
      const { renderer, scene, error } = window.__game;
      const { nodes } = scene.exportRecipe();
      const primitive = id => {
        const node = nodes.find(node => node.id === id);
        const part = scene.parts.find(part => part.name === id);
        return { geometry: node.geometry, asset: node.asset, drawn: renderer.partLocations.has(part) };
      };
      return {
        error, label: primitive('label'), floor: primitive('floor'),
        failure: window.testMountFailure.message,
      };
    });
    assert.deepEqual(missing, [404]);
    assert.match(state.failure, /^WebGL replacement allocation failed/);
    assert.equal(state.error, undefined);
    for (const node of [state.label, state.floor]) assert.deepEqual(node, { geometry: 'box', asset: undefined, drawn: true });
    assert.deepEqual(errors, []);
  } finally {
    floorGate.resolve();
    await browser.close();
  }
});

test('Comb stays playable when a GLB response is successful but corrupt', async () => {
  const label = await readFile(new URL('./assets/label.glb', import.meta.url));
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
    const labelRoute = '**/games/comb/assets/label.glb';
    await page.route(labelRoute, route => route.fulfill({
      status: 200, contentType: 'model/gltf-binary', body: label.subarray(0, 12),
    }));
    const base = process.env.COMB_TEST_URL || 'http://127.0.0.1:8080';
    const wait = { timeout: 30000, polling: 150 };
    const [response] = await Promise.all([
      page.waitForResponse(labelRoute, { timeout: wait.timeout }),
      page.waitForEvent('console', {
        predicate: message => message.type() === 'warning'
          && message.text().startsWith('Comb: using procedural label.')
          && message.text().includes('Invalid GLB version or declared length'),
        timeout: wait.timeout,
      }),
      page.goto(new URL('/games/comb/index.html', base).href, { waitUntil: 'domcontentloaded' }),
    ]);
    assert.equal(response.status(), 200);
    await page.waitForFunction(() => {
      const game = window.__game;
      if (game?.error) return true;
      const models = game?.scene.exportRecipe().nodes.filter(node => node.asset && node.id !== 'caustic-pool');
      return models && new Set(models.map(node => node.asset.id)).size === 11;
    }, null, wait);
    const frame = await page.evaluate(() => window.__game.frame);
    await page.waitForFunction(frame => window.__game.error || window.__game.frame > frame + 2, frame, wait);
    const state = await page.evaluate(() => {
      const { renderer, scene, error } = window.__game;
      const { nodes } = scene.exportRecipe();
      const label = nodes.find(node => node.id === 'label');
      const part = scene.parts.find(part => part.name === 'label');
      return {
        error, geometry: label.geometry, asset: label.asset,
        drawn: renderer.partLocations.has(part),
        registered: scene.parts.every(part => renderer.partLocations.has(part)),
      };
    });
    assert.deepEqual(state, {
      error: undefined, geometry: 'box', asset: undefined, drawn: true, registered: true,
    });
  } finally {
    await browser.close();
  }
});

test('Comb keeps its polished scene and frame loop when a downgrade fails', async () => {
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
    const base = process.env.COMB_TEST_URL || 'http://127.0.0.1:8080';
    await page.goto(new URL('/games/comb/index.html?t=0', base).href);
    const wait = { timeout: 30000, polling: 150 };
    await page.waitForFunction(() => window.__game?.frame > 0 && window.__game.assets.size === 13, null, wait);
    const poolWidth = () => window.__game.scene.parts.find(part => part.name === 'caustic-pool/0').matrix[0];
    const emptyWidth = await page.evaluate(poolWidth);
    await page.evaluate(() => { window.__game.state.fill = 0.65; });
    await page.waitForFunction(width => window.__game.scene.parts.find(part => part.name === 'caustic-pool/0').matrix[0] > width, emptyWidth, wait);
    const rollback = await page.evaluate(async () => {
      const { economizeCombScene } = await import('/games/comb/asset-loader.js');
      const { assets, renderer, scene } = window.__game;
      const recipe = scene.exportRecipe();
      const honey = scene.parts.find(part => part.name === 'fill/0');
      const caustic = scene.parts.find(part => part.name === 'caustic-pool/0');
      const contact = scene.parts.find(part => part.name === 'lid/1');
      const glass = scene.parts.find(part => part.name === 'vessel/0');
      const rim = scene.parts.find(part => part.name === 'lip/0');
      const dipper = scene.parts.find(part => part.name === 'dipper/0');
      const priorAssets = new Map(assets);
      const ratio = renderer.pixelRatio;
      const size = [renderer.canvas.width, renderer.canvas.height];
      const { context } = renderer;
      const replaceParts = renderer.replaceParts;
      renderer.replaceParts = function (...args) {
        renderer.replaceParts = replaceParts;
        const getError = context.getError;
        context.getError = () => context.INVALID_OPERATION;
        try {
          return replaceParts.apply(this, args);
        } finally {
          context.getError = getError;
        }
      };
      let failure;
      try {
        await economizeCombScene(window.__game);
      } catch (error) {
        failure = error.message;
      } finally {
        renderer.replaceParts = replaceParts;
      }
      const restoredRecipe = scene.exportRecipe();
      return {
        failure,
        honeyBlend: honey?.material.alphaMode,
        honeyGradient: Boolean(honey?.geometry.colors),
        honeyOpacityMap: Boolean(honey?.material.map),
        causticBlend: caustic?.material.alphaMode,
        contactBlend: contact?.material.alphaMode,
        glassSheen: glass?.material.sheenColor?.some(channel => channel > 0),
        glassOpacity: glass.material.opacity,
        rimMetallic: rim.material.metallic,
        dipperNormalMap: Boolean(dipper.material.normalMap),
        restored: JSON.stringify(recipe) === JSON.stringify(restoredRecipe)
          && [...priorAssets].every(([id, asset]) => assets.get(id) === asset)
          && renderer.pixelRatio === ratio && renderer.canvas.width === size[0] && renderer.canvas.height === size[1],
        registered: scene.parts.every(part => renderer.partLocations.has(part)),
        frame: window.__game.frame,
      };
    });
    const revision = await page.evaluate(() => {
      const game = window.__game;
      game.set('scene-player', { translation: [0, 0, 5] });
      return game.scene.revision;
    });
    await page.waitForFunction(({ frame, revision }) => window.__game.error
      || (window.__game.frame > frame + 2 && window.__game.scene.revision > revision), { frame: rollback.frame, revision }, wait);
    assert.equal(await page.evaluate(() => window.__game.error), undefined);
    assert.match(rollback.failure, /^WebGL replacement allocation failed/);
    assert.equal(rollback.honeyBlend, 'blend');
    assert.equal(rollback.honeyGradient, true);
    assert.equal(rollback.honeyOpacityMap, true);
    assert.equal(rollback.causticBlend, 'add');
    assert.equal(rollback.contactBlend, 'blend');
    assert.equal(rollback.glassSheen, true);
    assert(rollback.glassOpacity < 0.1);
    assert.equal(rollback.rimMetallic, 1);
    assert.equal(rollback.dipperNormalMap, true);
    assert.equal(rollback.restored, true);
    assert.equal(rollback.registered, true);
    const recovery = await page.evaluate(async () => {
      const { economizeCombScene } = await import('/games/comb/asset-loader.js');
      const game = window.__game;
      const { renderer, scene } = game;
      const { context } = renderer;
      const replaceParts = renderer.replaceParts;
      const getError = context.getError;
      let failed = 0;
      renderer.replaceParts = function (parts) {
        const reject = failed < 2 || parts.some(part => part.name === 'floor/0');
        if (reject) context.getError = () => context.OUT_OF_MEMORY;
        try { return replaceParts.call(this, parts); }
        catch (error) { failed++; throw error; }
        finally { context.getError = getError; }
      };
      let failure;
      try { await economizeCombScene(game); }
      catch (error) { failure = error.message; }
      finally { renderer.replaceParts = replaceParts; }
      const floor = scene.exportRecipe().nodes.find(node => node.id === 'floor');
      return {
        failed, failure, floor: floor.geometry,
        honey: scene.parts.some(part => part.name === 'fill/0'),
        registered: scene.parts.every(part => renderer.partLocations.has(part)),
        frame: game.frame,
      };
    });
    assert.equal(recovery.failed, 3);
    assert.match(recovery.failure, /^WebGL replacement allocation failed/);
    assert.equal(recovery.floor, 'box');
    assert.equal(recovery.honey, true);
    assert.equal(recovery.registered, true);
    await page.getByRole('button', { name: 'Right →', exact: true }).press('Enter');
    await page.waitForFunction(frame => window.__game.error || window.__game.frame > frame + 2, recovery.frame, wait);
    assert.equal(await page.evaluate(() => window.__game.error), undefined);
    const economical = await page.evaluate(async () => {
      const { economizeCombScene } = await import('/games/comb/asset-loader.js');
      await economizeCombScene(window.__game);
      const { parts } = window.__game.scene;
      return {
        honeyBlend: parts.find(part => part.name === 'fill/0').material.alphaMode,
        caustic: parts.some(part => part.name === 'caustic-pool/0'),
        contact: parts.some(part => part.name === 'lid/1'),
      };
    });
    assert.deepEqual(economical, { honeyBlend: 'opaque', caustic: false, contact: false });
  } finally {
    await browser.close();
  }
});
