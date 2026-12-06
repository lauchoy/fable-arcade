import assert from 'node:assert/strict';
import { STATIONS, targetAim } from './range.js';

async function checkPinballAssets(page) {
  const shots = await page.evaluate(() => {
    const e = window.__game;
    return e.recipe.nodes.filter(n => n.id.startsWith('shot-')).map(n => ({
      id: n.id,
      asset: n.asset?.id,
      hidden: n.visible === false && e.nodes.get(n.id).scale.every(value => value < 0.001),
      mounted: e.scene.parts.some(part => part.name.startsWith(n.id + '/'))
    }));
  });
  assert(shots.length > 0, 'projectiles are authored');
  for (const shot of shots) {
    assert(shot.asset && shot.hidden && shot.mounted, `${shot.id} mounts as a hidden GLB projectile`);
  }

  const otherPlacements = await page.evaluate(() => window.__game.recipe.nodes
    .filter(node => node.asset && !node.id.startsWith('shot-')).map(node => node.id));
  for (const [mode, response] of [
    ['missing', { status: 404 }],
    ['corrupt', { status: 200, contentType: 'model/gltf-binary', body: 'glTF' }]
  ]) {
    const fallback = await page.context().browser().newPage();
    try {
      await fallback.route('**/models/Pinball.glb', route => route.fulfill(response));
      await Promise.all([
        fallback.waitForEvent('console', {
          predicate: msg => msg.type() === 'warning' && msg.text().includes('using primitives for Pinball'),
          timeout: 30000,
        }),
        fallback.goto(new URL('?state=area1&t=0', page.url()).href)
      ]);
      await fallback.waitForFunction(() => window.__game?.frame > 0);
      assert(await fallback.evaluate(ids => {
        const e = window.__game;
        const shot = e.nodes.get('shot-0');
        return !e.error && shot.geometry && shot.material && !shot.asset
          && e.scene.parts.some(part => part.name === 'shot-0')
          && e.nodes.get('floor').asset && e.scene.parts.some(part => part.name.startsWith('floor/'))
          && ids.every(id => e.nodes.get(id).asset && e.scene.parts.some(part => part.name.startsWith(id + '/')));
      }, otherPlacements), `a ${mode} Pinball GLB keeps the primitive shot and leaves other GLBs mounted`);
      const frame = await fallback.evaluate(() => window.__game.frame);
      await fallback.waitForFunction(frame => !window.__game.error && window.__game.frame > frame, frame);
    } finally {
      await fallback.close();
    }
  }
}

