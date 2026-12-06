import assert from 'node:assert/strict';
import path from 'node:path';
import { CHECKPOINT_KEY, POINTS, RING_RADIUS, checkpoint, insideRing } from './operation.js';

const WAIT = { timeout: 25000 };
const CROSSING_WAIT = { timeout: 60000 };
const wait = (page, predicate, arg) => page.waitForFunction(predicate, arg, WAIT);
const read = page => page.evaluate(() => window.__game.state);
const ready = page => wait(page, () => window.__game?.frame > 0 && document.querySelector('#loading').hidden);

const modelFailures = ['404', 'corrupt GLB', 'mount throw'];

async function failModel(page, url, { name, placement, failure }, { deferDraw = false } = {}) {
  const model = '**/games/breakwater/assets/kit/' + name + '.glb';
  const mountThrow = failure === 'mount throw';
  const forcedError = 'Forced ' + name + ' mount failure';
  let releaseModel;
  const held = new Promise(resolve => { releaseModel = resolve; });
  await page.route(model, async route => {
    if (mountThrow) {
      await held;
      await route.continue();
    } else if (failure === '404') await route.fulfill({ status: 404 });
    else await route.fulfill({ status: 200, contentType: 'model/gltf-binary', body: 'glTF' });
  });
  const response = page.waitForResponse(model, { timeout: 60000 });
  const skipped = page.waitForEvent('console', {
    predicate: message => message.type() === 'warning' && message.text().startsWith('Breakwater asset skipped: ' + name + ' '),
    timeout: 60000,
  });
  const [result, warning] = await Promise.all([response, skipped, (async () => {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      if (deferDraw) {
        await ready(page);
        await page.evaluate(() => {
          const env = window.__game;
          const draw = env.renderer.render;
          window.resumeBreakwaterDraw = () => { env.renderer.render = draw; };
          env.renderer.render = () => {};
        });
      }
      if (!mountThrow) return;
      await ready(page);
      await page.evaluate(({ placement, forcedError }) => {
        const { scene, renderer } = window.__game;
        const replaceParts = renderer.replaceParts;
        renderer.replaceParts = function (...args) {
          const result = replaceParts.apply(this, args);
          if (scene.inspect().assets?.some(asset => asset.node === placement)) {
            this.replaceParts = replaceParts;
            throw Error(forcedError);
          }
          return result;
        };
      }, { placement, forcedError });
    } finally { releaseModel(); }
  })()]);
  assert.equal(result.status(), failure === '404' ? 404 : 200);
  if (mountThrow) assert.ok(warning.text().includes(forcedError));
  else assert.match(warning.text(), failure === '404' ? /glTF fetch failed \(404\)/ : /Invalid GLB version or declared length/);
  await ready(page);
}

export async function checkModelFallback(browser, url, failure) {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await failModel(page, url + '?state=a', { name: 'capture-ring', placement: 'zone-0-kit', failure });
    const otherModels = ['weapon-hands', 'enemy-0-kit'];
    await page.waitForFunction(ids => window.__game.error || ids.every(id => window.__game.nodes.has(id)),
      otherModels, { timeout: 60000 });
    assert.equal(await page.evaluate(() => window.__game.error ?? null), null);
    const frame = await page.evaluate(() => window.__game.frame);
    await wait(page, start => window.__game.frame > start + 1, frame);
    assert.deepEqual(await page.evaluate(() => {
      const { scene, renderer, nodes, error } = window.__game;
      const { assets = [], nodes: [zone] } = scene.inspect({ ids: ['zone-0'] });
      const ringPart = scene.parts.find(part => part.name === 'zone-0');
      return {
        geometry: zone.geometry,
        ringRendered: renderer.partLocations.has(ringPart),
        ringKitMounted: nodes.has('zone-0-kit') || assets.some(asset => asset.node === 'zone-0-kit'),
        fallbackHidden: document.querySelector('#fallback').hidden,
        runtimeError: error ?? null,
      };
    }), { geometry: 'ring', ringRendered: true, ringKitMounted: false, fallbackHidden: true, runtimeError: null });
    const mounted = await page.evaluate(() => window.__game.scene.inspect().assets.map(asset => asset.node));
    for (const id of otherModels) assert.ok(mounted.includes(id), id + ' should still mount');
    assert.deepEqual(errors, []);
  } finally { await page.close(); }
}

