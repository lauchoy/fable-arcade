import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';

const origin = process.env.STATIC_ORIGIN || 'http://127.0.0.1:8080';
const browser = await chromium.launch({ args: ['--enable-webgl', '--enable-unsafe-swiftshader'] });
async function checkFallback(fault) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const model = fault === 'mount' ? 'gallery-set' : 'plate_brass';
  const asset = '/games/cork-gallery/assets/' + model + '.glb';
  if (fault === '404') await page.route('**' + asset, route => route.fulfill({ status: 404 }));
  if (fault === 'decode') {
    const corrupt = Buffer.from('glTF\x02\x00\x00\x00\x40\x00\x00\x00');
    const digest = createHash('sha256').update(corrupt).digest('hex');
    await page.route('**/games/cork-gallery/assets/placements.json', async route => {
      const response = await route.fetch();
      const json = await response.json();
      json.assets[model] = digest;
      await route.fulfill({ response, json });
    });
    await page.route('**' + asset, route =>
      route.fulfill({ contentType: 'model/gltf-binary', body: corrupt }));
  }
  if (fault === 'mount') {
    await page.route('**' + asset, async route => {
      await page.waitForFunction(() => window.__game?.frame > 0);
      await page.evaluate(() => {
        const { renderer, scene } = window.__game;
        const replace = renderer.replaceParts;
        renderer.replaceParts = function (...args) {
          const result = replace.apply(this, args);
          if (scene.exportRecipe().nodes.some(node => node.id === 'gallery-set')) {
            renderer.replaceParts = replace;
            throw new Error('Injected mount failure after replacing renderer parts');
          }
          return result;
        };
      });
      await route.continue();
    });
  }
  const response = page.waitForResponse(response => response.url().endsWith(asset));
  const fallback = page.waitForEvent('console', {
    predicate: message => message.type() === 'warning' &&
      message.text().includes('Cork Gallery kept its procedural ' + model + ':'),
  });
  await page.goto(new URL('/games/cork-gallery/index.html', origin).href);
  assert.equal((await response).status(), fault === '404' ? 404 : 200);
  const warning = (await fallback).text();
  if (fault === 'decode') assert.match(warning, /Invalid GLB version or declared length/);
  if (fault === 'mount') assert.match(warning, /Injected mount failure after replacing renderer parts/);
  await page.waitForFunction(() => window.__game?.frame > 0 && window.__game.assets.size === 6);
  const actual = await page.evaluate(async model => {
    const { nodes: placements } = await (await fetch('./assets/placements.json')).json();
    const { scene, state, assets, renderer } = window.__game;
    const { nodes } = scene.exportRecipe();
    const procedural = nodes.find(node => node.id === (model === 'gallery-set' ? 'backboard' : 'plate-2'));
    const part = scene.parts.find(part => part.name === procedural?.id);
    const installed = new Set(nodes.filter(node => node.asset).map(node => node.id));
    return {
      phase: state.phase,
      procedural: Boolean(procedural?.geometry && procedural.visible !== false && procedural.scale[0] > .01 &&
        renderer.partLocations.has(part)),
      partsBound: scene.parts.every(part => renderer.partLocations.has(part)),
      correctPlacements: placements.every(node => installed.has(node.id) === (node.model !== model)),
      assets: assets.size,
    };
  }, model);
  assert.deepEqual(actual, { phase: 'practice', procedural: true, partsBound: true, correctPlacements: true, assets: 6 }, fault);
  const frame = await page.evaluate(() => window.__game.frame);
  await page.waitForFunction(frame => window.__game.frame >= frame + 3, frame);
  await page.locator('#fire').click();
  await page.waitForFunction(() => Boolean(window.__game?.state.impact));
  assert.equal(await page.evaluate(() => window.__game.error), undefined);
  assert.deepEqual(errors, []);
  console.log('Cork Gallery real loader:', fault, 'kept', model, 'procedural; six other models installed, frames advanced, and a practice shot resolved.');
  await page.close();
}

try {
  for (const fault of ['404', 'decode', 'mount']) await checkFallback(fault);
} finally {
  await browser.close();
}