export async function playPinball(page, { touch = false, capture = async () => {} } = {}) {
  const session = touch ? await page.context().newCDPSession(page) : null;
  const dispatch = (type, touchPoints = []) => session.send('Input.dispatchTouchEvent', { type, touchPoints });
  const wait = fn => page.waitForFunction(fn, null, { timeout: 22000 });
  const record = () => page.evaluate(() => Arcade.state('under-the-glass'));
  const activate = async selector => {
    const button = page.locator(selector);
    if (touch) await button.tap();
    else { await button.focus(); await page.keyboard.press('Space'); }
  };
  const aim = async (yaw, pitch) => {
    const [nowYaw, nowPitch] = await page.evaluate(() => [window.__game.state.yaw, window.__game.state.pitch]);
    const { width, height } = page.viewportSize();
    const x = (yaw - nowYaw) / 0.004, y = (nowPitch - pitch) / 0.004;
    if (Math.hypot(x, y) < 1) return;
    const a = { x: width / 2 - x / 2, y: height / 2 - y / 2 };
    const b = { x: width / 2 + x / 2, y: height / 2 + y / 2 };
    if (touch) {
      await dispatch('touchStart', [a]);
      await dispatch('touchMove', [b]);
      await dispatch('touchEnd');
    } else {
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, { steps: 4 });
      await page.mouse.up();
    }
    const actual = await page.evaluate(() => [window.__game.state.yaw, window.__game.state.pitch]);
    assert(Math.abs(actual[0] - yaw) < 0.035 && Math.abs(actual[1] - pitch) < 0.035, 'drag changes both aim axes');
  };
  const chargeStart = async () => {
    await wait(() => !window.__game.state.shot && !window.__game.state.cooldown);
    if (touch) {
      const box = await page.locator('#charge-button').boundingBox();
      await dispatch('touchStart', [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }]);
    } else {
      await page.locator('#stage').focus();
      await page.keyboard.down('Space');
    }
  };
  const chargeEnd = () => touch ? dispatch('touchEnd') : page.keyboard.up('Space');
  const fire = async ({ power = 0.74, label, timed = false } = {}) => {
    const before = await page.evaluate(() => {
      const { fired, yaw, pitch } = window.__game.state;
      return { fired, yaw, pitch };
    });
    await chargeStart();
    await page.waitForFunction(value => window.__game.state.charge >= value, power);
    assert.equal(await page.evaluate(() => window.__game.state.fired), before.fired, 'charging never fires before release');
    assert(Number(await page.locator('#charge-meter').getAttribute('value')) >= Math.floor(power * 100));
    if (label) await capture(label);
    if (timed) await wait(() => window.__game.state.time % 4 < 0.92
      && document.querySelector('#bumper-state').textContent === 'OPEN · Release now');
    await chargeEnd();
    if (label) await wait(() => {
      const e = window.__game;
      return e.state.shot && e.scene.parts.some(part => part.name.startsWith('shot-0/')
        && Math.hypot(...part.matrix.slice(0, 3)) > 0.01);
    });
    await page.waitForFunction(fired => window.__game.state.fired === fired + 1 && !window.__game.state.shot, before.fired);
    assert.deepEqual(await page.evaluate(() => [window.__game.state.yaw, window.__game.state.pitch]), [before.yaw, before.pitch]);
  };

  try {
    if (!touch) await checkPinballAssets(page);
    await capture('start');
    const before = await record();
    await aim(0.1, 0.36);
    assert.equal(await page.evaluate(() => window.__game.state.fired), 0, 'drag never fires a shot');
    if (touch) {
      const box = await page.locator('#charge-button').boundingBox();
      const held = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 0 };
      await page.mouse.move(held.x, held.y);
      await page.mouse.down({ button: 'right' });
      await page.mouse.move(held.x - 80, held.y - 50);
      await page.mouse.up({ button: 'right' });
      assert.equal(await page.evaluate(() => window.__game.state.charge), 0, 'right drag on Charge does not charge');
      await dispatch('touchStart', [held]);
      await wait(() => window.__game.state.charge > 0.15);
      await dispatch('touchStart', [held, { x: 150, y: 300, id: 1 }]);
      await dispatch('touchMove', [held, { x: 185, y: 290, id: 1 }]);
      await wait(() => window.__game.state.yaw > 0.2 && window.__game.state.charge > 0);
      await dispatch('touchCancel');
      await wait(() => window.__game.state.charge === 0);
      assert.equal(await page.evaluate(() => window.__game.state.fired), 0, 'cancel never fires a shot');
    }
    for (let attempt = 0; attempt < (touch ? 1 : 2); attempt++) {
      if (attempt) await aim(0.1, 0.36);
      for (let credit = 0; credit < 3; credit++) await fire({ power: 0.2 });
      await page.getByRole('dialog', { name: 'Ball drained' }).waitFor();
      assert.equal(await page.locator('#again:focus').count(), 1);
      assert.deepEqual(await record(), before, 'death and retry leave the arcade record unchanged');
      if (!attempt) await capture('loss');
      await activate('#again');
      await wait(() => {
        const s = window.__game.state;
        return s.credits === 3 && s.yaw === 0 && s.player[2] === 3 && s.drops.size === 0;
      });
      assert.equal(await page.locator('#stage:focus').count(), 1);
    }

    for (let area = 0; area < STATIONS.length; area++) {
      for (const [i, target] of STATIONS[area].targets.entries()) {
        const pose = await page.evaluate(() => ({ player: window.__game.state.player }));
        const { yaw, pitch } = targetAim(pose, target);
        await aim(yaw, pitch);
        if (area === 1 && i === 0) {
          await wait(() => document.querySelector('#aim-guide').dataset.aim === 'bounce');
          assert(await page.locator('#aim-path').evaluate(path => {
            const end = path.getPointAtLength(path.getTotalLength());
            return end.x > 0 && end.x < innerWidth && end.y > 0 && end.y < innerHeight;
          }), 'the intended bank path ends inside the viewport');
          await capture('bank');
        }
        if (area === 2) await capture('bumper');
        await fire({ label: area === 0 && i === 0 ? 'charge' : null, timed: area === 2 });
        assert.equal(await page.evaluate(() => window.__game.state.drops.size), i + 1);
      }
      await activate('#walk-ring');
      if (area < 2) {
        await page.waitForFunction(next => window.__game.state.area === next, area + 1);
        if (area === 0 && !touch) {
          assert.equal((await record()).best, before.best, 'checkpoints do not post an incomplete score');
          await page.reload();
          await wait(() => window.__game?.frame > 2 && window.__game.state.area === 1);
          assert.match(await page.locator('#feedback').textContent(), /resumed/);
        }
      }
    }
    await page.getByRole('dialog', { name: 'Table cleared' }).waitFor();
    const final = await record();
    assert.equal(final.completed, true);
    assert.deepEqual(final.checkpoints, ['area-0', 'area-1', 'area-2']);
    assert.equal(final.best, touch ? 1800 : 1500);
    assert.equal(final.stars, touch ? 2 : 1);
    assert.equal(final.plays, before.plays + Number(!touch), 'retry never adds a play');
    await capture('finish');
  } finally {
    await session?.detach();
  }
}

