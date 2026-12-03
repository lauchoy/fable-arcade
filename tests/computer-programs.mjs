import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const root = path.resolve(import.meta.dirname, '..'), port = 8098;
const url = `http://127.0.0.1:${port}/games/shareware-1996/index.html`;
const evidence = process.env.SHAREWARE_EVIDENCE_DIR;
const reedBay = ['right', 'right', 'up', ...Array(5).fill('right'), 'down', 'down'];
const northPier = [...Array(4).fill('up'), ...Array(4).fill('down'), ...Array(4).fill('right'), ...Array(4).fill('up'), 'right', 'right'];
const server = spawn(process.execPath, ['server/server.mjs'], { cwd: root, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'fable-computer-')) }, stdio: 'pipe' });
let browser;
const errors = [];
const watch = page => {
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', entry => { if (entry.type() === 'error') errors.push(entry.text()); });
};
const app = (page, name) => page.locator('.os nav').getByRole('button', { name, exact: true });
const button = (page, name) => page.locator('.os-content').getByRole('button', { name, exact: true });
const state = (page, name) => page.evaluate(key => window.__game.state[key], name);
const cell = (page, index) => page.locator(`[data-pixel="${index}"]`);
const useComputer = page => page.getByRole('button', { name: 'Use computer', exact: true }).click();

async function playthrough(browser, touch) {
  const target = touch ? 'touch' : 'desktop';
  const viewport = touch ? { width: 390, height: 844 } : { width: 1280, height: 800 };
  const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch,
    ...(evidence ? { recordVideo: { dir: evidence, size: viewport } } : {}) });
  const page = await context.newPage();
  watch(page);
  const press = locator => touch ? locator.tap() : locator.click();
  const shot = name => evidence ? page.screenshot({ path: path.join(evidence, target + '-' + name + '.png') }) : undefined;
  const run = async moves => {
    for (const move of moves) {
      if (touch) await press(button(page, 'Move ' + move));
      else await page.keyboard.press('Arrow' + move[0].toUpperCase() + move.slice(1));
    }
  };
  try {
    await page.goto(url);
    await page.waitForFunction(() => window.__game?.frame > 0);
    await shot('01-room');
    await press(page.getByRole('button', { name: 'Use computer' }));
    await press(button(page, 'Test this sprite →'));
    assert.match(await page.locator('.message').textContent(), /at least one cell/);
    await press(app(page, 'Print'));
    assert(await button(page, 'Print sprite').isDisabled());
    await press(app(page, 'Sprite'));
    await press(page.getByRole('button', { name: 'Deep Ink', exact: true }));
    if (touch) await press(cell(page, 68));
    else {
      await cell(page, 67).focus();
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Space');
      assert.equal((await state(page, 'pixels'))[68], 1);
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      assert.equal((await state(page, 'pixels'))[84], 1);
      await page.keyboard.press('Control+z');
      assert.equal((await state(page, 'pixels'))[84], 0);
      assert.equal(await page.locator('.pixel-grid [tabindex="0"]').count(), 1);
    }
    for (const i of [69, 70, 71, 72, 73, 74, 75, 84, 91, 100, 107, 116, 123, 132, 139, 148, 155, 164, 171, 180, 181, 182, 183, 184, 185, 186, 187]) {
      await press(cell(page, i));
    }
    await press(page.getByRole('button', { name: 'Coral', exact: true }));
    for (const i of [85, 86, 87, 88, 89, 90, 101, 102, 103, 104, 105, 106, 117, 118, 119, 120, 121, 122]) await press(cell(page, i));
    await press(page.getByRole('button', { name: 'Mint', exact: true }));
    if (touch) {
      for (const i of [149, 150, 151, 152, 153, 154]) await press(cell(page, i));
    } else {
      const start = await cell(page, 149).boundingBox(), end = await cell(page, 154).boundingBox();
      await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
      await page.mouse.down();
      await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2);
      await page.mouse.up();
      assert.deepEqual((await state(page, 'pixels')).slice(149, 155), Array(6).fill(13));
    }
    const art = await state(page, 'pixels');
    await page.waitForFunction(() => window.__game.nodes.get('screen-pixel-149').material === 'postbox-ink-13');
    assert.equal(await page.evaluate(() => window.__game.nodes.get('screen-pixel-68').material), 'postbox-ink-1');
    await shot('02-draw');
    await press(button(page, 'Test this sprite →'));
    await run(reedBay.slice(0, 2));
    assert.match(await page.locator('.run-readout').textContent(), /1 \/ 3 disks.*Path blocked/);
    await shot('03-test');
    await run(reedBay.slice(2));
    assert.equal(await state(page, 'gameWon'), true);
    await page.reload();
    await press(page.getByRole('button', { name: 'Use computer' }));
    assert.deepEqual(await state(page, 'pixels'), art, 'reloading restores the local draft');
    assert.equal(await state(page, 'gameWon'), true, 'the same draft retains its completed test');
    assert(await button(page, 'Print sprite').isEnabled());
    await shot('04-preview');
    if (!touch) {
      await press(button(page, 'Print listing'));
      await page.waitForFunction(() => window.__game.state.printed, null, { timeout: 20000 });
      await press(page.getByRole('button', { name: 'Use computer' }));
    }
    await press(button(page, 'Print sprite'));
    await shot('05-printer');
    await page.waitForFunction(() => window.__game.done, null, { timeout: 20000 });
    assert.deepEqual(await state(page, 'printedPixels'), art);
    assert.equal(await page.evaluate(() => window.__game.nodes.get('pixel-149').material), 'postbox-ink-13');
    assert.equal(await page.evaluate(() => window.__game.nodes.get('pixel-68').material), 'postbox-ink-1');
    const colours = await page.locator('#end .print-paper .project-sprite span').evaluateAll(pixels => pixels.map(pixel => pixel.style.backgroundColor));
    assert.equal(colours.filter(Boolean).length, art.filter(Boolean).length);
    assert.equal(colours[149], 'rgb(109, 158, 130)');
    assert.equal(colours[68], 'rgb(22, 43, 45)');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Sprite shipped');
    await shot('06-shipped');
    if (!touch) {
      const summary = page.locator('#end-score');
      assert.match(await summary.textContent(), /1000 points/);
      const firstRecord = await page.evaluate(() => Arcade.progress().games['shareware-1996']);
      assert(firstRecord);
      const advanceReplay = await page.evaluateHandle(() => {
        const now = performance.now.bind(performance);
        let offset = 0;
        performance.now = () => now() + offset;
        return () => { offset = 61_000; };
      });
      await press(page.getByRole('button', { name: 'Try North Pier' }));
      assert.match(await page.locator('.os-content h2').textContent(), /North Pier/);
      await press(button(page, 'Reed Bay route'));
      assert.match(await page.locator('.run-readout').textContent(), /0 \/ 3 disks/);
      assert(await button(page, 'Go to the print shop →').isDisabled(), 'a replay cannot print before collecting disks on the selected route');
      await press(app(page, 'Print'));
      assert(await button(page, 'Print sprite').isDisabled());
      await press(app(page, 'Game'));
      await press(button(page, 'North Pier route'));
      await run(northPier);
      assert.equal(await state(page, 'gameWon'), true);
      await shot('07-night-route');
      await page.evaluate(advance => advance(), advanceReplay);
      await advanceReplay.dispose();
      await press(button(page, 'Go to the print shop →'));
      await press(button(page, 'Print sprite'));
      await summary.waitFor({ timeout: 20000 });
      const stats = /^(\d)\/3 stars\. (\d+) points\. (\d+) seconds\.$/.exec(await summary.textContent());
      assert(stats);
      const [, stars, points, seconds] = stats.map(Number);
      assert.equal(points, 900, 'the replay must not inherit the first run’s optional listing points');
      assert(seconds >= 61, 'the proof must show the new replay timer');
      assert.equal(stars, seconds <= 120 ? 2 : 1);
      assert.deepEqual(await page.evaluate(() => Arcade.progress().games['shareware-1996']), firstRecord);
      await shot('08-night-proof');
      await page.reload();
      await useComputer(page);
      assert(await button(page, 'Print sprite').isEnabled(), 'a fresh replay must not erase the saved Reed Bay pass for unchanged art');
    }
    assert.deepEqual(errors, []);
  } finally {
    const video = page.video();
    await context.close();
    if (video) {
      await video.saveAs(path.join(evidence, target + '-playthrough.webm'));
      await video.delete();
    }
  }
}

