import assert from 'node:assert/strict';
import { resolve, join } from 'node:path';
import { chromium } from 'playwright';

const pagePath = '/games/cork-gallery/index.html';
const stage = '#stage';
const viewport = touch => touch ? { width: 390, height: 844 } : { width: 1280, height: 800 };

const state = page => page.evaluate(() => {
  const e = window.__game, s = e.state;
  return { phase: s.phase, round: s.round, fired: s.fired, hits: s.hits, combo: s.combo, score: s.score ?? e.score,
    corks: s.corks, retries: s.retries, time: s.impact?.time ?? null, impact: s.impact, inFlight: !!s.shot,
    roundScores: s.roundScores, targetIds: s.targets.filter(t => !t.hit).map(t => t.id) };
});

async function locationFor(page, id) {
  return page.evaluate(id => {
    const e = window.__game, s = e.state;
    const target = s.targets.find(t => t.id === id);
    const center = target.center || target.position;
    const travel = target.center ? (e.camera.eye[2] - center[2]) / 26 : Math.hypot(...center.map((v, i) => v - e.camera.eye[i])) / 25;
    const lead = target.travel ? target.travel * Math.sin((s.roundTime + travel) * 2.8 + target.id * 1.6) * 0.55 : 0;
    const p = e.project([center[0] + lead, center[1] + (target.center ? 4.5 : 0.75) * travel ** 2, center[2]]);
    const rect = e.canvas.getBoundingClientRect();
    return { x: rect.left + p.x, y: rect.top + p.y };
  }, id);
}

async function waitForShot(page, previous) {
  await page.waitForFunction(({ time, fired }) => {
    const s = window.__game.state;
    return s.phase ? s.impact && s.impact.time !== time
      : s.fired > fired && !s.shots.length && !s.cooldown;
  }, previous, { timeout: 15000 });
  return state(page);
}

async function activate(page, name, touch) {
  const button = page.getByRole('button', { name, exact: true });
  if (touch) await button.tap();
  else await button.click();
}

async function shootAt(page, target, touch) {
  const before = await state(page);
  if (touch) {
    await page.touchscreen.tap(target.x, target.y);
    assert.equal((await state(page)).fired, before.fired, 'aiming must not spend a cork');
    await activate(page, 'Fire', true);
  } else await page.mouse.click(target.x, target.y);
  return waitForShot(page, before);
}

async function missPoint(page) {
  const r = await page.locator(stage).boundingBox();
  return { x: r.x + r.width * 0.07, y: r.y + r.height * 0.12 };
}

async function assertFit(page) {
  await waitFrames(page, 2);
  const bounds = await page.evaluate(() => {
    const e = window.__game;
    return e.state.targets.map(({ id, center: [x, y, z], travel }) => {
      const [rx, ry] = e.nodes.get('plate-' + id).scale;
      const left = e.project([x - travel - rx, y, z]).x;
      const right = e.project([x + travel + rx, y, z]).x;
      const top = e.project([x, y + ry, z]).y;
      const bottom = e.project([x, y - ry, z]).y;
      return { id, fits: left >= 3 && right <= e.w - 3 && top >= 3 && bottom <= e.h - 3,
        size: Math.min(bottom - top, e.project([x + rx, y, z]).x - e.project([x - rx, y, z]).x) };
    });
  });
  assert.deepEqual(bounds.filter(plate => !plate.fits), [], 'the full target travel must fit the stage');
  assert.deepEqual(bounds.filter(plate => plate.size < 44), [], 'all plates must be at least 44 CSS pixels');
}

async function waitFrames(page, count) {
  const frame = await page.evaluate(() => window.__game.frame);
  await page.waitForFunction(last => window.__game.frame >= last, frame + count);
}

export async function verifyStreak(page) {
  const modern = Boolean((await state(page)).phase);
  if (modern) await activate(page, 'Start scored run', false);
  const first = await shootAt(page, await locationFor(page, 2), false);
  const miss = await shootAt(page, await missPoint(page), false);
  const next = await shootAt(page, await locationFor(page, 3), false);
  assert.deepEqual([first.hits, miss.hits, next.hits], [1, 1, 2], 'must observe hit, miss, hit');
  assert.deepEqual([first.combo, miss.combo, next.combo], [1, 0, 1], 'a miss must reset the streak');
  assert.equal(next.score - first.score, 110, 'the hit after a miss gets first-hit points');
  console.log('Cork Gallery hit → miss → hit: streak 1 → 0 → 1; points 110 → 110 → 220.');
}