async function checkEffectFallback(browser, url) {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await failModel(page, url + '?state=b', { name: 'first-person-carbine', failure: '404' }, { deferDraw: true });
    await page.waitForFunction(() => ['launcher', 'weapon-hands'].every(id => window.__game.nodes.has(id)),
      null, { timeout: 60000 });
    await page.evaluate(() => window.resumeBreakwaterDraw());
    const weapon = () => page.evaluate(() => {
      const { scene, renderer, nodes } = window.__game;
      return {
        carbineMounted: nodes.has('carbine'),
        barrelRendered: renderer.partLocations.has(scene.parts.find(part => part.name === 'weapon-barrel')),
        barrelScale: nodes.get('weapon-barrel').scale[0],
        launcherVisible: nodes.get('launcher').scale[0] > .01,
      };
    });
    const equip = async equipped => {
      const frame = await page.evaluate(value => {
        window.__game.state.equipped = value;
        return window.__game.frame;
      }, equipped);
      await wait(page, start => window.__game.frame > start + 1, frame);
    };
    const procedural = { carbineMounted: false, barrelRendered: true, barrelScale: .15, launcherVisible: false };
    await equip(false);
    assert.deepEqual(await weapon(), procedural);
    await equip(true);
    const launcher = await weapon();
    assert.ok(launcher.launcherVisible && launcher.barrelScale < .01);
    assert.ok(await page.evaluate(() => {
      const { nodes } = window.__game;
      return nodes.get('launcher').translation[1] > nodes.get('weapon-hands').translation[1];
    }), 'the raised launcher leaves room for the support hand below the tube');
    await equip(false);
    assert.deepEqual(await weapon(), procedural);
    assert.deepEqual(await page.evaluate(() => ({
      fallbackHidden: document.querySelector('#fallback').hidden,
      runtimeError: window.__game.error ?? null,
    })), { fallbackHidden: true, runtimeError: null });
    assert.deepEqual(errors, []);
    console.log('Breakwater effect fallback: carbine 404, procedural rifle retained, kit launcher swapped in and out.');
  } finally { await page.close(); }
}

const effectFailures = [
  { name: 'amber-projectile', failure: '404', placement: 'shot-0-amber', pose: 'shot-0-amber-pose', procedural: 'shot-0' },
  { name: 'drifting-smoke', failure: '404', placement: 'smoke-card-0-sprite', pose: 'smoke-card-0', procedural: 'smoke' },
  { name: 'pale-projectile', failure: 'corrupt GLB', placement: 'shot-1-pale', pose: 'shot-1-pale-pose', procedural: 'shot-1' },
  { name: 'bridge-launcher', failure: 'mount throw', placement: 'launcher', pose: 'launcher', procedural: 'weapon-barrel' },
];

