/* Browser end-to-end suite: every game loads, draws, accepts input, and its
   ?auto=1 attract bot completes a run; then host -> API -> restore is checked.
   Run: npm run test:e2e   (requires `npx playwright install chromium`) */
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { tarnFallback, tarnPlaythrough } from './tarn-playthrough.mjs';
import { playBreakwater } from '../games/breakwater/playtest.mjs';
import { playBoxFort } from './box-fort.mjs';
import { checkPinballVariants, playPinball } from '../games/under-the-glass/playthrough.mjs';
import { checkCombRecords, playComb } from './comb-playthrough.mjs';
import { WALLS, suggest } from '../games/tile-river/board.js';
import { playCorkGallery, verifyConcurrentRecords, verifyProfileRecords, verifyStreak } from './cork-gallery.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = Number(process.env.E2E_PORT || 8091);
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = process.env.E2E_SHOTS || '/tmp/fable-arcade-shots';
const RECORD_COMB = !!process.env.COMB_VIDEO;
const DATA = process.env.E2E_DATA || '/tmp/fable-arcade-e2e-data';
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'assets/manifest.js'), 'utf8'), sandbox);
const GAMES = sandbox.window.ARCADE_GAMES;
const WORLD_GAMES = ['under-the-glass', 'box-fort', 'breakwater'];
const only = process.argv.find(a => a.startsWith('--game='));
const many = process.argv.find(a => a.startsWith('--games='));
const hostOnly = process.argv.includes('--host-only');
const mobileOnly = process.argv.includes('--mobile-only');
const ids = hostOnly ? null : (many ? many.slice(8).split(',').filter(Boolean) : (only ? [only.slice(7)] : null));
const SELECTED = hostOnly ? [] : (ids ? GAMES.filter(g => ids.includes(g.id)) : GAMES);
const RECORD_SEED = process.env.E2E_SEED_RECORD === '1';
const RECORD_CRYSTAL = process.env.E2E_CRYSTAL_RECORD === '1';
const RECORD_PINBALL = process.env.E2E_PINBALL_RECORD === '1';
const pinballCapture = (page, mode) => async name => {
  if (RECORD_PINBALL) await page.screenshot({ path: path.join(SHOTS, `pinball-${mode}-${name}.png`), scale: 'css' });
};
fs.mkdirSync(SHOTS, { recursive: true });
fs.rmSync(DATA, { recursive: true, force: true });

const results = [];
const server = spawn(process.execPath, ['server/server.mjs'], {
  cwd: ROOT, env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe']
});
let serverLog = '';
server.stdout.on('data', d => { serverLog += d; });
server.stderr.on('data', d => { serverLog += d; });

async function waitForHealth() {
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(BASE + '/api/health'); if (r.ok) return; } catch (e) { /* not yet */ }
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error('server did not start:\n' + serverLog);
}
async function playWorldInput(page, id) {
  const options = { timeout: 10000 };
  if (id === 'box-fort') await page.getByRole('button', { name: 'Start patrol', exact: true }).click();
  await page.keyboard.down('KeyW');
  try {
    await page.waitForFunction(() => window.__game.state.player[2] < 2.5, null, options);
  } finally {
    await page.keyboard.up('KeyW');
  }
  await page.keyboard.down('ArrowRight');
  try {
    await page.waitForFunction(() => window.__game.state.yaw > 0, null, options);
  } finally {
    await page.keyboard.up('ArrowRight');
  }
  await page.mouse.move(640, 250);
  await page.mouse.down();
  try {
    await page.waitForFunction(() => window.__game.state.fired > 0, null, options);
  } finally {
    await page.mouse.up();
  }
  await page.waitForFunction(() => window.__game.state.fired > 0, null, options);
}

async function finishSeedStory(page, touch) {
  const viewport = touch ? 'touch' : 'desktop';
  const choose = async (label, key = 'Space') => {
    const button = page.getByRole('button', { name: label, exact: true });
    if (touch) await button.tap();
    else await button.press(key);
  };
  const shot = async name => {
    if (RECORD_SEED) await page.screenshot({ path: path.join(SHOTS, `seed-${viewport}-${name}.png`), scale: 'css' });
  };
  const status = () => page.locator('#status').textContent();
  const chapter = () => page.locator('#chapters [aria-current="step"]').textContent();
  const marks = () => page.evaluate(() => window.__arcadeEnv.state.marks.length);
  const verifyRendered = () => page.evaluate(() => new Promise(requestAnimationFrame));
  const seasons = [
    ['Spring', 'Plant the seed', /needs a place to grow/, /shoot lifts the soil/],
    ['Summer', touch ? 'Catch a rain shower' : 'Water the tree', /needs water/, /leaves lift/],
    ['Autumn', 'Shade the roots', /roots lie bare/, /blanket covers the roots/],
    ['Winter', touch ? 'Brush off the snow' : 'Shake the trunk', /weighs down the branches/, /snow (falls|drops)/i],
    ['Spring again', 'Gather the seed', /the one you planted/, /grow into another tree/],
  ];
  if (touch) {
    assert.equal(await page.evaluate(() => Arcade.sound.enabled), false);
    await choose('Enable sound');
    assert.equal(await page.evaluate(() => Arcade.sound.enabled), true);
  }
  for (const [index, [season, action, need, result]] of seasons.entries()) {
    assert.equal(await chapter(), season);
    assert.match(await status(), need);
    await verifyRendered();
    await shot(`${index + 1}-need`);
    if (!touch && index === 0) await page.keyboard.press('Space');
    else await choose(action);
    await page.waitForFunction(pattern => new RegExp(pattern, 'i').test(document.querySelector('#status').textContent), result.source);
    await verifyRendered();
    await shot(`${index + 1}-care`);
    if (!touch && index === 0) {
      const t = await page.evaluate(() => window.__arcadeEnv.t);
      await page.waitForFunction(start => window.__arcadeEnv.t - start > 2.3, t);
      assert.equal(await chapter(), 'Spring', 'care does not advance the chapter on a timer');
    }
    if (!touch && index === 2) {
      await page.reload();
      await page.locator('#loading').waitFor({ state: 'hidden' });
      assert.equal(await chapter(), 'Autumn');
      assert.match(await status(), result, 'reload keeps the selected care outcome');
      assert.equal(await marks(), 3);
      await choose(/^\d*\s*Spring$/);
      assert.match(await status(), /a gold seed/i, 'replay starts a chapter at its original need');
      await choose('Plant under leaves');
      assert.match(await status(), /shoot finds a gap/);
      assert.equal(await marks(), 3, 'replay does not score or move the bookmark');
      await choose('Return to bookmark');
      assert.equal(await chapter(), 'Autumn');
      assert.match(await status(), result);
    }
    await choose(index < seasons.length - 1 ? 'Next chapter' : 'Read the ending', index === 0 ? 'Enter' : 'Space');
  }
  assert.match(await status(), /^Game cleared\./);
  assert.match(await page.locator('#end-score').textContent(), /^Game cleared\. 1000 points\./);
  assert.match(await page.locator('#epilogue').textContent(), /grow into another tree/);
  await verifyRendered();
  await shot('clear');
  if (touch) {
    await choose('Mute sound');
    assert.equal(await page.evaluate(() => Arcade.sound.enabled), false);
  }
  if (!touch) {
    await choose('Replay chapters');
    await choose('Plant the new seed');
    assert.match(await status(), /second tree can grow/);
    await choose('Return to the ending');
    assert.match(await page.locator('#epilogue').textContent(), /grow into another tree/);
    await page.reload();
    await page.locator('#loading').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#end').isVisible(), true, 'the ending survives reload');
    await checkSeedProfileRestore(page);
    await choose('Start a new story');
    await page.waitForFunction(() => document.querySelector('#chapter').textContent === 'One small seed');
    assert.equal(await marks(), 0, 'a new story resets the bookmark and run score');
  }
}

