/* Many Hands: plan rules, Pause/Resume, Step, free play, the chapter bookmark,
   and a full guided run through real button presses at desktop and 390px touch.
   Run: npm run test:many-hands   (requires `npx playwright install chromium`) */
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { BEATS, JOBS, canStart, chapterWait, nextBeatTime, nextJob, waitText } from '../games/many-hands/plan.js';

const ids = list => new Set(list);
assert.equal(nextJob(ids([]), ids([])).id, 'draw', 'the plan comes first');
assert.equal(waitText(JOBS[1], ids([])), 'Waits for Draw the plan');
assert(!canStart(JOBS[2], ids(['draw'])), 'parts wait for the plan to be read');
assert(canStart(JOBS[2], ids([]), true), 'free play opens every job');
assert.equal(waitText(JOBS[6], ids(['draw', 'read', 'screws'])), 'Waits for 3 jobs');
assert.equal(chapterWait(3, ids(['draw', 'read'])), 'Waits for the parts and the case');
assert.equal(nextJob(ids(['draw']), ids([])), null, 'nothing is ready while the plan is drawn');
assert.equal(nextBeatTime(0.1), BEATS.walk);
assert.equal(nextBeatTime(BEATS.deliver), BEATS.back);

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = Number(process.env.MANY_HANDS_PORT || 8093);
const URL = `http://127.0.0.1:${PORT}/games/many-hands/index.html`;
const server = spawn(process.execPath, ['server/server.mjs'], {
  cwd: ROOT, env: { ...process.env, PORT: String(PORT), DATA_DIR: '/tmp/fable-arcade-many-hands', HOST: '127.0.0.1' }, stdio: 'ignore'
});
for (let i = 0; i < 80; i++) {
  try { if ((await fetch(`http://127.0.0.1:${PORT}/api/health`)).ok) break; } catch { /* not yet */ }
  await new Promise(r => setTimeout(r, 150));
}
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const state = page => page.evaluate(() => {
  const s = window.__game.state, pause = document.querySelector('#film-tools button');
  return { ring: s.ring, times: s.jobs.map(j => j?.time ?? null), completed: s.completed, done: window.__game.done,
    pause: pause.textContent, pressed: pause.getAttribute('aria-pressed'), status: document.querySelector('#status').textContent,
    caption: document.querySelector('#captions li')?.textContent };
});
const ready = id => `button[data-job="${id}"]:not([data-state="locked"])`;

async function open(options) {
  const context = await browser.newContext({ reducedMotion: 'no-preference', ...options });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(URL);
  await page.waitForFunction(() => window.__game && document.querySelector('#loading').hidden);
  return { context, page, errors };
}

try {
  const { context, page, errors } = await open({ viewport: { width: 1280, height: 800 } });
  await page.click('button[data-job="read"]', { force: true });
  let s = await state(page);
  assert.equal(s.times[1], null, 'a locked job does not start');
  assert.equal(s.caption, 'Tova waits. First: Draw the plan.');
  await page.click(ready('draw'));
  await page.waitForTimeout(400);
  await page.keyboard.press('Space');
  s = await state(page);
  assert.deepEqual([s.pause, s.pressed], ['Resume', 'true'], 'Space pauses and the button says Resume');
  await page.waitForTimeout(700);
  const later = await state(page);
  assert.equal(later.times[0], s.times[0], 'paused jobs hold still');
  assert.equal(later.ring, s.ring, 'the music ring stops with the film');
  assert.match(later.status, /^Paused\./);
  await page.click('#film-tools button:nth-child(2)');
  assert.equal((await state(page)).times[0], BEATS.walk, 'Step moves to the next beat');
  await page.click('#film-tools button:nth-child(1)');
  s = await state(page);
  assert.deepEqual([s.pause, s.pressed], ['Pause', 'false']);
  await page.waitForFunction(() => window.__game.state.completed === 1, null, { timeout: 60000 });
  await page.reload();
  await page.waitForFunction(() => window.__game && document.querySelector('#loading').hidden);
  s = await state(page);
  assert.equal(s.completed, 1, 'a finished job is remembered');
  assert.equal(s.caption, 'Welcome back. 1 of 8 jobs are done.');
  await page.goto(URL + '?auto=1');
  await page.waitForFunction(() => window.__game?.done, null, { timeout: 180000 });
  await page.goto(URL);
  await page.waitForFunction(() => window.__game && document.querySelector('#loading').hidden);
  assert.equal((await state(page)).completed, 1, 'the autoplay bot leaves the bookmark alone');
  await page.click('#film-tools button:nth-child(3)');
  await page.click(ready('lid'));
  assert.notEqual((await state(page)).times[7], null, 'free play starts any job');
  await Promise.all([page.waitForEvent('load'), page.evaluate(() => document.querySelector('#restart').click())]);
  await page.waitForFunction(() => window.__game && document.querySelector('#loading').hidden);
  assert.equal((await state(page)).completed, 0, 'Restart clears the bookmark');
  await page.evaluate(() => localStorage.setItem('fable-arcade.many-hands.bookmark.v1.' + Arcade.player().id, JSON.stringify({ done: ['draw'] })));
  await page.goto(URL + '?r=1');
  await page.waitForFunction(() => window.__game && document.querySelector('#loading').hidden);
  assert.equal((await state(page)).completed, 0, 'the arcade Restart (?r=) starts a fresh run');
  await page.evaluate(() => localStorage.setItem('fable-arcade.many-hands.bookmark.v1.' + Arcade.player().id, JSON.stringify({ done: ['draw'] })));
  await page.reload();
  await page.waitForFunction(() => window.__game && document.querySelector('#loading').hidden);
  assert.equal((await state(page)).completed, 1, 'reloading after an arcade Restart resumes');
  assert.deepEqual(errors, []);
  await context.close();

  for (const options of [{ viewport: { width: 1280, height: 800 } }, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]) {
    const run = await open(options), touch = !!options.hasTouch;
    for (const job of JOBS) {
      await run.page.waitForSelector(ready(job.id), { timeout: 60000 });
      if (touch) await run.page.tap(ready(job.id)); else await run.page.click(ready(job.id));
    }
    await run.page.waitForFunction(() => window.__game.done, null, { timeout: 180000 });
    s = await state(run.page);
    assert.equal(s.completed, 8);
    assert.equal(await run.page.evaluate(() => window.__game.score), 1600);
    assert(await run.page.isVisible('#end'), 'the ending appears in the panel');
    if (touch) {
      const overflow = await run.page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      assert(!overflow, 'no sideways scroll at 390px');
    }
    assert.deepEqual(run.errors, []);
    await run.context.close();
  }
  console.log('Many Hands passed: plan rules, pause, step, bookmark, free play, restart, desktop and touch runs.');
} finally {
  await browser.close();
  server.kill();
}