export async function checkPinballVariants(page, url) {
  const open = async query => {
    await page.goto(url + query);
    await page.waitForFunction(() => window.__game?.frame > 2);
  };
  await page.setViewportSize({ width: 667, height: 375 });
  await open('?state=area3');
  assert.equal(await page.evaluate(() => window.__game.state.area), 2);
  const dock = await page.locator('.dock').boundingBox();
  assert(dock.x + dock.width < 667 / 2, 'the landscape dock leaves the aiming area clear');
  await page.keyboard.down('Space');
  try {
    await page.waitForFunction(() => {
      const s = window.__game.state;
      if (!(s.charge > 0 && s.charge < 0.17
        && document.querySelector('#bumper-state').textContent === 'OPEN · Check aim and power')) return false;
      document.activeElement.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', bubbles: true }));
      return true;
    });
  } finally {
    await page.keyboard.up('Space');
  }
  await page.waitForFunction(() => {
    const s = window.__game.state;
    return s.fired === 1 && s.drains === 1 && !s.shot && !s.cooldown;
  });
  await page.keyboard.down('Space');
  try {
    await page.waitForFunction(() => document.querySelector('#bumper-state').textContent === 'OPEN · Release now'
      && window.__game.state.time % 4 < 0.92);
  } finally {
    await page.keyboard.up('Space');
  }
  await page.locator('#walk-ring').click();
  await page.getByRole('dialog', { name: 'Table cleared' }).waitFor();
  assert.equal(await page.evaluate(() => Arcade.state('under-the-glass')), null,
    'a preview clear does not record a play, checkpoint, score, stars or completion');
  await open('?state=area2');
  assert.equal(await page.evaluate(() => window.__game.state.area), 1);
  for (const [view, fov] of [['wide', 55], ['vehicle', 45], ['soldier', 40]]) {
    await open('?t=4.2&view=' + view);
    assert.equal(await page.evaluate(() => window.__game.camera.fov), fov);
  }
  const seedCheckpoint = () => page.evaluate(() => localStorage.setItem(
    'fable-arcade.pinball.checkpoint.' + Arcade.player().id,
    JSON.stringify({ v: 1, area: 1, drains: 0, seconds: 8 })
  ));
  await seedCheckpoint();
  for (const query of ['?state=area3&r=1', '?view=wide']) {
    await open(query);
    await page.locator('#restart').click();
    await page.waitForFunction(() => window.__game?.frame > 2);
    await open('');
    assert.equal(await page.evaluate(() => window.__game.state.area), 1, 'a preview restart preserves the normal checkpoint');
  }
  await open('');
  assert.equal(await page.evaluate(() => window.__game.state.area), 1, 'a normal reload resumes progress');
  await open('?r=' + Date.now());
  assert.equal(await page.evaluate(() => window.__game.state.area), 0, 'the host restart starts a new run');
  assert.equal(new URL(page.url()).searchParams.has('r'), false, 'restart is consumed once');
  await seedCheckpoint();
  await page.reload();
  await page.waitForFunction(() => window.__game?.frame > 2);
  assert.equal(await page.evaluate(() => window.__game.state.area), 1, 'reload after restart can resume a new checkpoint');
}