async function checkSeedProfileRestore(page) {
  const first = await page.evaluate(() => Arcade.progress());
  const otherId = 'SEEDTESTPROFILE1';
  for (const doc of [first, { playerId: otherId, games: {} }]) {
    const response = await page.request.put(BASE + '/api/progress/' + doc.playerId, { data: doc });
    assert.equal(response.ok(), true, 'could not seed the restore fixture');
  }
  const gameUrl = page.url();
  const restore = async id => {
    await page.goto(BASE + '/');
    await page.locator('#progressBtn').click();
    await page.locator('#restoreInput').fill(id);
    await page.locator('#restoreBtn').click();
    await page.locator('#restoreBtn').click();
    await page.getByText('The site loaded your progress.').waitFor();
    await page.goto(gameUrl);
    await page.locator('#loading').waitFor({ state: 'hidden' });
  };
  await restore(otherId);
  assert.equal(await page.locator('#end').isVisible(), false, 'restoring a fresh profile must not show the previous ending');
  assert.equal(await page.evaluate(() => window.__game.score), 0, 'restoring a fresh profile must not carry over points');
  await page.getByRole('button', { name: 'Plant the seed', exact: true }).click();
  await restore(first.playerId);
  assert.equal(await page.locator('#end').isVisible(), true, 'restoring the original profile keeps its own ending');
}

async function useCrystalCameraShortcut(page, key, name) {
  const light = page.locator('#controls input:focus');
  assert.equal(await light.count(), 1, 'the light slider should have focus');
  const previousEye = await page.evaluate(() => window.__game.camera.eye);
  await page.keyboard.press(key);
  const view = page.getByRole('group', { name: 'Camera views' }).getByRole('button', { name, exact: true });
  assert.equal(await view.getAttribute('aria-pressed'), 'true', `Digit${key} selects ${name} with the slider focused`);
  await page.waitForFunction(eye => window.__game.camera.eye.some((v, i) => v !== eye[i]), previousEye);
  assert.equal(await light.count(), 1, 'changing view leaves focus on the light slider');
}

async function finishCrystalStudy(page, touch) {
  const light = page.getByRole('slider', { name: 'Light angle' });
  const ice = page.getByRole('button', { name: /^Turn ice/ });
  const activate = button => touch ? button.tap() : button.press('Space');
  const shot = name => page.screenshot({ path: path.join(SHOTS, `crystal-${touch ? 'touch' : 'desktop'}-${name}.png`) });
  const state = () => page.evaluate(() => ({
    angle: window.__game.state.angle, facet: window.__game.state.facet,
    stage: window.__game.state.stage, score: window.__game.score,
  }));
  async function aim(angle) {
    await light.scrollIntoViewIfNeeded();
    const box = await light.boundingBox();
    const x = box.x + 8 + (box.width - 16) * (angle + 3.14) / 6.28;
    if (touch) await page.touchscreen.tap(x, box.y + box.height / 2);
    else await page.mouse.click(x, box.y + box.height / 2);
    assert.ok(Math.abs((await state()).angle - angle) <= 0.1, 'slider responds to a pointer on the track');
  }
  const waitStage = stage => page.waitForFunction(expected => window.__game.state.stage === expected, stage);
  if (touch) {
    const slider = await light.boundingBox(), cameras = await page.locator('#views').boundingBox();
    assert.ok(slider.y >= 0 && cameras.y + cameras.height <= 844, 'aim and camera controls fit at 390 by 844');
  }

  await aim(0.4);
  await waitStage(1);
  await aim(-1.5);
  await page.getByRole('status').filter({ hasText: /Turn ice to face 3 of 6. Light matches./ }).waitFor();
  const beforeHold = await page.evaluate(() => window.__game.t);
  await page.waitForFunction(t => window.__game.t >= t + 0.9, beforeHold);
  assert.equal((await state()).stage, 1, 'matching only the light cannot clear the Fan');
  await shot('fan');
  await activate(ice);
  assert.equal((await state()).facet, 1, 'one activation turns exactly one face');
  await activate(ice);
  await waitStage(2);
  await aim(2.4);
  await shot('crown');
  for (let i = 0; i < 3; i++) await activate(ice);

  const inspect = page.getByRole('button', { name: 'Inspect freely' });
  await inspect.waitFor();
  await page.locator('#end-score').waitFor();
  assert.match(await page.locator('#end-score').textContent(), /^[123]\/3 stars\. 750 points\./);
  assert.equal(await page.locator('#inspect:focus').count(), 1, 'completion focuses Inspect freely');
  if (!touch) {
    const start = await page.evaluate(() => window.__game.t);
    await page.waitForFunction(t => window.__game.t >= t + 1.5, start);
  }
  const composition = await page.evaluate(() => window.__game.camera.eye);
  await shot('reveal');
  await activate(inspect);
  assert.equal(await page.locator('input:focus').count(), 1, 'inspection focuses the light slider');
  if (!touch) await useCrystalCameraShortcut(page, '3', 'Rim');
  await activate(page.getByRole('button', { name: 'Fan', exact: true }));
  const fan = await state();
  assert.equal(fan.facet, 2);
  assert.ok(Math.abs(fan.angle + 1.5) <= 0.1);
  await activate(page.getByRole('button', { name: 'Above', exact: true }));
  await aim(-0.6);
  assert.equal((await state()).score, 750, 'free inspection scores no points');
  await shot('inspect');
  await activate(page.getByRole('button', { name: 'Replay reveal' }));
  await inspect.waitFor();
  await page.waitForFunction(eye => window.__game.camera.eye.every((v, i) => v === eye[i]), composition);
  assert.equal((await state()).score, 750, 'replaying the reveal scores no points');
  await activate(inspect);

  await page.reload();
  await page.locator('#loading').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('input:focus').count(), 1, 'restart focuses the slider');
  await activate(page.getByRole('button', { name: 'Open saved settings' }));
  await activate(page.getByRole('button', { name: 'Fan', exact: true }));
  assert.deepEqual(await state(), { ...fan, stage: 0, score: 0 }, 'reload restores the setting without replaying progress');
}