async function finishWith(page, stats) {
  await page.bringToFront();
  await page.evaluate(stats => Object.assign(window.__game.state, stats, { phase: 'won' }), stats);
  await page.getByRole('heading', { name: 'Game cleared', exact: true }).waitFor();
}

export async function verifyConcurrentRecords(page) {
  const other = await page.context().newPage();
  try {
    await other.goto(page.url());
    await other.waitForFunction(() => window.__game?.frame > 0);
    await finishWith(other, { fired: 15, hits: 15, bestStreak: 15 });
    await finishWith(page, { fired: 20, hits: 15, bestStreak: 5 });
    await page.reload();
    await page.waitForFunction(() => window.__game?.frame > 0);
    assert.equal(await page.locator('#cabinet-record').textContent(), 'Best: 100% · 15 streak');
    assert.equal(await page.locator('#rosette.earned').count(), 1);
    console.log('Cork Gallery records: a lower finish in an older tab preserves the best stats and brass rosette.');
  } finally {
    await other.close();
  }
}

export async function verifyProfileRecords(page) {
  const original = await page.evaluate(() => Arcade.player().id);
  await finishWith(page, { fired: 15, hits: 15, bestStreak: 15 });
  const restore = async id => {
    assert(await page.evaluate(id => {
      localStorage.setItem(Arcade.PROGRESS_KEY, JSON.stringify({ playerId: id, games: {} }));
      return Arcade.setPlayerId(id);
    }, id));
    await page.reload();
    await page.waitForFunction(() => window.__game?.frame > 0);
  };
  await restore('CORKPROFILE2');
  assert.equal(await page.locator('#cabinet-record').textContent(), 'Clear without retries');
  assert.equal(await page.locator('#rosette.earned').count(), 0);
  await restore(original);
  assert.equal(await page.locator('#cabinet-record').textContent(), 'Best: 100% · 15 streak');
  assert.equal(await page.locator('#rosette.earned').count(), 1);
  const other = await page.context().newPage();
  try {
    await other.goto(page.url());
    assert(await other.evaluate(() => {
      const id = 'CORKPROFILE2';
      localStorage.setItem(Arcade.PROGRESS_KEY, JSON.stringify({ playerId: id, games: {} }));
      return Arcade.setPlayerId(id);
    }));
    await page.bringToFront();
    await page.getByText('Clear without retries', { exact: true }).waitFor({ timeout: 5000 });
    await finishWith(page, { fired: 20, hits: 15, bestStreak: 5 });
    assert.equal(await page.evaluate(() => Arcade.progress().playerId), 'CORKPROFILE2');
    await page.reload();
    await page.waitForFunction(() => window.__game?.frame > 0);
    assert.equal(await page.locator('#cabinet-record').textContent(), 'Best: 75% · 5 streak');
    assert.equal(await page.locator('#rosette.earned').count(), 0);
    await restore(original);
    assert.equal(await page.locator('#cabinet-record').textContent(), 'Best: 100% · 15 streak');
  } finally {
    await other.close();
  }
  console.log('Cork Gallery records: a profile restore in another tab updates the shelf and saves a later finish to the restored profile.');
}

async function playPractice(page, touch) {
  const point = await locationFor(page, 2);
  const before = await state(page);
  if (touch) {
    const session = await page.context().newCDPSession(page);
    try {
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: point.x - 70, y: point.y }] });
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x, y: point.y }] });
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally { await session.detach(); }
    assert.equal((await state(page)).inFlight, false, 'drag only aims');
    assert.equal((await state(page)).impact, null, 'drag must not resolve a shot');
    await activate(page, 'Fire', true);
  } else {
    await page.locator(stage).focus();
    const box = await page.locator(stage).boundingBox();
    for (const axis of ['x', 'y']) {
      const prop = axis === 'x' ? 'left' : 'top';
      const current = () => page.locator('#reticle').evaluate((el, p) => parseFloat(el.style[p]), prop);
      const distance = point[axis] - box[axis] - await current();
      const direction = axis === 'x' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
      for (let i = 0; i < Math.round(Math.abs(distance) / 8); i++) {
        const value = await current();
        await page.keyboard.press(direction[Number(distance > 0)]);
        await page.waitForFunction(([prop, value]) => parseFloat(document.querySelector('#reticle').style[prop]) !== value, [prop, value]);
      }
    }
    await page.keyboard.press('Space');
  }
  const after = await waitForShot(page, before);
  assert.equal(after.impact.hit, true, 'practice must hit by real input');
  assert.equal(after.fired, 0, 'practice does not count toward scored accuracy');
  assert.equal(after.score, 0, 'practice does not award points');
}