async function webGLFallback() {
  const noGL = await chromium.launch({ args: ['--disable-webgl'] });
  try {
    const page = await noGL.newPage();
    await page.goto(url);
    const error = page.getByRole('region', { name: 'The studio could not open' });
    await error.waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'start-error-title');
    assert(await error.getByRole('button', { name: 'Try again' }).isVisible());
    await error.getByRole('button', { name: 'Back to all games' }).click();
    await page.waitForURL(`http://127.0.0.1:${port}/index.html`);
  } finally { await noGL.close(); }
}

try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) break; } catch {} await new Promise(r => setTimeout(r, 100)); }
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 320, height: 720 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  const page = await context.newPage();
  watch(page);
  await page.goto(url + '?os=1');
  await page.waitForFunction(() => window.__game?.frame > 0);
  const open = name => app(page, name).click();
  const click = name => button(page, name).click();
  await page.locator('.palette button').first().tap();
  await page.locator('[data-pixel="68"]').tap();
  assert.notEqual(await page.evaluate(() => window.__game.state.pixels[68]), 0, 'the first named colour must paint a pristine cell');
  await click('Eraser');
  await cell(page, 68).tap();
  assert.equal(await state(page, 'drawn'), false, 'erasing the last cell must remove the draw milestone from this project');
  await open('Print');
  assert(await button(page, 'Print sprite').isDisabled());
  await open('Sprite');
  await click('Undo');
  assert.equal((await state(page, 'pixels'))[68], 1);
  const staleWindow = await page.context().newPage();
  try {
    await staleWindow.goto(url + '?os=1&app=Sprite');
    await cell(staleWindow, 69).waitFor();
    await page.locator('.disk-tools summary').click();
    await click('Save slot 1');
    await cell(staleWindow, 69).tap();
    await staleWindow.reload();
    await staleWindow.locator('.disk-tools summary').click();
    await button(staleWindow, 'Load slot 1').click({ timeout: 5000 });
    assert.equal((await state(staleWindow, 'pixels'))[68], 1, 'a second window autosaving a draft must not erase a saved slot');
    assert.equal((await state(staleWindow, 'pixels'))[69], 0);
  } finally {
    await staleWindow.close();
  }
  const exportEvent = page.waitForEvent('download');
  await click('Export sprite');
  const file = await (await exportEvent).path();
  await click('Clear art');
  await click('Load slot 1');
  assert.equal((await state(page, 'pixels'))[68], 1);
  const storageWrite = await page.evaluateHandle(() => Storage.prototype.setItem);
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key === 'shareware-1996:slot-v1:0') throw new DOMException('Test quota failure', 'QuotaExceededError');
      return original.call(this, key, value);
    };
  });
  try {
    await page.getByRole('button', { name: 'Deep Ink', exact: true }).tap();
    await cell(page, 69).tap();
    assert.equal((await state(page, 'pixels'))[69], 1, 'control: the visit-only snapshot has a new inked cell');
    await click('Save slot 1');
    assert.match(await page.locator('.message').textContent(), /visit only/);
    await open('Tracker');
    await open('Sprite');
    await page.locator('.disk-tools summary').click();
    await click('Clear art');
    await click('Load slot 1');
    assert.equal((await state(page, 'pixels'))[69], 1, 'reopening Sprite must preserve a visit-only slot snapshot');
  } finally {
    await page.evaluate(original => { Storage.prototype.setItem = original; }, storageWrite);
    await storageWrite.dispose();
  }
  const input = page.getByLabel('Import sprite file');
  await input.setInputFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{"pixels":[]}') });
  await page.waitForFunction(() => document.querySelector('.message').textContent.includes('Your draft did not change.'));
  await click('Clear art');
  await input.setInputFiles(file);
  await page.waitForFunction(() => window.__game.state.pixels[68] === 1);
  await open('Code'); await click('Run');
  assert.match(await page.locator('.os-content pre').textContent(), /HELLO FROM POSTBOX/);
  await page.getByLabel('Program', { exact: true }).fill('UNSAFE COMMAND');
  await click('Run');
  assert.match(await page.locator('.os-content pre').textContent(), /Line 1/);
  await open('Orders');
  assert(await button(page, 'Send order 031').isDisabled());
  await open('Code'); await click('Sample 1'); await click('Run');
  await open('Tracker');
  await page.getByLabel('Track 1 step 1', { exact: true }).click();
  assert.equal(await page.evaluate(() => window.__game.state.notes[0][0]), false);
  await click('Play or stop');
  await page.waitForFunction(() => window.__game.state.beat > 0);
  await click('Play or stop');
  await open('Modem'); await click('Dial');
  await page.getByLabel('Board command').fill('READ'); await click('Send command');
  assert.match(await page.locator('.message').textContent(), /Mara:/);
  await page.getByLabel('Board command').fill('NORTH'); await click('Send command');
  await open('Orders'); await click('Print label');
  await page.waitForFunction(() => window.__game.state.printed, null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => window.__game.state.spritePrinted), false);
  await useComputer(page);
  await open('Sprite');
  await page.getByRole('button', { name: 'Paper', exact: true }).tap();
  await page.locator('[data-pixel="68"]').tap();
  await open('Game');
  assert(await page.evaluate(() => [...document.querySelectorAll('.mini-token')].every(n => n.getBoundingClientRect().right <= document.querySelector('.mini-game').getBoundingClientRect().right)));
  for (const move of reedBay) await click('Move ' + move);
  await page.waitForFunction(() => window.__game.state.gameWon);
  assert.equal(await page.evaluate(() => window.__game.done), false, 'a label must not count as a sprite print');
  await open('Orders');
  for (const order of ['031', '032', '033']) await click('Send order ' + order);
  assert.match(await page.locator('.message').textContent(), /3 of 3 sent/);
  await open('Print'); await click('Print listing');
  await page.waitForFunction(() => window.__game.state.printed, null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => window.__game.done), false);
  await useComputer(page);
  await click('Print sprite');
  await page.waitForFunction(() => window.__game.done, null, { timeout: 15000 });
  assert(await page.evaluate(() => window.__game.scene.parts.some(p => p.name === 'pixel-68')));
  await page.close();
  assert.deepEqual(errors, []);
  console.log('Seven computer programs passed at 320px. Label and listing prints do not replace the sprite objective.');
  await playthrough(browser, false);
  await playthrough(browser, true);
  console.log('Draft, keyboard and pointer painting, print fidelity, and complete playthroughs passed on desktop and 390px touch.');
  await webGLFallback();
  console.log('WebGL-disabled studio shows accessible retry and exit controls.');
} finally { await browser?.close(); server.kill('SIGTERM'); }