async function playGame(browser, g) {
  const errors = [], warnings = [];
  const result = { id: g.id, rank: g.rank, errors, warnings, frames: 0, fps: 0, completed: false, ms: 0, drew: false, inputOk: false };
  const t0 = Date.now();
  function watch(page) {
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('console', m => { if (m.type() === 'error' && errors.length < 20) errors.push('console: ' + m.text().slice(0, 240)); });
  }
  // A. The ?auto=1 attract bot plays an uninterrupted full run.
  const ctx = await browser.newContext({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  watch(page);
  try {
    await page.goto(`${BASE}/games/${g.id}/index.html?auto=1&seed=7`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => window.__arcadeEnv?.frame > 0);
    if (g.id === 'tile-river' && process.env.E2E_RIVER_CANVAS_BOARD === '1') {
      await page.evaluate(() => window.tileRiver.setCanvasBoard(true));
    }
    const env = await page.evaluate(() => {
      const e = window.__arcadeEnv;
      if (!e) return null;
      const c = document.querySelector('#stage');
      const board = e.id === 'tile-river' && document.querySelector('#tiles[data-canvas-board]');
      const minStageHeight = e.id === 'tarn' ? 180 : 300;
      let canvasSizeOk = e.w >= 300 && e.h >= minStageHeight;
      let drew = false;
      if (c) {
        const gl = c.getContext('webgl2');
        drew = !!gl && c.width > 100 && !e.error;
        if (board) {
          const canvasRect = c.getBoundingClientRect(), boardRect = board.getBoundingClientRect();
          const inset = window.tileRiver.getBoard()?.inset;
          canvasSizeOk = canvasRect.width > 100 && canvasRect.height > 100
            && !!inset && inset.left >= 0 && inset.top >= 0
            && Math.abs(boardRect.left - canvasRect.left - inset.left) <= 1
            && Math.abs(boardRect.top - canvasRect.top - inset.top) <= 1
            && Math.abs(inset.width - boardRect.width) <= 1 && Math.abs(inset.height - boardRect.height) <= 1
            && Math.abs(canvasRect.right - boardRect.right - inset.left) <= 1
            && Math.abs(canvasRect.bottom - boardRect.bottom - inset.top) <= 1;
        }
      }
      return { frames: e.frame, fps: e.fps, drew, canvas: !!c, canvasSizeOk };
    });
    if (!env) throw new Error('SDK never booted (window.__arcadeEnv missing)');
    result.frames = env.frames; result.fps = Math.round(env.fps); result.drew = !!env.drew;
    if (!env.canvas || !env.canvasSizeOk) errors.push('canvas missing or too small');
    await page.screenshot({ path: path.join(SHOTS, `${String(g.rank).padStart(2, '0')}-${g.id}-start.png`) });
    await page.waitForFunction(id => {
      try {
        const d = JSON.parse(localStorage.getItem('fable-arcade.progress.v1') || '{}');
        return !!(d.games && d.games[id] && d.games[id].completed);
      } catch (e) { return false; }
    }, g.id, { timeout: 105000, polling: 500 });
    result.completed = true;
    await page.screenshot({ path: path.join(SHOTS, `${String(g.rank).padStart(2, '0')}-${g.id}-end.png`) });
    if (g.id === 'the-seed') {
      assert.match(await page.locator('#status').textContent(), /^Game cleared\./);
    }
    const state = await page.evaluate(id => {
      const d = JSON.parse(localStorage.getItem('fable-arcade.progress.v1'));
      return d.games[id];
    }, g.id);
    result.state = { plays: state.plays, best: state.best, stars: state.stars, checkpoints: (state.checkpoints || []).length };
    const final = await page.evaluate(() => {
      const e = window.__game;
      return { frames: e.frame, fps: Math.round(e.fps),
        hiddenPartsPresent: e.recipe.nodes.filter(n => n.visible === false && n.geometry).every(n => e.scene.parts.some(p => p.name === n.id)) };
    });
    result.frames = final.frames; result.fps = final.fps;
    if (!final.hiddenPartsPresent) errors.push('an authored hidden part is absent from the renderer');
  } catch (e) {
    errors.push('bot: ' + String(e.message || e).split('\n')[0].slice(0, 240));
  }
  if (errors.length) {
    try { await page.screenshot({ path: path.join(SHOTS, `${String(g.rank).padStart(2, '0')}-${g.id}-error.png`) }); } catch (e) { /* ignore */ }
  }
  await ctx.close();

  // B. A separate page proves the game reacts to real first-second input.
  // (Input in the bot page would disable some games' attract mode.)
  const viewport = { width: 1280, height: 800 };
  const seed = g.id === 'the-seed';
  const crystal = g.id === 'crystal-tumbler';
  const pinball = g.id === 'under-the-glass';
  const comb = g.id === 'comb';
  const ctx2 = await browser.newContext({
    viewport, recordVideo: (seed && RECORD_SEED) || (crystal && RECORD_CRYSTAL) || (comb && RECORD_COMB) || (pinball && RECORD_PINBALL) ? { dir: SHOTS, size: viewport } : undefined,
  });
  const p2 = await ctx2.newPage();
  const inputErrors = [];
  p2.on('pageerror', e => inputErrors.push('pageerror: ' + e.message));
  p2.on('console', m => { if (m.type() === 'error' && inputErrors.length < 20) inputErrors.push('console: ' + m.text().slice(0, 200)); });
  try {
    await p2.goto(`${BASE}/games/${g.id}/index.html?seed=7`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await p2.waitForFunction(() => window.__arcadeEnv?.frame > 0);
    if (crystal) {
      await p2.screenshot({ path: path.join(SHOTS, 'crystal-desktop-start.png') });
      for (const [key, name] of [['2', 'Above'], ['3', 'Rim'], ['4', 'Detail'], ['1', 'Table']]) {
        await useCrystalCameraShortcut(p2, key, name);
      }
    }
    const firstButton = () => p2.locator('#controls button').first().click();
    if (g.id === 'delphi') {
      const p = await p2.evaluate(() => window.__game.project(window.__game.point('mark-0')));
      await p2.mouse.click(p.x, p.y);
    } else if (g.id === 'tile-river') {
      await p2.getByRole('button', { name: 'Hint', exact: true }).click();
      await p2.getByRole('button', { name: 'Apply hint', exact: true }).click();
    }
    else if (['tarn', 'fast-lens', 'crystal-tumbler'].includes(g.id)) {
      if (g.id === 'tarn') await p2.locator('#start').click();
      await p2.locator('#controls input').first().fill('0.8');
    } else if (g.id === 'comb') {
      await playComb(p2, false, SHOTS);
    } else if (['many-hands', 'the-seed'].includes(g.id)) await firstButton();
    else if (g.id === 'cork-gallery') {
      await verifyConcurrentRecords(p2);
      await verifyProfileRecords(p2);
      await verifyStreak(p2);
      await p2.reload();
      await p2.waitForFunction(() => window.__game?.frame > 2);
      await playCorkGallery(p2, false);
    } else if (g.id === 'shareware-1996') {
      await firstButton(); await p2.locator('[data-pixel="68"]').click();
    } else if (pinball) {
      await playPinball(p2, { capture: pinballCapture(p2, 'desktop') });
    } else if (WORLD_GAMES.includes(g.id)) await playWorldInput(p2, g.id);
    if (!WORLD_GAMES.includes(g.id)) await p2.waitForFunction(id => {
      const e = window.__game, s = e.state;
      return id === 'delphi' ? s.scanned.length > 0
        : id === 'tile-river' ? s.moves > 0
        : id === 'tarn' ? s.strength === 0.8
        : id === 'comb' ? s.fill > 0
        : id === 'many-hands' ? !!s.jobs[0]
        : id === 'the-seed' ? s.bookmark.choice !== null
        : id === 'fast-lens' ? s.aperture === 0.8
        : id === 'crystal-tumbler' ? Math.abs(s.angle - 0.8) < 0.01
        : id === 'cork-gallery' ? e.done
        : id === 'shareware-1996' && s.drawn;
    }, g.id, { timeout: 10000 });
    if (crystal) {
      const light = p2.getByRole('slider', { name: 'Light angle' });
      const readAngle = () => light.evaluate(input => ({
        model: window.__game.state.angle, slider: input.valueAsNumber,
        min: Number(input.min), max: Number(input.max),
      }));
      await light.press('Home');
      const fromHome = await readAngle();
      assert.ok(Math.abs(fromHome.model - fromHome.min) < 0.011, 'Home takes the model to the lower end');
      await light.blur();
      await p2.keyboard.down('ArrowLeft');
      await p2.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await p2.keyboard.up('ArrowLeft');
      await p2.screenshot({ path: path.join(SHOTS, 'crystal-angle-cap.png') });
      const atMin = await readAngle();
      assert.equal(atMin.model, atMin.slider, `ArrowLeft at the limit: model ${atMin.model} must match the thumb ${atMin.slider}`);
      assert.equal(atMin.slider, atMin.min);
      await light.fill('0.8');
      await p2.mouse.move(400, 200);
      await p2.mouse.down({ button: 'right' });
      await p2.mouse.move(750, 200, { steps: 4 });
      await p2.mouse.up({ button: 'right' });
      const atMax = await readAngle();
      assert.equal(atMax.model, atMax.slider, 'right-drag at the limit: model must match the thumb');
      assert.equal(atMax.slider, atMax.max);
    }
    await p2.screenshot({ path: path.join(SHOTS, `${String(g.rank).padStart(2, '0')}-${g.id}-input.png`) });
    const after = await p2.evaluate(() => ({ frame: window.__arcadeEnv ? window.__arcadeEnv.frame : 0, started: window.__arcadeEnv ? window.__arcadeEnv.started : false }));
    result.inputOk = after.frame > 0 && after.started;
    if (!result.inputOk) errors.push('input page did not start or draw');
    if (crystal) await finishCrystalStudy(p2, false);
    if (comb) await checkCombRecords(p2, false);
    if (seed) {
      await p2.locator('#restart').click();
      await p2.locator('#loading').waitFor({ state: 'hidden' });
      await finishSeedStory(p2, false);
    }
  } catch (e) { errors.push('input: ' + String(e.message || e).split('\n')[0].slice(0, 200)); }
  errors.push(...inputErrors);
  await ctx2.close();
  if (pinball && RECORD_PINBALL) {
    await p2.video().saveAs(path.join(SHOTS, 'pinball-desktop.webm'));
    await p2.video().delete();
  }
  if (pinball && result.inputOk) {
    const variants = await browser.newPage();
    try {
      await checkPinballVariants(variants, `${BASE}/games/${g.id}/index.html`);
    } catch (e) {
      errors.push('pinball variants: ' + String(e.message || e).split('\n')[0]);
    } finally {
      await variants.close();
    }
  }
  if (seed && RECORD_SEED) {
    await p2.video().saveAs(path.join(SHOTS, 'seed-desktop.webm'));
    await p2.video().delete();
  }
  if (crystal && RECORD_CRYSTAL) {
    await p2.video().saveAs(path.join(SHOTS, 'crystal-desktop.webm'));
    await p2.video().delete();
  }
  if (comb && RECORD_COMB) {
    await p2.video().saveAs(path.join(SHOTS, 'comb-desktop.webm'));
    await p2.video().delete();
  }
  result.ms = Date.now() - t0;
  return result;
}
async function frozenFrameTest(browser, g) {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 600 } });
  const page = await ctx.newPage();
  let ok = true;
  try {
    await page.goto(`${BASE}/games/${g.id}/index.html?t=4.2&seed=3`, { waitUntil: 'load', timeout: 20000 });
    await page.waitForFunction(() => window.__game?.frame > 2);
    if (g.id === 'tarn') await page.evaluate(() => window.__game.assetsReady);
    const screenshot = g.id === 'under-the-glass'
      ? () => page.evaluate(() => new Promise(resolve => {
        const { renderer, canvas } = window.__game;
        const render = renderer.render;
        renderer.render = function (...args) {
          renderer.render = render;
          render.apply(this, args);
          resolve(canvas.toDataURL());
        };
      }))
      : () => page.locator('#stage').screenshot();
    const a = await screenshot();
    await page.waitForTimeout(500);
    const b = await screenshot();
    ok = typeof a === 'string' ? a.length > 100 && a === b : Buffer.compare(a, b) === 0;
  } catch (e) { ok = false; }
  await ctx.close();
  return { id: g.id, frozen: ok };
}

