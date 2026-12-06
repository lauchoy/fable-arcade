import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { startBoard, traceRiver } from './board.js';

const base = process.env.RIVER_TEST_URL || 'http://localhost:8080';

async function play(t) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 640, height: 700 } });
  return context;
}

async function openWallTwo(game) {
  for (const index of [12, 14]) await game.locator(`[data-tile="${index}"]`).dispatchEvent('click');
  await game.getByRole('button', { name: 'Sail boat', exact: true }).dispatchEvent('click');
  await game.getByRole('button', { name: 'Next wall', exact: true }).dispatchEvent('click');
  assert.match(await game.locator('#status').innerText(), /^Wall 2\/6/);
}

test('arcade Restart starts a fresh run and a later reload resumes it', async t => {
  const context = await play(t);
  const page = await context.newPage();
  await page.goto(base);
  await page.locator('[data-play="tile-river"]').dispatchEvent('click');
  const game = page.frameLocator('#gameFrame');
  await openWallTwo(game);

  await Promise.all([
    page.waitForEvent('framenavigated', frame => new URL(frame.url()).searchParams.has('r')),
    page.locator('#gameRestart').dispatchEvent('click'),
  ]);
  await game.locator('[data-tile="12"]').waitFor();
  assert.match(await game.locator('#status').innerText(), /^Wall 1\/6 · 0 moves/);

  await openWallTwo(game);
  const frame = await page.locator('#gameFrame').elementHandle().then(handle => handle.contentFrame());
  await Promise.all([
    page.waitForEvent('framenavigated', event => event === frame),
    frame.evaluate(() => location.reload()),
  ]);
  await game.locator('[data-tile="12"]').waitFor();
  assert.match(await game.locator('#status').innerText(), /^Wall 2\/6/);
});

test('a standalone restart link cannot delete the saved wall', async t => {
  const context = await play(t);
  const page = await context.newPage();
  const url = base + '/games/tile-river/index.html';
  await page.goto(url);
  await openWallTwo(page);

  await page.goto(url + '?r=123');
  await page.locator('[data-tile="12"]').waitFor();
  assert.match(await page.locator('#status').innerText(), /^Wall 2\/6/);
});

test('a stale tab cannot overwrite a cleared or later wall', async t => {
  const context = await play(t);
  const older = await context.newPage(), newer = await context.newPage();
  const url = base + '/games/tile-river/index.html';
  await older.goto(url);
  await older.locator('[data-tile="12"]').waitFor();
  await newer.goto(url);
  for (const index of [12, 14]) await newer.locator(`[data-tile="${index}"]`).dispatchEvent('click');
  await newer.getByRole('button', { name: 'Sail boat', exact: true }).dispatchEvent('click');

  const read = () => newer.evaluate(() => localStorage.getItem('fable-arcade.tile-river.v1.' + Arcade.player().id + '.2026'));
  const cleared = await read();
  await older.locator('[data-tile="12"]').dispatchEvent('click');
  const afterClear = await read();

  await newer.getByRole('button', { name: 'Next wall', exact: true }).dispatchEvent('click');
  const advanced = await read();
  await older.locator('[data-tile="13"]').dispatchEvent('click');
  const afterAdvance = await read();

  const position = raw => {
    const { level, sailed } = JSON.parse(raw);
    return [level + 1, sailed];
  };
  assert.deepEqual([position(afterClear), position(afterAdvance)], [[1, true], [2, false]]);
  assert.equal(afterClear, cleared);
  assert.equal(afterAdvance, advanced);
});

