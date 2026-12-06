import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin = process.env.STATIC_ORIGIN || 'http://127.0.0.1:8080';
const browser = await chromium.launch({ args: ['--enable-webgl', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/games/cork-gallery/assets/plate_brass.glb', route =>
    route.fulfill({ status: 404 }));
  const missingPlate = page.waitForResponse(response =>
    response.url().endsWith('/games/cork-gallery/assets/plate_brass.glb'));
  await page.goto(new URL('/games/cork-gallery/index.html', origin).href);
  assert.equal((await missingPlate).status(), 404);
  await page.waitForFunction(() => window.__game?.frame > 0 && window.__game.assets.size === 6);
  const actual = await page.evaluate(async () => {
    const { nodes: placements } = await (await fetch('./assets/placements.json')).json();
    const { scene, state } = window.__game;
    const { nodes } = scene.exportRecipe();
    const activePlate = nodes.find(node => node.id === 'plate-2');
    const authoredPlates = new Set(placements.filter(node => node.model === 'plate_brass').map(node => node.id));
    return {
      phase: state.phase,
      proceduralPlate: Boolean(activePlate?.geometry && activePlate.visible !== false && activePlate.scale[0] > .01),
      authoredPlate: nodes.some(node => authoredPlates.has(node.id)),
      gallery: nodes.some(node => node.id === 'gallery-set' && node.asset),
    };
  });
  assert.deepEqual(actual, { phase: 'practice', proceduralPlate: true, authoredPlate: false, gallery: true });
  await page.locator('#fire').click();
  await page.waitForFunction(() => Boolean(window.__game?.state.impact));
  assert.deepEqual(errors, []);
  console.log('Cork Gallery real loader: plate GLB 404 kept the procedural plate, installed the other six models, and allowed a practice shot.');
} finally {
  await browser.close();
}