async function checkWorldTouchLook(page, touch, id, errors) {
  if (id === 'box-fort') await page.getByRole('button', { name: 'Start patrol', exact: true }).tap();
  const state = () => page.evaluate(() => {
    const { camera, state: { fired, charge = 0 } } = window.__game;
    return { aim: camera.target.map((v, i) => v - camera.eye[i]), fired, charge };
  });
  const waitFrames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const dispatch = (type, touchPoints) => touch.send('Input.dispatchTouchEvent', { type, touchPoints });
  const before = await state();
  await dispatch('touchStart', [{ x: 150, y: 240 }]);
  await dispatch('touchMove', [{ x: 210, y: 195 }]);
  await waitFrames();
  await dispatch('touchEnd', []);
  await waitFrames();
  const aimed = await state();
  if (aimed.aim[0] <= before.aim[0] + 0.1 || aimed.aim[1] <= before.aim[1] + 0.1) {
    errors.push('canvas drag did not turn and tilt the camera');
  }
  if (aimed.fired !== before.fired || aimed.charge !== 0) errors.push('canvas drag fired or charged a shot');

  const fire = page.getByRole('button', { name: id === 'box-fort' ? 'Fire rubber band' : 'Fire', exact: true });
  const box = await fire.boundingBox();
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(center.x, center.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(center.x - box.width, center.y - box.height);
  await waitFrames();
  const held = await state();
  await page.mouse.up({ button: 'right' });
  await waitFrames();
  const afterRightDrag = await state();
  if (held.charge !== 0 || afterRightDrag.fired !== aimed.fired) errors.push('mouse right-drag from Fire charged or fired a shot');

  await page.waitForFunction(() => window.__game.state.cooldown === 0);
  await fire.tap();
  await waitFrames();
  const fired = await state();
  if (fired.fired !== afterRightDrag.fired + 1) errors.push('Fire did not shoot exactly once');
  if (fired.aim.some((v, i) => Math.abs(v - afterRightDrag.aim[i]) > 1e-9)) errors.push('Fire moved camera aim');
}

async function fastLensPlaythroughTest(browser) {
  const errors = [];
  for (const touch of [false, true]) {
    const mode = touch ? 'touch' : 'desktop';
    const viewport = touch ? { width: 390, height: 844 } : { width: 1280, height: 800 };
    const ctx = await browser.newContext({
      viewport,
      isMobile: touch, hasTouch: touch, reducedMotion: touch ? 'reduce' : 'no-preference',
      recordVideo: process.env.E2E_LENS_RECORD === '1' ? { dir: SHOTS, size: viewport } : undefined,
    });
    const page = await ctx.newPage();
    page.on('pageerror', error => errors.push(mode + ': ' + error.message));
    const shot = name => page.screenshot({ path: path.join(SHOTS, 'fast-lens-' + mode + '-' + name + '.png') });
    try {
      await page.goto(BASE + '/games/fast-lens/index.html');
      await page.waitForFunction(() => window.__game?.frame > 1);
      await shot('bench');
      const button = name => page.getByRole('button', { name, exact: true });
      const use = async name => {
        if (touch) await button(name).tap(); else await button(name).press('Space');
      };
      const iris = page.getByRole('slider', { name: 'Iris closure', exact: true });
      const focus = page.getByRole('slider', { name: 'Focus position', exact: true });
      const checkFocus = async control => assert(await control.evaluate(el => document.activeElement === el));
      await checkFocus(iris);
      if (!touch) {
        for (const heading of await page.locator('.exhibit summary').all()) {
          await heading.press('Space');
          assert(await heading.evaluate(el => el.parentElement.open), 'Space must open the exhibit');
          await heading.press('Space');
          assert.equal(await heading.evaluate(el => el.parentElement.open), false, 'Space must close the exhibit');
        }
      }
      await use('Show section');
      const readCamera = () => window.__game.camera.eye.join(',');
      await page.waitForFunction(() => window.__game.camera.target[1] === 1.55);
      const sectionCamera = await page.evaluate(readCamera);
      await use('Sensor');
      await page.waitForFunction(() => window.__game.camera.target[0] === 1.1);
      assert.notEqual(await page.evaluate(readCamera), sectionCamera);
      assert.equal(await button('Close section').getAttribute('aria-pressed'), 'true', 'Sensor must move the camera without closing the section');
      assert.equal(await button('Sensor').getAttribute('aria-pressed'), 'true');
      await shot('section-preset');
      await use('Side');
      await use('Enable sound');
      assert.equal(await button('Mute sound').getAttribute('aria-pressed'), 'true');
      async function tune(slider, value) {
        if (touch) {
          await slider.scrollIntoViewIfNeeded();
          const { x, y, width, height } = await slider.boundingBox();
          await page.touchscreen.tap(x + 8 + (width - 16) * value / 100, y + height / 2);
          const actual = Math.round(Number(await slider.inputValue()) * 100);
          assert(Math.abs(actual - value) <= 2, 'touch slider did not reach its mark: ' + actual);
        } else {
          await slider.press('Home');
          for (let i = 0; i < Math.floor(value / 10); i++) await slider.press('PageUp');
          for (let i = 0; i < value % 10; i++) await slider.press('ArrowRight');
          assert.equal(Number(await slider.inputValue()), value / 100);
        }
      }
      assert(await button('Capture specimen').isDisabled());
      await tune(iris, 67); await tune(focus, 55);
      await button('Capture specimen').scrollIntoViewIfNeeded();
      await page.waitForFunction(() => !document.querySelector('#actions button').disabled);
      await shot('far-ready');
      await use('Capture specimen');
      assert.match(await page.locator('#status').textContent(), /Gold exposure captured/);
      await checkFocus(button('Next specimen'));
      await shot('far-captured');
      await use('Next specimen');
      await checkFocus(iris);
      assert.match(await page.locator('#specimen').textContent(), /Near/);
      assert(await button('Capture specimen').isDisabled(), 'far settings must not capture the near plate');
      if (!touch) {
        await focus.press('ArrowRight');
        await focus.press('ArrowRight');
        await page.waitForFunction(() => window.__game.state.optics.offset > 35 &&
          Number(document.querySelector('#focus-help-value').textContent) === 57);
        assert.equal(await page.locator('#offset').textContent(), '+35.3 / ±35 · Adjust');
        await iris.fill('0.46');
        await focus.fill('0.35');
        await page.waitForFunction(() => Number(document.querySelector('#focus-help-value').textContent) === 35);
        assert.equal(await page.locator('#depth').textContent(), '6.01 / ≤ 6 · Adjust');
      }
      await tune(iris, touch ? 88 : 80); await tune(focus, 89);
      await button('Capture specimen').scrollIntoViewIfNeeded();
      await page.waitForFunction(() => !document.querySelector('#actions button').disabled);
      await shot('near-ready');
      await use('Capture specimen');
      await checkFocus(button('Issue certificate'));
      await shot('near-captured');
      if (touch) {
        await page.evaluate(() => {
          // Model a restored record that kept its Gold stars but lost the Gold checkpoint.
          Arcade.complete('fast-lens', { score: 500, stars: 3 });
        });
      }
      await page.evaluate(() => Arcade.onProgress((_, event) => {
        if (event.event === 'complete') window.lastLensAward = event.payload.stars;
      }));
      await use('Issue certificate');
      const medal = touch ? 'Silver' : 'Gold';
      assert.match(await page.locator('#end-score').textContent(), new RegExp(medal + ' certificate'));
      await checkFocus(button('Play again'));
      assert.equal(await page.getByRole('dialog', { name: 'Bench certificate' }).isVisible(), true);
      assert.equal(await page.locator('#exposures li').count(), 2);
      assert.equal(await page.evaluate(() => window.lastLensAward), touch ? 2 : 3);
      assert.equal(await page.evaluate(() => window.Arcade.state('fast-lens').stars), 3);
      assert.equal(await page.locator('#best-certificate').textContent(), 'Best saved award: Gold');
      await shot('certificate');
      await use('Play again');
      await page.waitForFunction(() => window.__game?.frame > 1);
      await checkFocus(iris);
      assert(await button('Capture specimen').isDisabled());
      assert.equal(await button('Mute sound').getAttribute('aria-pressed'), 'true');
      assert(await page.evaluate(name => window.Arcade.state('fast-lens').checkpoints.includes(name), 'bench-' + medal.toLowerCase()));
      await shot('replay');
    } catch (error) { errors.push(mode + ': ' + error.message); }
    finally {
      const video = page.video();
      await ctx.close();
      if (video) await video.saveAs(path.join(SHOTS, 'fast-lens-' + mode + '.webm'));
    }
  }
  const landscape = await browser.newPage({ viewport: { width: 700, height: 390 }, isMobile: true, hasTouch: true });
  try {
    await landscape.goto(BASE + '/games/fast-lens/index.html');
    await landscape.waitForFunction(() => window.__game?.frame > 1);
    const stage = await landscape.locator('#stage').boundingBox();
    const x = stage.x + stage.width / 2, y = stage.y + 150;
    const cdp = await landscape.context().newCDPSession(landscape);
    const touch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
    await touch('touchStart', [{ x, y }]);
    await touch('touchMove', [{ x, y: y - 60 }]);
    await touch('touchMove', [{ x, y: y - 130 }]);
    await touch('touchEnd', []);
    await landscape.waitForFunction(() => scrollY > 0, null, { timeout: 5000 });
  } catch (error) {
    errors.push('landscape swipe from canvas: ' + error.message);
  } finally {
    await landscape.close();
  }
  return { id: 'fast-lens-playthrough', completed: !errors.length, errors };
}

async function responsiveTest(browser, g) {
  const viewport = { width: 390, height: 844 };
  const seed = g.id === 'the-seed';
  const crystal = g.id === 'crystal-tumbler';
  const pinball = g.id === 'under-the-glass';
  const comb = g.id === 'comb';
  const ctx = await browser.newContext({
    viewport, deviceScaleFactor: 2, hasTouch: true, isMobile: true,
    reducedMotion: crystal ? 'reduce' : undefined,
    recordVideo: (seed && RECORD_SEED) || (crystal && RECORD_CRYSTAL) || (comb && RECORD_COMB) || (pinball && RECORD_PINBALL) ? { dir: SHOTS, size: viewport } : undefined,
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  let dims = null;
  try {
    await page.goto(`${BASE}/games/${g.id}/index.html?seed=1`, { waitUntil: 'load', timeout: 20000 });
    await page.waitForFunction(() => window.__game?.frame > 2);
    dims = await page.evaluate(() => { const e = window.__arcadeEnv; return e ? { w: e.w, h: e.h, frames: e.frame } : null; });
    if (!dims || dims.w > 400 || dims.frames < 3) errors.push('did not draw at 390px');
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) errors.push('mobile page overflows horizontally');
    if (g.id === 'comb') await playComb(page, true, SHOTS);
    if (g.id === 'tile-river') {
      for (const i of [0, 4, 20, 24]) {
        const tile = page.locator(`[data-tile="${i}"]`);
        const box = await tile.boundingBox();
        assert(box.width >= 44 && box.height >= 44, 'the touch target must be at least 44px');
        assert(box.x >= 0 && box.x + box.width <= dims.w && box.y >= 0 && box.y + box.height <= dims.h,
          'the corner tile must fit in the touch viewport');
        await tile.tap();
      }
      await page.waitForFunction(() => window.__game.state.moves === 4);
    }
    if (WORLD_GAMES.includes(g.id)) {
      const button = page.getByRole('button', { name: 'Move forward', exact: true });
      const box = await button.boundingBox();
      const session = await ctx.newCDPSession(page);
      try {
        await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
        try {
          await page.waitForFunction(() => window.__game.state.player[2] < 2.8, null, { timeout: 10000 });
        } finally {
          await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        }
        if (!pinball) await checkWorldTouchLook(page, session, g.id, errors);
      } finally {
        await session.detach();
      }
    }
    await page.screenshot({ path: path.join(SHOTS, `${g.id}-mobile.png`) });
    if (crystal) await finishCrystalStudy(page, true);
    if (g.id === 'cork-gallery') await playCorkGallery(page, true);
    if (pinball) await playPinball(page, { touch: true, capture: pinballCapture(page, 'touch') });
    if (comb) await checkCombRecords(page, true);
    if (seed) {
      await finishSeedStory(page, true);
      await checkShortSeedViewport(page);
    }
  } catch (e) { errors.push(String(e.message)); }
  await ctx.close();
  if (pinball && RECORD_PINBALL) {
    await page.video().saveAs(path.join(SHOTS, 'pinball-touch.webm'));
    await page.video().delete();
  }
  if (seed && RECORD_SEED) {
    await page.video().saveAs(path.join(SHOTS, 'seed-touch.webm'));
    await page.video().delete();
  }
  if (crystal && RECORD_CRYSTAL) {
    await page.video().saveAs(path.join(SHOTS, 'crystal-touch.webm'));
    await page.video().delete();
  }
  if (comb && RECORD_COMB) {
    await page.video().saveAs(path.join(SHOTS, 'comb-touch.webm'));
    await page.video().delete();
  }
  return { id: g.id, errors };
}

async function riverPlaythrough(browser, touch) {
  const name = touch ? 'touch' : 'desktop';
  const ctx = await browser.newContext({
    viewport: touch ? { width: 390, height: 844 } : { width: 1280, height: 800 },
    hasTouch: touch, isMobile: touch,
  });
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const state = () => page.evaluate(() => {
    const { board, level, moves, hints, undo, sailed } = window.__game.state;
    return { board, level, moves, hints, undo: undo.length, sailed };
  });
  const button = label => page.getByRole('button', { name: label, exact: true });
  const press = target => touch ? target.tap() : target.click();
  const tile = i => page.locator(`[data-tile="${i}"]`);
  const shot = async namePart => {
    if (!process.env.E2E_RIVER_PLAYTHROUGH_SHOTS) return;
    await page.screenshot({ path: path.join(SHOTS, `river-${name}-${namePart}.png`), fullPage: true });
  };
  let mode = 'turn';
  async function setMode(next) {
    if (next === mode) return;
    await press(button(next === 'turn' ? (mode === 'swap' ? 'Swap tiles' : 'Flip faces')
      : next === 'swap' ? 'Swap tiles' : 'Flip faces'));
    mode = next;
  }
  try {
    await page.goto(BASE + '/games/tile-river/index.html?seed=7');
    await page.waitForFunction(() => window.__game?.frame > 1);
    await shot('00-start');
    if (!touch) {
      const start = await state();
      await tile(10).focus();
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.evaluate(() => document.activeElement.dataset.tile), '11');
      await page.keyboard.press('Space');
      assert.equal((await state()).moves, start.moves + 1);
      await press(button('Reset wall'));
      assert.deepEqual((await state()).board, start.board);
      await setMode('swap');
      const bend = start.board.tiles.findIndex(t => t.type === 'bend');
      await press(tile(10));
      assert.equal((await state()).undo, 0, 'selecting a swap must not add undo');
      await press(tile(bend));
      const swapped = await state();
      await press(button('Hint'));
      await press(button('Hint'));
      assert.deepEqual(await state(), { ...swapped, hints: 1 }, 'nudge must not turn, swap, or add undo');
      await shot('01-swap-hint');
      await press(button('Apply hint'));
      const applied = await state();
      assert.equal(applied.board.tiles[10].type, 'straight');
      assert.equal(applied.moves, swapped.moves + 1);
      await press(button('Undo'));
      assert.deepEqual((await state()).board, swapped.board);
      await press(button('Reset wall')); mode = 'turn';
    }
    for (const [level, wall] of WALLS.entries()) {
      assert.equal(await page.locator('#wall-title').textContent(), wall.name);
      for (let n = 0; n < 120; n++) {
        const move = suggest(level, (await state()).board);
        if (!move) break;
        if (move.kind === 'tide') await press(button('Raise tide'));
        else {
          await setMode(move.kind);
          await press(tile(move.index));
          if (move.kind === 'swap') await press(tile(move.other));
        }
        if (touch && level === 0 && n === 0) {
          const edited = await state();
          await page.reload();
          await page.waitForFunction(() => window.__game?.frame > 1);
          assert.deepEqual(await state(), { ...edited, undo: 0 }, 'resume the edited board');
        }
      }
      await press(button('Sail boat'));
      const next = button(level === WALLS.length - 1 ? 'See results' : 'Next wall');
      await next.waitFor({ state: 'visible' });
      if (touch && level === 2) {
        const cleared = await state();
        await page.reload();
        await next.waitFor({ state: 'visible' });
        assert.deepEqual(await state(), { ...cleared, undo: 0 }, 'resume a cleared wall before advancing');
      }
      await shot(`${level + 2}-wall-${level + 1}`);
      await press(next); mode = 'turn';
    }
    await page.getByRole('dialog', { name: 'The boat reached the sea' }).waitFor({ state: 'visible' });
    const record = await page.evaluate(() => window.Arcade.state('tile-river'));
    assert.equal(record.completed, true);
    assert.deepEqual(record.checkpoints, WALLS.map((_, i) => 'wall-' + i));
    assert.equal(record.best, 3000);
    assert.equal(errors.length, 0, errors.join('\n'));
    if (touch) assert.match(await page.locator('#recap').textContent(), /No-hint challenge complete/);
    await shot('08-clear');
    console.log(`Tile River real-input playthrough (${name}): 6 walls cleared, 6 checkpoints saved`);
  } finally { await ctx.close(); }
}

async function checkShortSeedViewport(page) {
  const playAgain = page.getByRole('button', { name: 'Start a new story' });
  await page.setViewportSize({ width: 390, height: 600 });
  assert((await playAgain.boundingBox()).y < 600, 'the ending controls should fit at 390 by 600');
  await page.setViewportSize({ width: 390, height: 340 });
  await page.evaluate(() => { document.body.scrollTop = 0; window.scrollTo(0, 0); });
  const bounds = () => playAgain.boundingBox();
  const box = await bounds();
  assert(box.y + box.height > 340, 'the short-viewport fixture needs to scroll');
  const session = await page.context().newCDPSession(page);
  try {
    const touch = (type, y) => session.send('Input.dispatchTouchEvent', {
      type, touchPoints: y === undefined ? [] : [{ x: 195, y }],
    });
    await touch('touchStart', 190);
    for (let y = 170; y >= 30; y -= 20) await touch('touchMove', y);
    await touch('touchEnd');
    await page.waitForFunction(() => document.querySelector('#again').getBoundingClientRect().bottom <= innerHeight,
      null, { timeout: 3000 }).catch(() => assert.fail('swiping over the illustration did not bring the ending controls into view'));
  } finally {
    await session.detach();
  }
  if (RECORD_SEED) await page.screenshot({ path: path.join(SHOTS, 'seed-touch-short-scrolled.png'), scale: 'css' });
  await playAgain.tap();
  await page.waitForFunction(() => document.querySelector('#chapter').textContent === 'One small seed');
}

async function keyboardFocusTest(browser) {
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
  try {
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    const tabPastCatalog = async () => {
      await page.locator('.play-btn').last().focus();
      await page.keyboard.press('Tab');
      return page.evaluate(() => document.getElementById('drawer').contains(document.activeElement));
    };
    if (await tabPastCatalog()) errors.push('Tab focused the initially closed progress drawer');

    const progress = page.locator('#progressBtn');
    await progress.focus();
    await page.keyboard.press('Space');
    if (!await page.locator('#closeDrawer:focus').count()) errors.push('opening Progress did not focus Close progress');
    await page.keyboard.press('Tab');
    if (!await page.locator('#copyCode:focus').count()) errors.push('Tab could not reach Copy in the open progress drawer');
    await page.keyboard.press('Escape');
    if (!await page.locator('#progressBtn:focus').count()) errors.push('closing Progress did not restore focus to its opener');
    if (await tabPastCatalog()) errors.push('Tab focused the progress drawer after it closed');

    await page.locator('[data-play="crystal-tumbler"]').click();
    const cabinet = page.frameLocator('#gameFrame');
    const body = cabinet.locator('body');
    await page.waitForFunction(() => document.getElementById('gameFrame').contentWindow.__game?.frame > 0, null, { timeout: 45000 });
    const iceAngle = () => body.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve(window.__game.state.ice))));
    const initialAngle = await iceAngle();
    await cabinet.getByRole('button', { name: 'Restart', exact: true }).focus();
    await page.keyboard.press('Tab');
    if (!await cabinet.locator('#sound:focus').count()) errors.push('Tab did not focus the cabinet sound button');
    await page.keyboard.press('Space');
    if (!await cabinet.getByRole('button', { name: 'Mute sound', exact: true }).count()) errors.push('Space did not activate the focused cabinet button');
    const focusedAngle = await iceAngle();
    if (focusedAngle !== initialAngle) errors.push('Space on a focused cabinet button also triggered the gameplay shortcut');

    await cabinet.locator('#sound').blur();
    await page.keyboard.press('Space');
    if (await iceAngle() <= focusedAngle) errors.push('Space outside a cabinet button did not trigger the gameplay shortcut');
  } catch (e) { errors.push(String(e.message || e).split('\n')[0]); }
  await page.close();
  return { id: 'keyboard-focus', errors, completed: !errors.length };
}