async function checkOtherEffectFallback(browser, url, failed) {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await failModel(page, url + '?state=c', failed, { deferDraw: true });
    const others = [
      { placement: 'carbine', pose: 'carbine' },
      ...effectFailures.filter(test => test !== failed),
    ];
    await page.waitForFunction(ids => {
      const { error, nodes } = window.__game;
      return error || ids.every(id => nodes.has(id));
    }, others.map(test => test.placement), { timeout: 60000 });
    const frame = await page.evaluate(equipped => {
      window.resumeBreakwaterDraw();
      const env = window.__game;
      const update = env.update;
      env.update = dt => {
        Object.assign(env.state, {
          equipped,
          smoke: 6.8,
          tracers: [
            { a: [0, 1, -24], b: [0, 1, -27], age: .02 },
            { a: [1, 1, -27], b: [0, 1, -24], age: .02, enemy: true },
          ],
        });
        update(dt);
      };
      return env.frame;
    }, failed.name === 'bridge-launcher');
    await wait(page, start => window.__game.frame > start + 1, frame);
    const observed = await page.evaluate(({ failed, others }) => {
      const { error, nodes, scene, renderer } = window.__game;
      const placements = scene.inspect().assets.map(asset => asset.node);
      const visible = id => nodes.get(id)?.scale[0] > .01;
      return {
        proceduralVisible: visible(failed.procedural),
        proceduralRendered: renderer.partLocations.has(scene.parts.find(part => part.name === failed.procedural)),
        failedMounted: nodes.has(failed.pose) || placements.includes(failed.placement),
        othersMounted: others.every(({ placement }) => placements.includes(placement)),
        othersSwapped: others.every(({ pose, procedural }) => {
          if (pose === 'carbine') return visible(pose) !== (failed.name === 'bridge-launcher');
          if (pose === 'launcher') return !visible(pose);
          return visible(pose) && !visible(procedural);
        }),
        fallbackHidden: document.querySelector('#fallback').hidden,
        runtimeError: error ?? null,
      };
    }, { failed, others });
    assert.deepEqual(observed, {
      proceduralVisible: true, proceduralRendered: true, failedMounted: false,
      othersMounted: true, othersSwapped: true, fallbackHidden: true, runtimeError: null,
    });
    assert.deepEqual(errors, []);
    console.log(`Breakwater effect fallback: ${failed.name} ${failed.failure}, procedural visual retained, other effects mounted and frames advanced.`);
  } finally { await page.close(); }
}

async function checkPracticeReplay(browser, url) {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  const saved = checkpoint(1, 700, ['area-0'], 20);
  try {
    await page.goto(url + '?state=c&auto=1');
    await page.evaluate(([key, value]) => localStorage.setItem(key, JSON.stringify(value)), [CHECKPOINT_KEY, saved]);
    await wait(page, () => window.__game?.done);
    await page.locator('#again').click();
    await ready(page);
    assert.equal((await read(page)).area, 2);
    assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), CHECKPOINT_KEY), saved);
    await page.goto(url);
    await ready(page);
    assert.equal((await read(page)).area, 1, 'replaying practice leaves the campaign checkpoint intact');
  } finally { await page.close(); }
}

async function checkCabinetRestart(browser, base) {
  const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
  const saved = checkpoint(1, 700, ['area-0'], 20);
  try {
    await page.goto(base);
    await page.evaluate(([key, value]) => localStorage.setItem(key, JSON.stringify(value)), [CHECKPOINT_KEY, saved]);
    await page.locator('[data-play="breakwater"]').click();
    await wait(page, () => document.querySelector('#gameFrame').contentWindow.__game?.state.area === 1);
    await page.locator('#gameRestart').click();
    await wait(page, () => document.querySelector('#gameFrame').contentWindow.__game?.state.area === 0);
    assert.equal(await page.evaluate(key => localStorage.getItem(key), CHECKPOINT_KEY), null);
  } finally { await page.close(); }
}

async function checkLandscape(browser, base, url, shots) {
  for (const viewport of [{ width: 568, height: 320 }, { width: 667, height: 375 }]) {
    for (const cabinet of [false, true]) {
      const name = `${viewport.width}x${viewport.height}-${cabinet ? 'cabinet' : 'game'}`;
      const page = await browser.newPage({ viewport, isMobile: true, hasTouch: true });
      try {
        let game = page.mainFrame();
        if (cabinet) {
          await page.goto(base);
          await page.evaluate(([key, saved]) => localStorage.setItem(key, JSON.stringify(saved)),
            [CHECKPOINT_KEY, checkpoint(1, 500, ['area-0'], 0)]);
          await page.locator('[data-play="breakwater"]').click();
          game = await (await page.locator('#gameFrame').elementHandle()).contentFrame();
        } else await page.goto(url + '?state=b');
        await ready(game);
        await game.getByRole('button', { name: 'Fire', exact: true }).tap();
        const overlaps = await wait(game, () => {
          if (document.querySelector('#warning').hidden) return;
          const selectors = ['.objective', '#warning', '.crosshair', '.touch-pad', '.touch-fire', '.instrument-panel'];
          const boxes = selectors.map(selector => document.querySelector(selector).getBoundingClientRect());
          const intersects = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
          return boxes.flatMap((a, i) => boxes.flatMap((b, j) =>
            j > i && intersects(a, b) ? [`${selectors[i]} overlaps ${selectors[j]}`] : []));
        }).then(handle => handle.jsonValue());
        assert.deepEqual(overlaps, [], name);
        await page.screenshot({ path: path.join(shots, `breakwater-${name}-incoming.png`) });
      } finally { await page.close(); }
    }
  }
}

