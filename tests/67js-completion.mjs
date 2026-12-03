import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ids } from '../scripts/scene-recipes.mjs';
const root = path.resolve(import.meta.dirname, '..'), port = 8097;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'fable-completion-'));
const server = spawn(process.execPath, ['server/server.mjs'], { cwd: root, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: data }, stdio: 'pipe' });
let browser;
try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/api/health`)).ok) break; } catch {} await new Promise(r => setTimeout(r, 100)); }
  browser = await chromium.launch({ headless: true });
  for (const id of process.argv.slice(2).length ? process.argv.slice(2) : ids) {
    const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${port}/games/${id}/index.html?auto=1`);
    await page.waitForFunction(() => window.__arcadeEnv, null, { timeout: 25000 });
    await page.waitForFunction(() => window.__arcadeEnv.done || window.__arcadeEnv.error, null, { timeout: 60000 }).catch(() => {});
    const result = await page.evaluate(() => {
      const e = window.__arcadeEnv;
      return { done: e.done, error: e.error, frame: e.frame, simulationSeconds: e.t, fps: e.fps, status: document.querySelector('#status').textContent,
        marks: e.state.marks, player: e.state.player, enemies: e.state.enemies?.map(n => n.hp), vehicleHp: e.state.vehicleHp };
    });
    console.log(JSON.stringify({ id, ...result, errors }));
    if (!result.done || result.error || errors.length) process.exitCode = 1;
    if (id === 'delphi' && result.done) {
      const awards = [];
      await page.addInitScript(() => {
        const requestFrame = window.requestAnimationFrame;
        window.requestAnimationFrame = callback => requestFrame(time => callback(time + (window.renderTimeOffset || 0)));
      });
      for (const [elapsed, frameDelay] of [[30, 0], [30.25, 0], [60, 0], [60.25, 0], [0, 70000]]) {
        await page.goto(new URL('index.html', page.url()).href);
        await page.waitForFunction(() => window.__arcadeEnv?.frame > 0);
        if (frameDelay) {
          const frame = await page.evaluate(delay => {
            window.__arcadeEnv.started = true;
            window.renderTimeOffset = delay;
            return window.__arcadeEnv.frame;
          }, frameDelay);
          await page.waitForFunction(lastFrame => window.__arcadeEnv.frame > lastFrame, frame);
        }
        awards.push(await page.evaluate(seconds => {
          let award;
          Arcade.onProgress((doc, event) => {
            if (event.event === 'complete') award = { run: event.payload.stars, best: doc.games.delphi.stars };
          });
          if (seconds !== null) window.__arcadeEnv.elapsed = seconds;
          window.__arcadeEnv.finish();
          return award;
        }, frameDelay ? null : elapsed));
      }
      assert.deepEqual(awards.slice(0, 4), [3, 2, 2, 1].map(run => ({ run, best: 3 })), 'time cutoffs use fractional seconds without reducing the saved best');
      assert.deepEqual(awards[4], { run: 1, best: 3 }, 'a long frame counts toward the award without speeding up simulation');
      assert.ok(await page.evaluate(() => window.__arcadeEnv.t < 10));
      console.log('Long frames count toward the star award without advancing the simulation clock.');
      assert.match(await page.locator('#end-score').textContent(), /^1\/3 stars\./);
      console.log('Delphi stars at 30, 30.25, 60, and 60.25 seconds: 3, 2, 2, 1; saved best stays at 3.');
    }
    await page.close();
  }
} finally { await browser?.close(); server.kill('SIGTERM'); }