async function hostAndApiTest(browser) {
  const out = { cards: 0, iframeGame: false, hostCleared: false, sync: false, restore: false, api: false, errors: [] };
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('pageerror', e => out.errors.push('host: ' + e.message));
  try {
    await page.goto(BASE + '/', { waitUntil: 'load' });
    await page.waitForTimeout(800);
    out.cards = await page.locator('.card').count();
    if (out.cards !== 13) out.errors.push('host does not show 13 cabinet cards');
    await page.locator('#search').fill('pinball');
    await page.waitForTimeout(100);
    out.searchWorks = (await page.locator('.card').count()) >= 1;
    await page.locator('#search').fill('');
    // Load a game with its ?auto=1 bot inside the host iframe: this exercises
    // SDK postMessage -> host render -> debounced PUT -> server.
    await page.evaluate(() => {
      const v = document.getElementById('gameview');
      v.hidden = false;
      document.body.classList.add('playing');
      document.getElementById('gameFrame').src = 'games/delphi/index.html?auto=1&seed=11';
    });
    await page.waitForTimeout(900);
    out.iframeGame = await page.frameLocator('#gameFrame').locator('#stage').count() > 0;
    await page.waitForFunction(() => {
      const n = document.getElementById('clearCount');
      return n && parseInt(n.textContent, 10) >= 1;
    }, null, { timeout: 90000, polling: 500 });
    out.hostCleared = true;
    const playerId = await page.evaluate(() => JSON.parse(localStorage.getItem('fable-arcade.progress.v1')).playerId);
    for (let i = 0; i < 60; i++) {
      const probe = await fetch(`${BASE}/api/progress/${playerId}`, { cache: 'no-store' });
      const pd = await probe.json();
      if (pd.doc && pd.doc.games && pd.doc.games.delphi && pd.doc.games.delphi.completed) break;
      await new Promise(r => setTimeout(r, 250));
    }
    const apiRes = await fetch(`${BASE}/api/progress/${playerId}`);
    const apiDoc = await apiRes.json();
    out.api = apiRes.ok && !!(apiDoc.doc && apiDoc.doc.games.delphi && apiDoc.doc.games.delphi.completed);
    await page.waitForFunction(() => document.getElementById('syncText').textContent === 'Synced', null, { timeout: 15000 }).catch(() => {});
    out.sync = (await page.locator('#syncText').textContent()) === 'Synced';
    out.playerId = playerId;
    const stats = await (await fetch(BASE + '/api/stats')).json();
    out.stats = { players: stats.players, completions: stats.completions };
    const board = await (await fetch(BASE + '/api/leaderboard')).json();
    out.leaderboard = board.rows.length;
    const groupedCode = await page.locator('#syncCode').textContent();
    await page.close();
    // Fresh devices: type both grouped formats and the compact code.
    const restoreInputs = [
      ['compact', playerId],
      ['drawer-grouped', groupedCode],
      ['lowercase hyphen-grouped', groupedCode.toLowerCase().replaceAll(' ', '-')]
    ];
    for (const [format, code] of restoreInputs) {
      const ctx2 = await browser.newContext({ viewport: { width: 1200, height: 800 } });
      try {
        const p2 = await ctx2.newPage();
        await p2.goto(BASE + '/', { waitUntil: 'load' });
        await p2.locator('#progressBtn').click();
        const input = p2.locator('#restoreInput');
        await input.pressSequentially(code);
        const typedLength = (await input.inputValue()).length;
        assert.equal(typedLength, code.length, `${format} restore input truncated from ${code.length} to ${typedLength} characters`);
        await p2.locator('#restoreBtn').click();
        await p2.locator('#restoreBtn').click();
        await p2.waitForFunction(() => parseInt(document.getElementById('clearCount').textContent, 10) >= 1, null, { timeout: 15000 });
      } finally {
        await ctx2.close();
      }
    }
    out.restore = true;
  } catch (e) { out.errors.push('integration: ' + String(e.message || e).split('\n')[0]); }
  await ctx.close().catch(() => {});
  return out;
}

