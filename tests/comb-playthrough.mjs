import assert from 'node:assert/strict';
import path from 'node:path';

export async function playComb(page, touch, shots) {
  const platform = touch ? 'touch' : 'desktop';
  const button = name => page.getByRole('button', { name, exact: true });
  const click = async (name, options) => {
    const control = button(name);
    if (touch) await control.tap(options);
    else await control.press('Enter');
  };
  const text = id => page.locator('#' + id).textContent();
  const wait = (selector, prefix) => page.waitForFunction(
    ([selector, prefix]) => document.querySelector(selector).textContent.startsWith(prefix),
    [selector, prefix], { timeout: 20000, polling: 100 });
  const nudge = (direction, options) => touch ? click(direction === 'left' ? '← Left' : 'Right →', options)
    : page.keyboard.press(direction === 'left' ? 'ArrowLeft' : 'ArrowRight');
  const shot = name => page.screenshot({ path: path.join(shots, 'comb-' + platform + '-' + name + '.png') });
  const checkpoints = () => page.evaluate(() => Arcade.state('comb').checkpoints);

  assert.equal(await text('recipe-title'), 'Clover');
  await shot('ready');

  const slider = page.getByRole('slider', { name: 'Jar view' });
  if (!touch) {
    const canvas = await page.locator('#stage').boundingBox();
    await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
    await page.mouse.wheel(0, 120);
    await page.waitForFunction(() => Number(document.querySelector('#view-control input').value) === 10);
  } else {
    await slider.tap();
  }
  if (!touch) await slider.press('ArrowRight');
  const view = Number(await slider.inputValue());
  assert(touch ? view > 0 : view === 11);
  assert.equal(await page.evaluate(() => window.__game.state.view), view);
  assert.equal(await slider.getAttribute('aria-valuetext'), Math.round(view * 3.6) + ' degrees');

  await click('Start pouring');
  await wait('#status', 'Spilling into the tray');
  await page.waitForFunction(() => parseInt(document.querySelector('#spill-value').textContent, 10) >= 8);
  await click('Pause pour');
  await shot('spill');
  assert.equal(await text('fill-value'), '0%');
  await click('Retry jar');
  assert.equal(await text('spill-value'), '0%');

  for (const [index, name] of ['Clover', 'Orange Blossom', 'Buckwheat'].entries()) {
    assert.equal(await text('recipe-title'), name);
    assert.equal(await text('fill-value'), '0%');
    for (let i = 0; i < 4; i++) await nudge(index === 1 ? 'left' : 'right');
    await wait('#status', 'Centered');
    await click('Start pouring');
    await wait('#status', 'Pouring into the jar');
    if (!index) await shot('pour');
    const until = Date.now() + 30000;
    let status = '';
    while (Date.now() < until) {
      status = await text('status');
      if (status.startsWith('Jar sealed')) break;
      if (status.startsWith('Spilling')) {
        const direction = status.includes('Move left') ? 'left' : 'right';
        try {
          await nudge(direction, { timeout: 2500 });
        } catch (error) {
          if (!(await text('status')).startsWith('Jar sealed')) throw error;
        }
        await page.waitForTimeout(250);
      } else await page.waitForTimeout(100);
    }
    assert(status.startsWith('Jar sealed'), name + ' did not seal: ' + status);
    assert.equal(await text('fill-value'), '100%');
    if (index === 0) {
      assert(status.includes('Clean pour earned'));
      assert.deepEqual((await checkpoints()).sort(), ['clean-clover', 'recipe-clover']);
      await button('Clover').waitFor();
      assert(await button('Clover').isEnabled());
    }
    if (index < 2) await click('Next recipe');
  }

  await click('See harvest recap');
  const recap = page.getByRole('dialog', { name: 'Three jars on the shelf' });
  await recap.waitFor();
  assert.equal(await recap.locator('li').count(), 3);
  assert.equal(await recap.locator('li').first().textContent(), 'Clover: Clean pour');
  assert(await page.evaluate(() => Arcade.state('comb').completed));
  await shot('recap');
  await click('Explore the exhibits');
  await click('Orange Blossom');
  assert.equal(await text('recipe-number'), 'Jar exhibit');
  assert.equal(await text('recipe-title'), 'Orange Blossom');
  await shot('exhibit');
}

