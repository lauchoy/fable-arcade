import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';

const origin = process.env.STATIC_ORIGIN || 'http://127.0.0.1:8080';
const browser = await chromium.launch({ args: ['--enable-webgl', '--enable-unsafe-swiftshader'] });

async function checkMovingRail(page) {
  await page.locator('#start-rounds').click();
  await page.evaluate(() => { window.__game.auto = true; });
  await page.waitForFunction(() => {
    const game = window.__game;
    if (game.state.round !== 1) return false;
    game.auto = false;
    return true;
  });
  const result = await page.evaluate(async () => {
    const { PLATE_RADIUS, targetAt } = await import('./range.js');
    const { nodes } = await (await fetch('./assets/placements.json')).json();
    const { scene, state } = window.__game;
    const bounds = new Map(scene.worldBounds().map(part => [part.name, part]));
    const [first, second] = state.targets;
    const swing = axis => second.travel * axis(second.id * 1.6) - first.travel * axis(first.id * 1.6);
    const closestTime = (Math.atan2(swing(Math.sin), swing(Math.cos)) + 1.5 * Math.PI) / 2.8;
    return {
      hitRadius: PLATE_RADIUS,
      minimumGap: targetAt(second, closestTime)[0] - targetAt(first, closestTime)[0],
      targets: state.targets.map(({ id }) => {
        const mark = nodes.find(node => node.slot === 'bull' && node.index === id);
        const plate = bounds.get('plate-' + id);
        const bull = [...bounds.values()].find(part => part.name.startsWith(mark.id + '/'));
        return {
          id,
          width: plate && plate.max[0] - plate.min[0],
          markInFront: Boolean(bull && plate && bull.max[0] - bull.min[0] > .01 &&
            bull.min[2] > plate.max[2]),
        };
      }),
    };
  });
  assert.equal(result.hitRadius, .5);
  assert.deepEqual(result.targets.map(target => target.id), [5, 6, 7, 8, 9]);
  for (const { id, width, markInFront } of result.targets) {
    assert.ok(markInFront, 'Aiming mark must render in front of procedural plate ' + id);
    assert.ok(width > 0 && width <= .85 + 1e-6, 'Unexpected procedural display width: ' + width);
  }
  assert.ok(result.minimumGap > (result.targets[0].width + result.targets[1].width) / 2);
  console.log('Moving Rail: five aiming marks visible; procedural plates 5 and 6 clear at closest approach.');
}

async function checkFallback(fault, model = 'plate_brass') {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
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
    const manifest = await page.request.get(new URL('/games/cork-gallery/assets/placements.json', origin).href);
    const { nodes } = await manifest.json();
    const placement = nodes.find(node => node.model === model).id;
    const mark = nodes.find(node => node.model === 'bullseye').id;
    await page.route('**' + asset, async route => {
      await page.waitForFunction(() => window.__game?.frame > 0);
      if (model === 'plate_brass') {
        await page.waitForFunction(id => window.__game.nodes.has(id), mark);
      }
      await page.evaluate(placement => {
        const { renderer, scene } = window.__game;
        const replace = renderer.replaceParts;
        renderer.replaceParts = function (...args) {
          const result = replace.apply(this, args);
          if (scene.exportRecipe().nodes.some(node => node.id === placement)) {
            renderer.replaceParts = replace;
            throw new Error('Injected mount failure after replacing renderer parts');
          }
          return result;
        };
      }, placement);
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
  if (model === 'plate_brass') await checkMovingRail(page);
  assert.equal(await page.evaluate(() => window.__game.error), undefined);
  assert.deepEqual(errors, []);
  console.log('Cork Gallery real loader:', fault, 'kept', model, 'procedural; six other models installed, frames advanced, and a practice shot resolved.');
  await page.close();
}

try {
  for (const fault of ['404', 'decode', 'mount']) await checkFallback(fault);
  await checkFallback('mount', 'gallery-set');
} finally {
  await browser.close();
}