test('board hook publishes rendering state and preserves accessible controls over the canvas', async t => {
  const context = await play(t);
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    window.boardEvents = [];
    window.addEventListener('tileriver:board', ({ detail }) => {
      if (!window.boardEvents.length) {
        window.initialNotified = window.tileRiver.getBoard() === detail;
        window.initialSvgMode = !document.querySelector('#tiles').hasAttribute('data-canvas-board')
          && document.querySelector('#stage').parentElement === document.body
          && getComputedStyle(document.querySelector('[data-tile="10"] svg')).display !== 'none';
      }
      window.boardEvents.push(detail);
    });
  });
  await page.goto(base + '/games/tile-river/index.html?seed=7');
  const grid = page.getByRole('grid', { name: 'The spring' });
  const tile = index => grid.locator(`[data-tile="${index}"]`);
  await page.locator('#loading').waitFor({ state: 'hidden' });
  await tile(10).waitFor();
  const initial = await page.evaluate(() => {
    const [snapshot] = window.boardEvents;
    return {
      snapshot, notified: window.initialNotified,
      immutable: [snapshot, snapshot.cells, snapshot.cells[0], snapshot.cells[0].wetLanes].every(Object.isFrozen),
      initialSvgMode: window.initialSvgMode,
    };
  });
  const board = startBoard(0, 7);
  const { wet } = traceRiver(board);
  assert.deepEqual(initial, {
    snapshot: {
      size: 5, level: 0, high: false, inset: null,
      cells: board.tiles.map(({ type, rotation, face }, index) => {
        const wetLanes = wet.filter(step => step.index === index).map(step => step.lane);
        return { type, rotation, face, wet: wetLanes.length > 0, wetLanes };
      }),
    },
    notified: true, immutable: true, initialSvgMode: true,
  });

  await page.evaluate(() => window.tileRiver.setCanvasBoard(true));
  async function checkLayout(width, margin) {
    await page.waitForFunction(margin => {
      const inset = window.tileRiver.getBoard().inset;
      const tile = document.querySelector('[data-tile="0"]').getBoundingClientRect();
      const grid = document.querySelector('#tiles').getBoundingClientRect();
      return inset && inset.width === grid.width && Math.abs(inset.left - tile.width * margin) < 0.1;
    }, margin);
    const layout = await grid.evaluate(element => {
      const canvas = element.querySelector('#stage');
      const tile = element.querySelector('[data-tile="11"]');
      const grid = element.getBoundingClientRect(), frame = canvas.getBoundingClientRect();
      const first = element.querySelector('[data-tile="0"]').getBoundingClientRect();
      const last = element.querySelector('[data-tile="24"]').getBoundingClientRect();
      const snapshot = window.tileRiver.getBoard();
      const { inset } = snapshot;
      return {
        aligned: first.left === grid.left && first.top === grid.top
          && Math.abs(last.right - grid.right) < 0.1 && Math.abs(last.bottom - grid.bottom) < 0.1,
        inset: inset.left === grid.left - frame.left && inset.top === grid.top - frame.top
          && Math.abs(frame.right - grid.right - inset.left) < 0.1
          && Math.abs(frame.bottom - grid.bottom - inset.top) < 0.1 && inset.height === grid.height,
        notified: window.boardEvents.at(-1) === snapshot && Object.isFrozen(inset),
        fits: frame.left >= 0 && frame.right <= document.documentElement.clientWidth
          && document.documentElement.scrollWidth === document.documentElement.clientWidth,
        opacity: getComputedStyle(canvas).opacity,
        background: getComputedStyle(tile).backgroundColor,
        svg: getComputedStyle(tile.querySelector('svg')).display,
      };
    });
    assert.deepEqual(layout, {
      aligned: true, inset: true, notified: true, fits: true, opacity: '1', background: 'rgba(0, 0, 0, 0)', svg: 'none',
    }, `${width}px, margin ${margin}`);
  }
  for (const width of [1280, 390]) {
    if (width === 390) await page.setViewportSize({ width, height: 844 });
    await checkLayout(width, 0.5);
  }
  await page.evaluate(() => window.tileRiver.setCanvasBoard(true, { margin: 1 }));
  await checkLayout(390, 1);
  const eventsBeforeTurn = await page.evaluate(() => window.boardEvents.length);

  await tile(11).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await tile(12).evaluate(button => button === document.activeElement && button.matches(':focus-visible')), true);
  assert.equal(await grid.getByRole('button', { name: /^row 3, column 3\. Straight\..*Dry path\./i }).count(), 1);
  await page.keyboard.press('Space');
  assert.equal(await grid.getByRole('button', { name: /^row 3, column 3\. Straight\..*Wet path\./i }).count(), 1);
  await page.getByRole('button', { name: 'Hint', exact: true }).dispatchEvent('click');
  const snapshots = await page.evaluate(() => window.boardEvents);
  assert.equal(snapshots.length, eventsBeforeTurn + 1, 'a hint is not a board change');
  assert.deepEqual(snapshots[0], initial.snapshot, 'old snapshots do not change');
  assert.deepEqual(snapshots.at(-1).cells[12], { type: 'straight', rotation: 2, face: 0, wet: true, wetLanes: [0] });
  await tile(14).dispatchEvent('click');
  await page.getByRole('button', { name: 'Sail boat', exact: true }).dispatchEvent('click');
  assert.equal(await page.getByRole('button', { name: 'Next wall', exact: true }).isVisible(), true);
  assert.equal(await page.locator('#boat').isVisible(), false);
  await page.evaluate(() => window.tileRiver.setCanvasBoard(false));
  assert.equal(await page.evaluate(() => window.tileRiver.getBoard().inset), null);
  assert.equal(await tile(12).locator('svg').isVisible(), true);
  assert.equal(await page.locator('#boat').isVisible(), true);
  await page.evaluate(() => window.tileRiver.setCanvasBoard(true));
  await checkLayout(390, 0.5);
  assert.equal(await tile(12).locator('svg').isVisible(), false);
  assert.equal(await grid.locator('#stage').isVisible(), true);
});