export async function checkCombRecords(page, touch) {
  const harvest = await page.evaluate(() => Arcade.state('comb'));
  await page.reload();
  await page.waitForFunction(() => window.__game?.frame > 0);
  assert.equal(await page.locator('#recipe-title').textContent(), 'Buckwheat');
  assert.equal(await page.locator('#fill-value').textContent(), '100%');
  assert.equal(await page.locator('#spill-value').textContent(), '0%');
  assert.equal(await page.evaluate(() => Arcade.state('comb').checkpoints.filter(key => key.startsWith('recipe-')).length), 3);
  await page.evaluate(() => {
    const finish = window.__game.finish;
    window.__game.finish = () => {
      document.body.dataset.finishedAgain = 'true';
      finish();
    };
    window.addEventListener('arcade:progress', event => {
      if (event.detail.event === 'complete') document.body.dataset.completedAgain = 'true';
    });
  });
  const recap = page.getByRole('button', { name: 'See harvest recap' });
  if (touch) await recap.tap();
  else await recap.press('Enter');
  await page.getByRole('dialog', { name: 'Three jars on the shelf' }).waitFor();
  assert((await page.locator('#end-score').textContent()).includes(harvest.seconds + ' seconds.'));
  assert.equal(await page.evaluate(() => Arcade.state('comb').seconds), harvest.seconds);
  assert.equal(await page.locator('body').getAttribute('data-finished-again'), null);
  assert.equal(await page.locator('body').getAttribute('data-completed-again'), null);
  if (!touch) await checkHostReplay(page);
  console.log('Comb ' + (touch ? 'touch' : 'desktop') + ': three jars sealed, recap and exhibits checked, only records restored.');
}

async function checkHostReplay(page) {
  const host = new URL('../../', page.url()).href;
  await page.goto(host);
  const play = page.locator('#card-comb [data-play]');
  const frame = page.frameLocator('#gameFrame');
  const recipe = name => frame.getByRole('heading', { name, exact: true });
  await play.filter({ hasText: 'Play again' }).waitFor();
  await play.click();
  await recipe('Clover').waitFor();
  assert.equal(await frame.locator('#fill-value').textContent(), '0%');
  assert(await frame.getByRole('button', { name: 'Buckwheat', exact: true }).isEnabled());
  await checkRetryScore(frame);

  await page.evaluate(() => {
    Arcade.setPlayerId(crypto.randomUUID());
    Arcade.resetProgress();
    Arcade.start('comb');
    Arcade.mark('comb', 'recipe-clover');
  });
  await page.goto(host);
  await play.filter({ hasText: 'Resume' }).waitFor();
  await play.click();
  await recipe('Orange Blossom').waitFor();
  await page.locator('#gameRestart').click();
  await recipe('Clover').waitFor();
  assert.equal(await frame.locator('#fill-value').textContent(), '0%');
  assert(await frame.getByRole('button', { name: 'Clover', exact: true }).isEnabled());
}

async function checkRetryScore(frame) {
  const button = name => frame.getByRole('button', { name, exact: true });
  const nudge = async () => { for (let i = 0; i < 4; i++) await button('Right →').click(); };
  const stage = frame.locator('#stage');
  const status = message => frame.getByRole('status').filter({ hasText: message }).waitFor();
  const score = () => stage.evaluate(() => window.__game.score);
  await nudge();
  await status('Centered');
  await button('Start pouring').click();
  await status('Clean pour earned');
  assert.equal(await score(), 300);
  await button('Retry jar').click();
  await button('Start pouring').click();
  await frame.locator('#spill-value').filter({ hasText: /^(?:[89]|[1-9]\d+)%$/ }).waitFor();
  await button('Pause pour').click();
  await nudge();
  await status('Centered');
  await button('Resume pour').click();
  await status('Try again for a clean pour');
  assert.equal(await score(), 250);
}
