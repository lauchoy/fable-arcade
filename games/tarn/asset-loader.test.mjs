import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { chromium } from 'playwright';

test('Tarn keeps procedural parts when individual GLBs fail', async t => {
  const data = await mkdtemp(join(tmpdir(), 'tarn-loader-'));
  const server = spawn(process.execPath, ['server/server.mjs'], {
    cwd: new URL('../../', import.meta.url),
    env: { ...process.env, DATA_DIR: data, HOST: '127.0.0.1', PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(server, 'exit');
  const lines = createInterface({ input: server.stdout });
  t.after(async () => {
    lines.close();
    server.kill();
    await exited;
    await rm(data, { recursive: true, force: true });
  });
  const [startup] = await once(lines, 'line', { signal: AbortSignal.timeout(5000) });
  const port = startup.match(/http:\/\/localhost:(\d+)/)[1];

  const browser = await chromium.launch();
  try {
    for (const [name, part, geometry, response] of [
      ['404 response', 'body-shell', 'cylinder', { status: 404, body: '' }],
      ['decode failure with HTTP 200', 'body-shell', 'cylinder',
        { status: 200, contentType: 'model/gltf-binary', body: 'not a GLB' }],
      ['mount exception after floor upload', 'floor', 'box', null],
    ]) {
      await t.test(name, async () => {
        const page = await browser.newPage();
        let release;
        const gate = new Promise(resolve => { release = resolve; });
        try {
          const errors = [];
          page.on('pageerror', error => errors.push(error.message));
          const asset = `**/games/tarn/assets/${part}.glb`;
          await page.route(asset, async route => {
            if (response) await route.fulfill(response);
            else {
              await gate;
              await route.continue();
            }
          });
          const reply = page.waitForResponse(asset);
          await page.goto(`http://127.0.0.1:${port}/games/tarn/index.html`);
          await page.waitForFunction(() => window.__game?.frame > 1);
          if (!response) {
            await page.evaluate(part => {
              const { renderer } = window.__game;
              const replaceParts = renderer.replaceParts;
              renderer.replaceParts = function (parts, ...args) {
                const result = replaceParts.call(this, parts, ...args);
                if (parts.some(p => p.name === `${part}/0`)) {
                  this.replaceParts = replaceParts;
                  window.__tarnMountFailed = true;
                  throw new Error(`Unknown part identity: ${part}`);
                }
                return result;
              };
            }, part);
            release();
          }
          assert.equal((await reply).status(), response?.status ?? 200);
          await page.evaluate(() => window.__game.assetsReady);
          await page.getByRole('button', { name: 'Start calibration' }).click();
          const frame = await page.evaluate(() => window.__game.frame);
          const strength = page.getByRole('slider', { name: 'Magnet strength' });
          await strength.press('ArrowUp');
          await page.waitForFunction(frame => window.__game.frame > frame + 1, frame);
          assert.equal(await strength.inputValue(), '0.16');
          const state = await page.evaluate(part => {
            const { assets, nodes, scene, renderer, error } = window.__game;
            const procedural = scene.parts.find(p => p.name === part);
            return {
              assets: assets.size, geometry: nodes.get(part).geometry,
              proceduralDrawn: renderer.partLocations.has(procedural),
              failedPartImported: scene.parts.some(p => p.name.startsWith(part + '/')),
              importedDome: scene.parts.some(p => p.name === 'dome-glass/0'),
              mountFailed: !!window.__tarnMountFailed, error,
            };
          }, part);
          assert.deepEqual(state, {
            assets: 9, geometry, proceduralDrawn: true, failedPartImported: false,
            importedDome: true, mountFailed: !response, error: undefined,
          });
          assert.match(await page.locator('#scene-caption').textContent(), /FERROFLUID SPEAKER/);
          assert.deepEqual(errors, []);
        } finally {
          release();
          await page.close();
        }
      });
    }
  } finally {
    await browser.close();
  }
});
