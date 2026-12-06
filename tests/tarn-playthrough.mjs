import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from 'playwright';

export async function tarnPlaythrough(browser, base, shots, touch) {
  const mode = touch ? 'touch' : 'desktop';
  const result = { id: 'tarn-' + mode, completed: false, errors: [] };
  const record = process.env.E2E_TARN_RECORD === '1';
  const viewport = touch ? { width: 390, height: 844 } : { width: 1280, height: 800 };
  const ctx = await browser.newContext({
    viewport, hasTouch: touch, isMobile: touch,
    reducedMotion: touch ? 'reduce' : 'no-preference',
    recordVideo: record ? { dir: shots, size: viewport } : undefined,
  });
  const page = await ctx.newPage();
  let releaseSpike, releaseOther;
  const spikeGate = new Promise(resolve => { releaseSpike = resolve; });
  const otherGate = new Promise(resolve => { releaseOther = resolve; });
  if (!touch) await page.route('**/games/tarn/assets/*.glb', async route => {
    const url = new URL(route.request().url());
    await (url.pathname.endsWith('/spike.glb') ? spikeGate : otherGate);
    if (url.pathname.endsWith('/coil.glb')) await route.fulfill({ status: 404, body: '' });
    else await route.continue();
  });
  page.on('pageerror', error => result.errors.push(error.message));
  const nameButton = name => page.getByRole('button', { name, exact: true });
  const press = async name => touch ? nameButton(name).tap() : nameButton(name).press('Space');
  const strength = page.getByRole('slider', { name: 'Magnet strength' });
  const active = () => page.evaluate(() => document.activeElement.id);
  const status = () => page.locator('#status').textContent();
  const progress = () => page.evaluate(() => document.querySelector('#hold-meter').value);
  const expectText = async (selector, text) => page.waitForFunction(([selector, text]) =>
    document.querySelector(selector)?.textContent.includes(text), [selector, text]);
  const shot = async name => {
    if (!record) return;
    await page.screenshot({ path: path.join(shots, 'tarn-' + mode + '-' + name + '.png'), fullPage: true });
    await page.waitForTimeout(570);
  };
  async function setStrength(value) {
    await strength.scrollIntoViewIfNeeded();
    const box = await strength.boundingBox();
    const x = box.x + 8 + (box.width - 16) * value, y = box.y + box.height / 2;
    if (touch) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
    assert.equal(Number(await strength.inputValue()), value, 'native slider reaches the chosen value');
  }
  try {
    if (!touch) {
      await page.addInitScript(() => {
        window.tarnOscillators = 0;
        window.tarnNoteDelays = [];
        const createOscillator = AudioContext.prototype.createOscillator;
        const start = OscillatorNode.prototype.start;
        const connect = GainNode.prototype.connect;
        AudioContext.prototype.createOscillator = function () {
          window.tarnOscillators++;
          return createOscillator.call(this);
        };
        OscillatorNode.prototype.start = function (when) {
          window.tarnNoteDelays.push(when - this.context.currentTime);
          return start.call(this, when);
        };
        GainNode.prototype.connect = function (destination, ...args) {
          if (destination instanceof AudioDestinationNode) window.tarnMasterGain = this.gain;
          return connect.call(this, destination, ...args);
        };
      });
    }
    await page.goto(base + '/games/tarn/index.html');
    await page.waitForFunction(() => window.__game?.frame > 2);
    assert.equal(await active(), 'start');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width);
    if (!touch) {
      await page.keyboard.press('Tab');
      await page.waitForFunction(() => window.__game.started);
      const frame = await page.evaluate(() => window.__game.frame);
      await page.waitForFunction(frame => window.__game.frame > frame, frame);
      assert.equal(await page.evaluate(() => window.__game.elapsed), 0, 'tabbing through setup does not count toward stars');
    }
    await shot('01-start');
    await press('Start calibration');
    if (!touch) await page.waitForFunction(() => window.__game.elapsed > 0);
    assert.equal(await active(), 'strength');
    assert.match(await page.locator('#field-goal').textContent(), /0\.28–0\.32/);
    assert.equal(await page.locator('#strength-rail').evaluate(el => el.style.getPropertyValue('--band-start')), '28%');
    if (!touch) {
      await strength.press('ArrowUp');
      assert.equal(await strength.inputValue(), '0.16', 'native slider keys work');
      const scales = () => page.evaluate(() => [...window.__game.nodes.values()]
        .filter(n => n.id.startsWith('spike-')).map(n => n.scale));
      const before = await scales();
      assert.equal(await page.evaluate(() => window.__game.assets.size), 0, '3D frames and controls work before any GLB arrives');
      releaseSpike();
      await page.waitForFunction(() => window.__game.scene.parts.some(p => p.name === 'spike-0/0'));
      assert.equal(await page.evaluate(() => window.__game.assets.size), 1, 'one model swaps in while peers are pending');
      assert.deepEqual(await scales(), before, 'late swap preserves the active field');
      releaseOther();
      await page.evaluate(() => window.__game.assetsReady);
      assert.deepEqual(await page.evaluate(() => {
        const { assets, scene } = window.__game;
        const names = scene.parts.map(p => p.name);
        return [assets.size, names.filter(name => /^coil-\d+$/.test(name)).length, names.includes('coil-0/0')];
      }), [9, 5, false], 'a missing coil leaves all five procedural rings while other GLBs load');
      await setStrength(0.28);
      await page.waitForFunction(() => document.querySelector('#hold-meter').value > 0);
      await strength.press('ArrowLeft');
      assert.match(await status(), /Hold released/);
      assert.equal(await progress(), 0);
    }
    await setStrength(0.30);
    await expectText('#status', 'Mark locked');
    assert.equal(await active(), 'next-field');
    await shot('02-strength-lock');
    await press('Next mark');
    await setStrength(0.60);
    await press('Map the field');

    assert.match(await page.locator('#field-goal').textContent(), /top right/);
    const corner = nameButton('Top right, target');
    const size = await corner.boundingBox();
    assert(size.width >= 44 && size.height >= 44, 'position cells are usable touch targets');
    await setStrength(0.85);
    assert.match(await status(), /Move the magnet to top right/);
    assert.equal(await progress(), 0, 'strength alone does not start a position lock');
    await shot('03-field-map');
    if (touch) await corner.tap();
    else {
      await nameButton('Center').press('ArrowUp');
      await nameButton('Top').press('ArrowRight');
    }
    assert.equal(await corner.getAttribute('aria-pressed'), 'true');
    await press('Next mark');
    if (!touch) {
      const stage = page.locator('#stage');
      const assertStageFits = async () => {
        const frame = await page.evaluate(() => window.__game.frame);
        await page.waitForFunction(frame => {
          const { canvas, renderer, w, h, frame: now } = window.__game;
          const gl = renderer.context;
          const [, , width, height] = gl.getParameter(gl.VIEWPORT);
          return now > frame && w === canvas.clientWidth && h === canvas.clientHeight
            && width === gl.drawingBufferWidth && height === gl.drawingBufferHeight;
        }, frame);
        const edges = await stage.evaluate(canvas => {
          const rect = canvas.getBoundingClientRect();
          const label = canvas.parentElement.querySelector('.speaker-label').getBoundingClientRect();
          const caption = canvas.parentElement.querySelector('figcaption').getBoundingClientRect();
          return [rect.top - label.bottom, caption.top - rect.bottom, rect.width - caption.width];
        });
        assert.deepEqual(edges, [0, 0, 0], 'the canvas fills the frame between its header and caption');
      };
      for (let i = 0; i < 2; i++) {
        await page.setViewportSize({ width: 390, height: 844 });
        await assertStageFits();
        await page.setViewportSize(viewport);
        await assertStageFits();
      }
    }
    await press('Untimed assist');
    await press('Check match');
    assert.match(await status(), /Not on target yet/);
    await setStrength(0.45);
    await press('Bottom, target');
    assert.equal(await progress(), 0, 'untimed assist never starts a hold');
    assert.match(await status(), /Check the match when ready/);
    await press('Check match');
    assert.match(await status(), /Continue when ready/);
    await press('Open speaker');

    for (const [i, title] of ['Voice coil', 'Ferrofluid', 'Speaker case'].entries()) {
      assert.equal(await active(), 'compare');
      assert.equal(await page.locator('#part-title').textContent(), title);
      assert(await page.locator('#part-next').isDisabled(), 'the comparison guides advancement');
      await press('Compare signals');
      assert(await page.locator('#signals').isVisible());
      const waves = await page.locator('#signals path').evaluateAll(nodes => nodes.map(node => node.getAttribute('d')));
      assert.notEqual(...waves, 'each part provides two distinct visual signals');
      if (i === 1) {
        await press('Previous part');
        await press('Next part');
        assert.equal(await page.locator('#part-title').textContent(), title);
        assert(await page.locator('#signals').isVisible(), 'returning to a compared part keeps the signals');
        assert(await page.locator('#part-next').isEnabled(), 'returning does not require repeating the comparison');
      }
      await shot('0' + (i + 4) + '-part');
      await press(i === 2 ? 'Read recap' : 'Next part');
    }
    assert.equal(await active(), 'revisit');
    const clear = await page.evaluate(() => Arcade.state('tarn'));
    assert.equal(clear.completed, true);
    assert.match(await page.locator('#end-score').textContent(), new RegExp('^' + clear.stars + '/3 stars\\.'));
    assert.deepEqual(clear.checkpoints, ['field-0', 'field-1', 'field-2', 'field-3', 'part-coil', 'part-fluid', 'part-case']);
    await shot('07-recap');
    await press('Revisit speaker');
    assert.equal(await page.locator('#part-title').textContent(), 'Speaker case');
    await press('Previous part');
    await press('Finish: Graphite');
    const audio = page.locator('.audio summary');
    if (touch) await audio.tap();
    else await audio.press('Space');
    await press('Enable sound');
    const volume = page.getByRole('slider', { name: 'Volume' });
    if (touch) {
      const box = await volume.boundingBox();
      await page.touchscreen.tap(box.x + box.width * 0.75, box.y + box.height / 2);
    } else await volume.press('ArrowRight');
    const savedVolume = await volume.inputValue();
    assert(Number(savedVolume) > 55, 'the volume changes with native input');
    if (!touch) {
      const queuedAudio = await page.evaluate(() => {
        const slider = document.querySelector('#volume');
        const saved = slider.value;
        const setVolume = value => {
          slider.value = value;
          slider.dispatchEvent(new Event('input'));
        };
        window.tarnNoteDelays.length = 0;
        document.querySelector('#compare').click();
        const before = window.tarnMasterGain.value;
        setVolume('0');
        const after = window.tarnMasterGain.value;
        setVolume(saved);
        return { delays: window.tarnNoteDelays, before, after };
      });
      assert.equal(queuedAudio.delays.length, 2);
      assert(queuedAudio.delays[1] > 0.35, 'the second comparison note is already queued');
      assert(queuedAudio.before > 0);
      assert.equal(queuedAudio.after, 0, 'zero volume immediately silences already-scheduled notes');
    }
    await press('Mute sound');
    assert.equal(await page.evaluate(() => Arcade.sound.enabled), false);
    if (touch) await audio.tap();
    else await audio.press('Space');

    await page.reload();
    await page.locator('#loading').waitFor({ state: 'hidden' });
    assert.equal(await active(), 'start');
    assert(await nameButton('Finish: Silver').isVisible());
    await press('Revisit last setup');
    assert.equal(await page.locator('#part-title').textContent(), 'Ferrofluid');
    assert(await page.locator('#signals').isVisible());
    assert.equal(await page.locator('#volume').inputValue(), savedVolume);
    assert.equal(await page.evaluate(() => Arcade.sound.enabled), false);
    assert.deepEqual(await page.evaluate(() => Arcade.state('tarn').checkpoints), clear.checkpoints);
    await shot('08-revisit');
    await press('Previous part');
    assert.equal(await page.locator('#part-title').textContent(), 'Voice coil');
    assert(await page.locator('#signals').isVisible(), 'reload restores earlier comparisons, not just the last part');
    await press('Next part');
    await press('Next part');
    assert(await page.locator('#signals').isVisible(), 'reload restores comparisons ahead of the last viewed part too');
    await press('Back to recap');
    await press('Play again');
    await page.locator('#loading').waitFor({ state: 'hidden' });
    assert.equal(await active(), 'start');
    if (!touch) {
      await audio.press('Space');
      await volume.press('Home');
      await press('Enable sound');
      assert.equal(await page.evaluate(() => window.tarnOscillators), 0, 'enabling at zero does not chime');
      await page.reload();
      await page.locator('#loading').waitFor({ state: 'hidden' });
      await press('Start calibration');
      assert.equal(await page.evaluate(() => window.tarnOscillators), 0, 'restoring at zero does not chime');
      await audio.press('Space');
      assert(await nameButton('Mute sound').isVisible(), 'zero volume preserves sound preference');
      await volume.press('ArrowRight');
      assert.equal(await page.evaluate(() => Arcade.sound.enabled), true, 'raising volume restores opted-in sound');
    }
    result.completed = !result.errors.length;
  } catch (error) {
    result.errors.push(error.message.split('\n')[0]);
    if (record) await page.screenshot({ path: path.join(shots, 'tarn-' + mode + '-error.png') }).catch(() => {});
  } finally {
    const video = page.video();
    await ctx.close();
    if (video) await video.saveAs(path.join(shots, 'tarn-' + mode + '.webm'));
  }
  return result;
}

export async function tarnFallback(base) {
  const result = { id: 'tarn-no-webgl', completed: false, errors: [] };
  const browser = await chromium.launch({ args: ['--disable-webgl'] });
  try {
    const page = await browser.newPage();
    page.on('pageerror', error => result.errors.push(error.message));
    await page.goto(base + '/games/tarn/index.html?auto=1');
    await page.locator('#schematic').waitFor();
    await page.locator('#revisit').waitFor({ timeout: 30000 });
    const clear = await page.evaluate(() => Arcade.state('tarn'));
    assert.equal(clear.completed, true);
    assert.match(await page.locator('#end-score').textContent(), new RegExp('^' + clear.stars + '/3 stars\\.'));
    result.completed = !result.errors.length;
  } catch (error) {
    result.errors.push(error.message.split('\n')[0]);
  } finally { await browser.close(); }
  return result;
}
