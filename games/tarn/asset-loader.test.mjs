import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { chromium } from 'playwright';

test('Tarn boots in 3D and keeps the procedural shell when its GLB returns 404', async t => {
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
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const shell = '**/games/tarn/assets/body-shell.glb';
    await page.route(shell, route => route.fulfill({ status: 404, body: '' }));
    const missing = page.waitForResponse(shell);
    await page.goto(`http://127.0.0.1:${port}/games/tarn/index.html`);
    assert.equal((await missing).status(), 404);
    await page.waitForFunction(() => window.__game?.frame > 1);
    await page.evaluate(() => window.__game.assetsReady);
    await page.getByRole('button', { name: 'Start calibration' }).click();
    const state = await page.evaluate(() => {
      const { assets, nodes, scene, renderer, error } = window.__game;
      const shell = scene.parts.find(part => part.name === 'body-shell');
      return {
        assets: assets.size, shellGeometry: nodes.get('body-shell').geometry,
        shellDrawn: renderer.partLocations.has(shell),
        importedDome: scene.parts.some(part => part.name === 'dome-glass/0'), error,
      };
    });
    assert.deepEqual(state, {
      assets: 9, shellGeometry: 'cylinder', shellDrawn: true, importedDome: true, error: undefined,
    });
    assert.match(await page.locator('#scene-caption').textContent(), /FERROFLUID SPEAKER/);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