async function clearRound(page, touch, round) {
  let now = await state(page);
  for (let shots = now.corks; shots > 0 && now.phase === 'round'; shots--) {
    now = await shootAt(page, await locationFor(page, now.targetIds[0]), touch);
  }
  assert.equal(now.phase, round === 2 ? 'won' : 'break', `round ${round + 1} should clear within the cork supply`);
}

export async function playCorkGallery(page, touch, shot = async () => {}) {
  await assertFit(page);
  await shot('01-practice');
  await playPractice(page, touch);
  await shot('02-practice-hit');
  await activate(page, 'Start scored run', touch);
  for (let round = 0; round < 3; round++) {
    if (round) await activate(page, `Start round ${round + 1}`, touch);
    await assertFit(page);
    await shot(`0${3 + round}-round-${round + 1}`);
    await clearRound(page, touch, round);
  }
  await page.getByRole('heading', { name: 'Game cleared', exact: true }).waitFor();
  await shot('06-results');
  const saved = await page.evaluate(() => Arcade.state('cork-gallery'));
  assert.equal(saved.completed, true);
  assert.deepEqual(saved.checkpoints, ['round-1', 'round-2', 'round-3']);
  console.log(`Cork Gallery real ${touch ? '390px touch' : 'desktop mouse + keyboard'}: practice hit, 3 rounds cleared, ${saved.best} points, 3 checkpoints.`);
}

async function playLossRetry(page, shot) {
  await activate(page, 'Start scored run', false);
  await clearRound(page, false, 0);
  const previous = await state(page);
  await activate(page, 'Start round 2', false);
  let now = await shootAt(page, await locationFor(page, 5), false);
  while (now.corks) now = await shootAt(page, await missPoint(page), false);
  assert.equal(now.phase, 'lost');
  assert.equal(now.combo, 0);
  await page.getByRole('heading', { name: 'Out of corks', exact: true }).waitFor();
  await shot('01-out-of-corks');
  await activate(page, 'Retry round 2', false);
  now = await state(page);
  assert.equal(now.retries, 1);
  assert.equal(now.corks, 9);
  assert.equal(now.score, previous.score);
  assert.deepEqual(now.roundScores, previous.roundScores);
  assert.equal(now.targetIds.length, 5);
  assert.equal(await page.evaluate(() => Arcade.state('cork-gallery').completed), false);
  await shot('02-retry-round-2');
  await clearRound(page, false, 1);
  await shot('03-round-2-clear');
  console.log('Cork Gallery loss → retry: last miss ended round 2, retry restored 9 corks and discarded only the failed round score.');
}

async function record(browser, base, dir, mode) {
  const touch = mode === 'touch-390';
  const video = dir && ['desktop', 'touch-390'].includes(mode);
  const context = await browser.newContext({ viewport: viewport(touch), isMobile: touch, hasTouch: touch,
    recordVideo: video ? { dir, size: viewport(touch) } : undefined });
  const page = await context.newPage();
  const errors = [];
  const shot = async name => {
    if (!dir) return;
    await waitFrames(page, 2);
    await page.screenshot({ path: join(dir, `${mode}-${name}.png`) });
  };
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(base + pagePath);
    await page.waitForFunction(() => window.__game?.frame > 2);
    if (mode === 'streak') await verifyStreak(page);
    else if (mode === 'concurrent-records') await verifyConcurrentRecords(page);
    else if (mode === 'profile-records') await verifyProfileRecords(page);
    else if (mode === 'loss-retry') await playLossRetry(page, shot);
    else if (mode.startsWith('before')) await shot('initial');
    else await playCorkGallery(page, touch, shot);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    if (video) {
      await page.video().saveAs(join(dir, `${mode}.webm`));
      await page.video().delete();
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [base, mode, dir] = process.argv.slice(2);
  const browser = await chromium.launch({ headless: true });
  try {
    await record(browser, base, dir, mode);
  } finally { await browser.close(); }
}