let browser;
try {
  await waitForHealth();
  browser = await chromium.launch({ headless: true, args: [
    '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding', '--disable-features=CalculateNativeWinOcclusion'
  ] });
  console.log('THE THIRTEEN — browser suite\nserver up at ' + BASE + '\n');
  const batchSize = 1;
  for (let i = 0; !mobileOnly && i < SELECTED.length; i += batchSize) {
    const batch = SELECTED.slice(i, i + batchSize);
    const rs = await Promise.all(batch.map(g => playGame(browser, g)));
    for (const r of rs) {
      results.push(r);
      console.log(`${String(r.rank).padStart(2, '0')} ${r.id.padEnd(18)} ${r.completed ? 'CLEARED' : 'FAILED  '} ` +
        `${(r.ms / 1000).toFixed(1).padStart(5)}s  frames ${String(r.frames).padStart(3)}  fps ${String(r.fps).padStart(3)}  ` +
        `errors ${r.errors.length}  ${r.state ? `score ${r.state.best} stars ${r.state.stars} marks ${r.state.checkpoints}` : ''}`);
      if (r.errors.length) console.log('   ' + r.errors.slice(0, 4).join('\n   '));
    }
  }
  const frozen = [];
  if (!mobileOnly) {
    for (const g of SELECTED) frozen.push(await frozenFrameTest(browser, g));
    console.log('\nFrozen-frame ?t= checks: ' + frozen.map(f => `${f.id}:${f.frozen ? 'exact' : 'moving'}`).join('  '));
  }
  const mobile = [];
  for (const g of SELECTED) mobile.push(await responsiveTest(browser, g));
  console.log('390px checks: ' + mobile.map(m => `${m.id}:${m.errors.length ? 'FAIL' : 'ok'}`).join('  '));
  for (const m of mobile) if (m.errors.length) console.log('   ' + m.id + ': ' + m.errors.join('; '));
  if (SELECTED.some(g => g.id === 'tarn')) {
    const tarn = [];
    if (!mobileOnly) tarn.push(await tarnPlaythrough(browser, BASE, SHOTS, false));
    tarn.push(await tarnPlaythrough(browser, BASE, SHOTS, true));
    if (!mobileOnly) tarn.push(await tarnFallback(BASE));
    results.push(...tarn);
    for (const run of tarn) console.log(run.id + ': ' + (run.completed ? 'PASS' : 'FAIL: ' + run.errors.join('; ')));
  }
  if (!mobileOnly && SELECTED.some(g => g.id === 'box-fort')) await playBoxFort(browser, BASE, SHOTS);
  if (!mobileOnly && SELECTED.some(game => game.id === 'breakwater')) {
    const run = await playBreakwater(browser, BASE, SHOTS, process.env.E2E_BREAKWATER_RECORD === '1');
    console.log('Breakwater operation (desktop + 390px): ' + (run.completed ? 'PASS' : run.errors.join('\n')));
    results.push(run);
  }
  if (SELECTED.some(g => g.id === 'fast-lens')) {
    const lens = await fastLensPlaythroughTest(browser);
    console.log('Fast Lens section presets and keyboard/touch playthroughs: ' + (lens.completed ? 'PASS' : lens.errors.join('; ')));
    results.push(lens);
  }
  if (SELECTED.some(g => g.id === 'tile-river')) {
    if (!mobileOnly) await riverPlaythrough(browser, false);
    await riverPlaythrough(browser, true);
  }
  if (!ids && !mobileOnly) {
    const keyboard = await keyboardFocusTest(browser);
    console.log('\nKeyboard focus: ' + (keyboard.completed ? 'PASS' : '\n- ' + keyboard.errors.join('\n- ')));
    results.push(keyboard);
    const host = await hostAndApiTest(browser);
    console.log('\nHost + sync: ' + JSON.stringify(host, null, 2));
    if (host.errors.length) { console.log('Host problems:\n- ' + host.errors.join('\n- ')); }
    results.push({ id: 'host+api', errors: host.errors, completed: host.hostCleared && host.api && host.restore && host.cards === 13 });
  }
  const failed = results.filter(r => !r.completed || r.errors.length);
  fs.writeFileSync(path.join(SHOTS, 'report.json'), JSON.stringify({ results, frozen, mobile }, null, 2));
  if (results.length) console.log(`\n${results.length - failed.length}/${results.length} game and host checks passed.`);
  console.log('Screenshots: ' + SHOTS);
  if (failed.length || frozen.some(f => !f.frozen) || mobile.some(m => m.errors.length)) {
    const failedIds = new Set([...failed.map(f => f.id), ...frozen.filter(f => !f.frozen).map(f => f.id), ...mobile.filter(m => m.errors.length).map(m => m.id)]);
    console.log('Failed: ' + [...failedIds].join(', ')); process.exitCode = 1;
  }
} catch (e) {
  console.error('suite error', e);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}