test('the board hook delivers a canvas opt-in after the initial SVG event', async t => {
  const context = await play(t);
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.boardEvents = [];
    window.addEventListener('tileriver:board', () => window.tileRiver.setCanvasBoard(true), { once: true });
    window.addEventListener('tileriver:board', ({ detail }) => window.boardEvents.push(detail));
  });
  await page.goto(base + '/games/tile-river/index.html?seed=7');
  await page.locator('#loading').waitFor({ state: 'hidden' });
  const observed = await page.evaluate(() => ({
    canvasModes: window.boardEvents.map(event => event.inset !== null),
    latest: window.boardEvents.at(-1) === window.tileRiver.getBoard(),
  }));
  assert.deepEqual(observed, { canvasModes: [false, true], latest: true });
});

test('the board hook lists wet bridge lanes in channel order', async t => {
  const board = startBoard(1, 7);
  const { tiles } = board;
  for (const [a, b] of [[10, 0], [5, 2], [6, 1], [7, 3], [18, 9]]) {
    [tiles[a], tiles[b]] = [tiles[b], tiles[a]];
  }
  for (const [index, rotation] of [[10, 1], [5, 3], [6, 0], [7, 0], [17, 2], [18, 1], [13, 0]]) {
    tiles[index].rotation = rotation;
  }
  assert.deepEqual(traceRiver(board).wet.filter(step => step.index === 12).map(step => step.lane), [1, 0]);

  const context = await play(t);
  const page = await context.newPage();
  await page.goto(base);
  await page.evaluate(board => {
    localStorage.setItem('fable-arcade.tile-river.v1.' + Arcade.player().id + '.7',
      JSON.stringify({ version: 1, level: 1, moves: 0, hints: 0, elapsed: 0, sailed: false, board }));
  }, board);
  await page.goto(base + '/games/tile-river/index.html?seed=7');
  await page.getByRole('grid', { name: 'The bridge' }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.tileRiver.getBoard().cells[12].wetLanes), [0, 1]);
});
