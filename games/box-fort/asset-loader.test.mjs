import assert from 'node:assert/strict';

export async function checkStreaming(browser, base) {
  const page = await browser.newPage();
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  let releaseMount;
  const holdMount = new Promise(resolve => { releaseMount = resolve; });
  const failures = [];
  page.on('console', message => {
    if (message.type() === 'warning') failures.push(message.text());
  });
  try {
    await page.route('**/games/box-fort/scene.json', async route => {
      const response = await route.fetch();
      const recipe = await response.json();
      recipe.nodes.find(n => n.id === 'tower-rim').asset.clip = { index: 999 };
      recipe.nodes.find(n => n.id === 'paper-0').asset = { id: 'unknown' };
      await route.fulfill({ response, json: recipe });
    });
    await page.route('**/gate-crate.glb', route => route.fulfill({ status: 404 }));
    await page.route('**/tunnel-crate.glb', route => route.fulfill({
      status: 200, contentType: 'model/gltf-binary', body: 'not a GLB',
    }));
    await page.route('**/tin-lid.glb', async route => { await hold; await route.continue(); });
    await page.route('**/stack-carton.glb', async route => { await hold; await route.continue(); });
    await page.route('**/tower-crate.glb', async route => { await holdMount; await route.continue(); });
    const missing = page.waitForResponse(response => response.url().endsWith('/gate-crate.glb'));
    const corrupt = page.waitForResponse(response => response.url().endsWith('/tunnel-crate.glb'));
    await page.goto(base + '/games/box-fort/index.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__game?.frame > 0);
    await page.getByRole('button', { name: 'Start patrol', exact: true }).click();
    await page.waitForFunction(() => window.__game.state.phase === 'playing');
    assert.ok(await page.evaluate(() => window.__game.scene.parts.some(p => p.name === 'tin-lid-fallback')));
    assert.ok(await page.evaluate(() => {
      const { base, scene, renderer } = window.__game;
      const tiers = ['tower-pedestal-base', 'tower-pedestal-top', 'tower-lookout-tier'].map(id => base.get(id));
      const collider = base.get('tower-stack');
      const lookout = base.get('enemy-4');
      const [x, y, z] = collider.translation;
      const [width, height, depth] = collider.scale;
      let top = y - height / 2;
      const fillsCollider = tiers.every(({ translation: [tx, ty, tz], scale: [w, h, d], label }) => {
        const seated = Math.abs(ty - h / 2 - top) < 1e-6;
        top = ty + h / 2;
        return seated && tx === x && tz === z && w === width && d === depth && label !== 'solid';
      });
      return fillsCollider && Math.abs(top - (y + height / 2)) < 1e-6 &&
        lookout.translation[0] === x && lookout.translation[2] === z && Math.abs(lookout.translation[1] - top) < 1e-6 &&
        scene.parts.some(p => p.name === 'tower-lookout-tier-fallback' && renderer.partLocations.has(p));
    }));
    assert.equal((await missing).status(), 404);
    assert.equal((await corrupt).status(), 200);
    release();
    await page.waitForFunction(() => window.__game.assets.size === 12 && !window.__game.error);
    await page.evaluate(() => {
      const { renderer } = window.__game;
      const uploadBatch = renderer.uploadBatch;
      renderer.uploadBatch = function () {
        renderer.uploadBatch = uploadBatch;
        throw new Error('Injected Box Fort mount failure');
      };
    });
    const mountWarning = page.waitForEvent('console', message =>
      message.type() === 'warning' && message.text().includes('Box Fort: using procedural tower-crate'));
    releaseMount();
    assert.match((await mountWarning).text(), /Injected Box Fort mount failure/);
    const frame = await page.evaluate(() => window.__game.frame);
    await page.waitForFunction(frame => window.__game.frame > frame + 2 && !window.__game.error, frame);
    const yaw = await page.evaluate(() => window.__game.state.yaw);
    await page.keyboard.down('ArrowRight');
    await page.waitForFunction(yaw => window.__game.state.yaw !== yaw && !window.__game.error, yaw);
    await page.keyboard.up('ArrowRight');
    assert.ok(failures.some(message => message.includes('Box Fort: using procedural tunnel-crate')));
    assert.equal(await page.evaluate(() => window.__game.assets.size), 12);
    const parts = await page.evaluate(() => {
      const { scene, renderer } = window.__game;
      return scene.parts.filter(part => renderer.partLocations.has(part)).map(part => part.name);
    });
    assert.ok(parts.includes('gate-crate-fallback') && parts.includes('tower-rim-fallback'));
    assert.ok(parts.includes('tunnel-crate-fallback') && parts.includes('tower-crate-fallback'));
    assert.ok(parts.includes('paper-0-fallback') && !parts.includes('paper-1-fallback'));
    assert.ok(!parts.includes('tin-lid-fallback'));
    assert.ok(!parts.includes('tower-lookout-tier-fallback'));
    console.log('Box Fort streaming: controls work while a GLB is held; the delayed model swaps in and the 404 and invalid placement keep procedural shapes');
    console.log('Box Fort rollback: corrupt GLB and renderer upload failure keep their procedural models, frames and controls');
  } finally {
    release();
    releaseMount();
    await page.close();
  }
}
