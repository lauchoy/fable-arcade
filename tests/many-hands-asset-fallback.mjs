import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '..');
const port = Number(process.env.MANY_HANDS_ASSET_PORT || 8099);
const base = `http://127.0.0.1:${port}`;
const data = await mkdtemp(path.join(os.tmpdir(), 'fable-many-hands-assets-'));
const server = spawn(process.execPath, ['server/server.mjs'], {
  cwd: root, env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: data },
  stdio: 'ignore'
});

let browser;
try {
  let healthy = false;
  for (let i = 0; i < 60 && !healthy; i++) {
    try { healthy = (await fetch(base + '/api/health')).ok; } catch { /* not yet */ }
    if (!healthy) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert(healthy && server.exitCode === null, 'the test server started');

  browser = await chromium.launch({
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
  });
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  // Bypass the software-renderer check, but leave WebGL and the asset loader intact.
  await page.addInitScript(() => {
    const getParameter = WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter = function (parameter) {
      const info = this.getExtension('WEBGL_debug_renderer_info');
      if (parameter === (info?.UNMASKED_RENDERER_WEBGL ?? this.RENDERER)) return 'Test GPU';
      return getParameter.call(this, parameter);
    };
  });

  const warnings = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'warning') warnings.push(message.text()); });
  let missingRequests = 0;
  await page.route('**/games/many-hands/assets/lamp-shade.glb', route => {
    missingRequests++;
    return route.fulfill({ status: 404, body: 'Not found' });
  });

  await page.goto(base + '/games/many-hands/index.html?t=0');
  await page.waitForFunction(() => window.__game?.frame > 0 && document.querySelector('#loading').hidden);
  const result = await page.evaluate(() => {
    const { assets, recipe, scene, error } = window.__game;
    const shade = recipe.nodes.find(node => node.id === 'shade');
    const partNames = new Set(scene.parts.map(part => part.name));
    const mountedModels = new Set(recipe.nodes
      .filter(node => node.asset && partNames.has(node.id + '/0'))
      .map(node => node.asset.id));
    return {
      loaded: assets?.size,
      mounted: mountedModels.size,
      proceduralShade: shade.geometry === 'cylinder' && shade.material === 'green' &&
        !shade.asset && partNames.has('shade') && !partNames.has('shade/0'),
      error: error ?? null
    };
  });
  assert.equal(missingRequests, 1, 'the real loader requested lamp-shade.glb');
  assert.deepEqual(result, { loaded: 13, mounted: 13, proceduralShade: true, error: null });
  assert(warnings.some(warning => warning.includes('using procedural lamp-shade') && warning.includes('HTTP 404')));
  assert.deepEqual(errors, []);
  console.log('Many Hands asset fallback passed: lamp-shade.glb returned 404, the procedural shade rendered, and the other 13 models mounted.');
} finally {
  try {
    await browser?.close();
  } finally {
    if (server.exitCode === null && server.signalCode === null) {
      const exited = new Promise(resolve => server.once('exit', resolve));
      server.kill();
      await exited;
    }
    await rm(data, { recursive: true, force: true });
  }
}