function drive(page, touch) {
  const send = (type, points) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  const press = async (button, key, force = false) => {
    if (!touch) {
      await page.keyboard.press(key);
      return;
    }
    const b = await page.locator(button).boundingBox();
    assert.ok(b, button + ' is visible');
    assert.ok(force || await page.locator(button).getAttribute('aria-disabled') !== 'true', button + ' is available');
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  };
  return {
    press,
    async forward(z) {
      if ((await read(page)).player[2] <= z) return;
      if (touch) {
        const b = await page.getByRole('button', { name: 'Move forward' }).boundingBox();
        await send('touchStart', [{ x: b.x + b.width / 2, y: b.y + b.height / 2 }]);
      } else await page.keyboard.down('KeyW');
      try { await wait(page, z => window.__game.state.player[2] <= z, z); }
      finally {
        if (touch) await send('touchEnd', []);
        else await page.keyboard.up('KeyW');
      }
    },
    async aim(yaw, pitch) {
      const { yaw: currentYaw, pitch: currentPitch } = await read(page);
      let dx = (yaw - currentYaw) / (touch ? 0.006 : 0.003), dy = (currentPitch - pitch) / (touch ? 0.006 : 0.003);
      while (Math.abs(dx) > 0.6 || Math.abs(dy) > 0.6) {
        const center = { x: Math.round(page.viewportSize().width / 2), y: Math.round(page.viewportSize().height / 2) };
        const width = Math.max(1, Math.abs(dx) / (center.x - 20), Math.abs(dy) / 115);
        const x = Math.round(dx / width), y = Math.round(dy / width);
        if (touch) {
          await send('touchStart', [center]);
          await send('touchMove', [{ x: center.x + x, y: center.y + y }]);
          await send('touchEnd', []);
        } else {
          const { yaw, pitch } = await read(page);
          await page.mouse.move(center.x, center.y);
          await page.mouse.down({ button: 'right' });
          await page.mouse.move(center.x + x, center.y + y);
          await wait(page, ([oldYaw, oldPitch]) => {
            const s = window.__game.state;
            return Math.abs(s.yaw - oldYaw) > 0.001 || Math.abs(s.pitch - oldPitch) > 0.001;
          }, [yaw, pitch]);
          await page.mouse.up({ button: 'right' });
        }
        dx -= x; dy -= y;
      }
      await wait(page, ([yaw, pitch]) => Math.abs(window.__game.state.yaw - yaw) < 0.018
        && Math.abs(window.__game.state.pitch - pitch) < 0.018, [yaw, pitch]);
    },
    async fire(hold = false) {
      await wait(page, () => !window.__game.state.cooldown && !window.__game.state.reload);
      const { fired } = await read(page);
      const firedOnce = () => wait(page, count => window.__game.state.fired > count, fired);
      if (hold) {
        const b = await page.locator('#fire').boundingBox();
        await send('touchStart', [{ x: b.x + b.width / 2, y: b.y + b.height / 2 }]);
        try {
          await firedOnce();
          const { time } = await read(page);
          await wait(page, start => window.__game.state.time - start >= 0.5, time);
        } finally { await send('touchEnd', []); }
      } else {
        await press('#fire', 'Space');
        await firedOnce();
      }
      assert.equal((await read(page)).fired, fired + 1, 'one press fires one shot');
    },
  };
}

async function clearGuards(page, input, { resetAim = true } = {}) {
  const { enemies, player, area } = await read(page);
  for (const guard of enemies.filter(n => n.area === area && n.hp > 0)) {
    const dx = guard.origin[0] - player[0], dz = guard.origin[2] - player[2];
    await input.aim(Math.atan2(dx, -dz), Math.atan2(0.93 - 1.25, Math.hypot(dx, dz)));
    await input.fire();
    await input.fire();
    assert.equal((await read(page)).enemies[guard.id].hp, 0);
  }
  if (resetAim) await input.aim(0, 0);
}

