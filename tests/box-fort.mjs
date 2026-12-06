import assert from 'node:assert/strict';
import path from 'node:path';

async function checkStreaming(browser, base) {
  const page = await browser.newPage();
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  try {
    await page.route('**/games/box-fort/scene.json', async route => {
      const response = await route.fetch();
      const recipe = await response.json();
      recipe.nodes.find(n => n.id === 'tower-rim').asset.clip = { index: 999 };
      recipe.nodes.find(n => n.id === 'paper-0').asset = { id: 'unknown' };
      await route.fulfill({ response, json: recipe });
    });
    await page.route('**/gate-crate.glb', route => route.fulfill({ status: 404 }));
    await page.route('**/tin-lid.glb', async route => { await hold; await route.continue(); });
    await page.goto(base + '/games/box-fort/index.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__game?.frame > 0);
    await page.getByRole('button', { name: 'Start patrol', exact: true }).click();
    await page.waitForFunction(() => window.__game.state.phase === 'playing');
    assert.ok(await page.evaluate(() => window.__game.scene.parts.some(p => p.name === 'tin-lid-fallback')));
    release();
    await page.waitForFunction(() => window.__game.assets.size === 14 && !window.__game.error);
    const parts = await page.evaluate(() => window.__game.scene.parts.map(p => p.name));
    assert.ok(parts.includes('gate-crate-fallback') && parts.includes('tower-rim-fallback'));
    assert.ok(parts.includes('paper-0-fallback') && !parts.includes('paper-1-fallback'));
    assert.ok(!parts.includes('tin-lid-fallback'));
    console.log('Box Fort streaming: controls work while a GLB is held; the delayed model swaps in and the 404 and invalid placement keep procedural shapes');
  } finally {
    release();
    await page.close();
  }
}

export async function playBoxFort(browser, base, shots) {
  await checkStreaming(browser, base);
  for (const touch of [false, true]) {
    const mode = touch ? 'touch' : 'desktop';
    const viewport = touch ? { width: 390, height: 844 } : { width: 1200, height: 750 };
    const context = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch });
    const page = await context.newPage();
    const session = touch ? await context.newCDPSession(page) : null;
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    const center = { x: viewport.width / 2, y: viewport.height / 2 };
    const photograph = async name => {
      if (shots) await page.screenshot({ path: path.join(shots, 'box-fort-' + mode + '-' + name + '.png') });
    };
    const tap = label => page.getByRole('button', { name: label, exact: true })[touch ? 'tap' : 'click']();
    const wait = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 30000 });
    const read = () => page.evaluate(() => {
      const { state: s, error } = window.__game;
      const { area, phase, player, yaw, pitch, health, ammo, enemies, armed, fired, reload } = s;
      return { area, phase, player, yaw, pitch, health, ammo, enemies, armed, fired, reload, error };
    });
    const send = (type, touchPoints = []) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
    async function drag(dx, dy) {
      const target = { x: center.x + dx, y: center.y + dy };
      if (touch) {
        await send('touchStart', [{ ...center, id: 1 }]);
        if (Math.hypot(dx, dy) < 18) await send('touchMove', [{ x: center.x + 22, y: center.y, id: 1 }]);
        await send('touchMove', [{ ...target, id: 1 }]);
        await send('touchEnd');
      } else {
        await page.mouse.move(center.x, center.y);
        await page.mouse.down({ button: 'right' });
        await page.mouse.move(target.x, target.y, { steps: 2 });
        await page.mouse.up({ button: 'right' });
      }
    }
    async function turn(yaw, pitch) {
      for (let i = 0; i < 9; i++) {
        const s = await read();
        assert.notEqual(s.phase, 'defeat', 'lost all stickers before the next shot or move');
        const delta = Math.atan2(Math.sin(yaw - s.yaw), Math.cos(yaw - s.yaw));
        if (Math.abs(delta) < 0.016 && Math.abs(pitch - s.pitch) < 0.016) return;
        const scale = touch ? 0.008 : 0.006;
        const cap = value => Math.round(Math.max(-160, Math.min(160, value)));
        await drag(cap(delta / scale), cap((s.pitch - pitch) / scale));
      }
      assert.fail('Could not aim using ' + mode);
    }
    async function moveTo(x, z, { next = false } = {}) {
      const { area, player, phase } = await read();
      await turn(Math.atan2(x - player[0], player[2] - z), phase === 'clear' ? -0.18 : 0);
      if (touch) {
        const box = await page.getByRole('button', { name: 'Move forward', exact: true }).boundingBox();
        await send('touchStart', [{ x: box.x + box.width / 2, y: box.y + box.height / 2, id: 2 }]);
      } else await page.keyboard.down('KeyW');
      try {
        await wait(({ x, z, area, next }) => {
          const s = window.__game.state;
          return s.area !== area || s.phase === 'won' || (!next && Math.hypot(s.player[0] - x, s.player[2] - z) < 0.34);
        }, { x, z, area, next });
      } finally {
        if (touch) await send('touchEnd'); else await page.keyboard.up('KeyW');
      }
    }
    async function fold(id) {
      const s = await read(), bot = s.enemies.find(e => e.id === id);
      const dx = bot.x - s.player[0], dz = s.player[2] - bot.z;
      await turn(Math.atan2(dx, dz), Math.atan2(bot.y + 0.78 - 1.25, Math.hypot(dx, dz)));
      for (let hp = bot.hp; hp > 0; hp--) {
        await wait(() => window.__game.state.cooldown === 0);
        if (touch) await page.touchscreen.tap(...await page.getByRole('button', { name: 'Fire rubber band' }).boundingBox()
          .then(b => [b.x + b.width / 2, b.y + b.height / 2]));
        else await page.mouse.click(center.x, center.y);
        await wait(({ id, hp }) => window.__game.state.enemies.find(e => e.id === id)?.hp < hp, { id, hp });
      }
    }
    try {
      await page.goto(base + '/games/box-fort/index.html');
      await wait(() => window.__game?.frame > 2);
      assert.equal((await read()).phase, 'ready');
      await photograph('01-safe-spawn');
      if (!touch) {
        await page.keyboard.down('ArrowRight');
        await wait(() => window.__game.state.yaw > 0.15);
        await page.keyboard.up('ArrowRight');
        await page.keyboard.down('ArrowUp');
        await wait(() => window.__game.state.pitch > 0.15);
        await page.keyboard.up('ArrowUp');
        assert.equal((await read()).armed, false);
      } else {
        const before = await read();
        const box = await page.getByRole('button', { name: 'Move forward', exact: true }).boundingBox();
        const forward = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 2 };
        await send('touchStart', [forward, { ...center, id: 1 }]);
        await send('touchMove', [forward, { x: center.x + 49, y: center.y - 43, id: 1 }]);
        await wait(({ z }) => window.__game.state.player[2] < z - 0.2, { z: before.player[2] });
        await send('touchCancel');
        const canceled = await read();
        await page.waitForTimeout(350);
        const after = await read();
        assert(Math.abs(after.yaw - before.yaw) > 0.2 && Math.abs(after.pitch - before.pitch) > 0.2);
        assert.equal(after.fired, 0, 'drag aim must not fire');
        assert.deepEqual(after.player, canceled.player, 'canceled touch cannot stay held');
      }
      await tap('Start patrol');
      if (!touch) {
        await page.evaluate(() => {
          const canvas = document.querySelector('#stage');
          canvas.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
          canvas.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', bubbles: true }));
        });
        await wait(() => window.__game.state.fired === 1);
      }
      await moveTo(0, 0.3);
      if (!touch) {
        await page.locator('#danger').getByText(/Wind-up/).waitFor({ state: 'visible' });
        await photograph('02-windup');
        await page.getByRole('heading', { name: 'Out of stickers' }).waitFor({ state: 'visible', timeout: 90000 });
        const defeated = await read();
        assert.equal(defeated.phase, 'defeat');
        assert.equal(defeated.health, 0);
        await photograph('03-defeat');
        await tap('Retry checkpoint');
        const recovered = await read();
        assert.deepEqual([recovered.area, recovered.health, recovered.ammo, recovered.reload, recovered.armed, recovered.player[2]],
          [0, 3, 5, 0, false, 3]);
        await photograph('04-retry');
        await moveTo(0, 0.3);
      }
      await fold(0);
      await photograph('05-gate-cleared');
      await moveTo(0, -6.7, { next: true });
      assert.equal((await read()).area, 1);
      assert.deepEqual(await page.evaluate(() => {
        const { best, completed } = Arcade.state('box-fort');
        return [best, completed];
      }), [500, false], 'clearing the Gate must update the record before winning');
      if (!touch) {
        const original = await page.evaluate(() => {
          const original = Arcade.player().id;
          Arcade.setPlayerId('BOXFORTTESTALT01');
          return original;
        });
        await page.reload();
        await wait(() => window.__game?.frame > 2);
        assert.equal((await read()).area, 0, 'switching profile must not inherit the Tunnel checkpoint');
        await page.getByRole('button', { name: 'Restart', exact: true }).click();
        await page.evaluate(id => Arcade.setPlayerId(id), original);
        await page.reload();
        await wait(() => window.__game?.frame > 2);
        await tap('Resume at Tunnel');
      }
      await photograph('06-tunnel-spawn');
      await moveTo(2.5, -10.2);
      await moveTo(2.5, -13.35);
      await fold(2);
      await photograph('07-tunnel-flank');
      await moveTo(0, -17.7, { next: true });
      assert.equal((await read()).area, 2);
      await wait(() => {
        const { nodes, base } = window.__game;
        return nodes.get('zone-2').scale[0] < 0.001 &&
          nodes.get('tin-lid').translation.every((v, i) => v === base.get('tin-lid').translation[i]);
      });
      await photograph('08-tower-spawn');
      await moveTo(2.55, -21.1);
      await moveTo(2.55, -22.25);
      await fold(5);
      await moveTo(2.55, -24.1);
      await fold(4);
      await wait(() => {
        const { nodes, base } = window.__game;
        const [x, y, z] = nodes.get('tin-lid').translation;
        const [closedX, closedY, closedZ] = base.get('tin-lid').translation;
        return nodes.get('zone-2').scale.every((v, i) => v === base.get('zone-2').scale[i]) &&
          x === closedX && y > closedY && z < closedZ;
      });
      await photograph('09-tower-cleared');
      await moveTo(3.75, -23.3);
      const [tinX, , tinZ] = await page.evaluate(() => window.__game.point('biscuit-tin'));
      await moveTo(tinX, tinZ, { next: true });
      await page.getByRole('heading', { name: 'Biscuits secured!' }).waitFor();
      assert.equal((await read()).phase, 'won');
      await photograph('10-victory');
      await tap('Play again');
      const replay = await read();
      assert.deepEqual([replay.area, replay.phase, replay.health, replay.ammo], [0, 'ready', 3, 5]);
      if (!touch) {
        await page.evaluate(() => localStorage.setItem('fable-arcade.box-fort.checkpoint.' + Arcade.player().id, '2'));
        await page.goto(base + '/games/box-fort/index.html?r=1');
        await wait(() => window.__game?.frame > 2);
        assert.equal((await read()).area, 0, 'cabinet Restart must start at the Gate');
        await page.goto(base + '/games/box-fort/index.html');
        await wait(() => window.__game?.frame > 2);
        assert.equal((await read()).area, 0, 'cabinet Restart must remove the old checkpoint');
      }
      assert.deepEqual(errors, []);
      console.log('Box Fort ' + mode + ': full clear and replay' + (touch ? ', independent multitouch and cancel' : ', wind-up, defeat, retry and checkpoint resume'));
    } catch (error) {
      console.error('Box Fort ' + mode + ' state:', await read().catch(() => null));
      await photograph('failure').catch(() => {});
      throw error;
    } finally {
      await context.close();
    }
  }
}