async function clearAndCapture(page, input, area) {
  await clearGuards(page, input, { resetAim: false });
  const state = await read(page);
  if (state.area === area && !insideRing(state)) {
    await input.aim(0, 0);
    await input.forward(POINTS[area].ring);
  }
  await wait(page, area => window.__game.state.area === area + 1, area);
}

export async function playBreakwater(browser, base, shots, record = false) {
  const errors = [];
  const url = base + '/games/breakwater/index.html';
  for (const failure of modelFailures) {
    try { await checkModelFallback(browser, url, failure); }
    catch (error) { errors.push(failure + ' asset fallback: ' + error.message); }
  }
  try { await checkEffectFallback(browser, url); }
  catch (error) { errors.push('carbine asset fallback: ' + error.message); }
  for (const test of effectFailures) {
    try { await checkOtherEffectFallback(browser, url, test); }
    catch (error) { errors.push(test.name + ' ' + test.failure + ' asset fallback: ' + error.message); }
  }
  for (const mobile of [false, true]) {
    const mode = mobile ? 'touch' : 'desktop';
    const viewport = mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 };
    const context = await browser.newContext({
      viewport, isMobile: mobile, hasTouch: mobile,
      recordVideo: record ? { dir: shots, size: viewport } : undefined,
    });
    const page = await context.newPage();
    const touch = mobile ? await context.newCDPSession(page) : null;
    page.on('pageerror', error => errors.push(mode + ': ' + error.message));
    const input = drive(page, touch);
    const shot = (name) => page.screenshot({ path: path.join(shots, mode + '-' + name + '.png') });
    let step = 'start';
    try {
      await page.goto(url);
      await ready(page);
      const squadPositions = await page.evaluate(() => {
        const e = window.__game;
        const rearWall = e.base.get('back-wall');
        return { rearFace: rearWall.translation[2] - rearWall.scale[2] / 2,
          rows: Array.from({ length: 6 }, (_, i) => e.point('squad-' + i)[2]) };
      });
      assert.ok(squadPositions.rows.every(z => z < squadPositions.rearFace), 'all squad members spawn inside the rear wall');
      assert.equal(new Set(squadPositions.rows).size, 2, 'the squad spawns in two separate rows');
      assert.equal(await page.locator('#launcher').getAttribute('aria-disabled'), 'true');
      await input.press('#launcher', 'Digit2', true);
      await wait(page, () => document.querySelector('#event').textContent.includes('unlocks at B'));
      if (record) await shot('after');
      assert.equal(await page.locator('#smoke-button').getAttribute('aria-disabled'), 'true');
      await input.press('#smoke-button', 'KeyG', true);
      await wait(page, () => document.querySelector('#event').textContent.includes('reserved for C'));
      step = 'market';
      await input.forward(-1.9);
      await clearAndCapture(page, input, 0);
      if (record) await shot('point-b');
      if (!mobile) {
        step = 'resume';
        await page.reload();
        await ready(page);
        assert.equal((await read(page)).area, 1);
        assert.match(await page.locator('#event').textContent(), /Checkpoint resumed/);
        step = 'guide pause';
        await page.keyboard.press('KeyW');
        await page.locator('#briefing').click();
        const paused = await page.evaluate(() => ({ frame: window.__game.frame, elapsed: window.__game.elapsed }));
        await wait(page, frame => window.__game.frame > frame + 2, paused.frame);
        assert.equal(await page.evaluate(() => window.__game.elapsed), paused.elapsed, 'the guide does not use up play time');
        await page.keyboard.press('Escape');
        await wait(page, elapsed => window.__game.elapsed > elapsed, paused.elapsed);
      }
      step = 'bridge rifle gate';
      await input.fire(mobile);
      assert.equal((await read(page)).vehicleHp, 2, 'rifle does not damage armour');
      step = 'bridge launcher';
      await input.forward(-10.65);
      if (mobile) await input.press('#launcher', 'Digit2');
      else {
        const launcher = page.locator('#launcher');
        await launcher.focus();
        await page.keyboard.press('Space');
        assert.equal(await page.locator('#launcher:focus').count(), 1, 'keyboard activation retains tool focus');
        assert.equal((await read(page)).equipped, true);
        await launcher.click();
        await launcher.click();
        assert.equal(await page.locator('#stage:focus').count(), 1, 'pointer activation returns focus to the stage');
      }
      await wait(page, () => window.__game.state.equipped);
      await input.fire();
      assert.equal((await read(page)).vehicleHp, 1);
      await input.fire();
      assert.equal((await read(page)).vehicleHp, 0);
      step = 'bridge guards and capture';
      const bridgeRing = POINTS[1].ring;
      await input.forward(bridgeRing + RING_RADIUS + 0.5);
      await clearAndCapture(page, input, 1);
      const yard = await read(page);
      assert.deepEqual([yard.player, yard.yaw, yard.pitch], [[0, 0, POINTS[2].start], 0, 0],
        'capturing the bridge resets position and aim at the yard spawn');
      if (record) await shot('point-c');
      step = 'yard';
      await input.forward(-24.1);
      await clearGuards(page, input);
      await input.press('#smoke-button', 'KeyG');
      await wait(page, () => window.__game.state.smoke > 0);
      await input.forward(-25.45);
      await page.waitForFunction(() => window.__game.state.squad > 1.15, null, CROSSING_WAIT);
      if (record) await shot('squad-crossing');
      await page.waitForFunction(() => window.__game.done, null, CROSSING_WAIT);
      assert.equal(await page.locator('#debrief li').count(), 3);
      assert.equal(await page.locator('#again:focus').count(), 1);
      assert.equal(await page.evaluate(() => localStorage.getItem('fable-arcade.breakwater.checkpoint.v1')), null);
      if (record) await shot('debrief');
    } catch (error) {
      const state = await page.evaluate(() => {
        const s = window.__game?.state;
        return s && { player: s.player, yaw: s.yaw, pitch: s.pitch, health: s.health, fired: s.fired,
          guards: s.enemies.map(enemy => enemy.hp), defeats: s.defeats, time: s.time, event: document.querySelector('#event').textContent };
      }).catch(() => null);
      errors.push(mode + ' ' + step + ': ' + error.message + '\n' + JSON.stringify(state));
      await shot('error').catch(() => {});
    } finally {
      await context.close();
      if (record) {
        await page.video().saveAs(path.join(shots, mode + '-playthrough.webm'));
        await page.video().delete();
      }
    }
  }
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  try {
    await page.goto(url + '?state=b&kit=low');
    await ready(page);
    const input = drive(page, null);
    assert.equal((await read(page)).health, 18);
    assert.equal((await read(page)).ammo, 1);
    await input.forward(-10.65);
    await input.press('#launcher', 'Digit2');
    await input.fire();
    assert.equal((await read(page)).vehicleHp, 1);
    await input.press('#launcher', 'Digit2');
    await input.fire();
    assert.equal((await read(page)).ammo, 0);
    await input.press('#reload', 'KeyR');
    await wait(page, () => document.querySelector('#ammo').textContent.includes('Reloading'));
    await page.getByRole('button', { name: 'Retry point' }).waitFor(WAIT);
    const state = await read(page);
    assert.equal(state.area, 1);
    assert.equal(state.health, 100);
    assert.equal(state.ammo, 12);
    assert.equal(state.vehicleHp, 2);
    assert.equal(state.launcher, false);
    await page.getByRole('button', { name: 'Retry point' }).click();
    await wait(page, () => document.activeElement.id === 'stage');
  } catch (error) {
    errors.push('low-kit vehicle retry: ' + error.message);
  } finally { await page.close(); }
  try { await checkPracticeReplay(browser, url); }
  catch (error) { errors.push('practice replay: ' + error.message); }
  try { await checkCabinetRestart(browser, base); }
  catch (error) { errors.push('cabinet restart: ' + error.message); }
  try { await checkLandscape(browser, base, url, shots); }
  catch (error) { errors.push('short landscape: ' + error.message); }
  return { id: 'breakwater-operation', errors, completed: !errors.length };
}
