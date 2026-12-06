import { boot, clamp, quat } from '../shared/scene-runtime.js';
import { FILM_Z } from '../shared/optics.js';
import { BLOCKED_MIN, MEDALS, SETTLE_SECONDS, SPECIMENS, START, certificate, measure } from './bench.js';
import { loadFastLensAssets, streamFastLensAssets } from './asset-loader.js';

const ID = 'fast-lens';
const SOUND_KEY = 'fable-arcade.fast-lens.sound';
const $ = id => document.getElementById(id);
const text = (id, value) => { if ($(id).textContent !== value) $(id).textContent = value; };
function upperLimitReading(id, value, limit, signed = false) {
  const magnitude = Math.abs(value);
  const ok = magnitude <= limit;
  let decimals = 1;
  let reading = magnitude.toFixed(decimals);
  while (!ok && Number(reading) <= limit) reading = magnitude.toFixed(++decimals);
  const sign = signed ? (value >= 0 ? '+' : '−') : '';
  return [id, sign + reading + (signed ? ' / ±' : ' / ≤ ') + limit, ok];
}
const cameraPresets = [
  { label: 'Overview', target: [0, 1.2, 0], direction: [0.60, 0.34, 0.72], distance: 4.8 },
  { label: 'Top', target: [0, 1.25, 0], direction: [0, 0.99, 0.08], distance: 4.5 },
  { label: 'Side', target: [0, 1.55, 0], direction: [0, 0.10, 0.99], distance: 4.7 },
  { label: 'Sensor', target: [1.1, 1.4, 0], direction: [0.67, 0.26, 0.69], distance: 2.9 },
];

function setup(e) {
  const s = e.state;
  Object.assign(s, START, { sample: 0, captures: [], stable: 0, locked: false, cut: e.params.get('view') === '3' });
  let view = clamp(Math.trunc(Number(e.params.get('view')) || 1), 1, 4) - 1;
  let yaw = 0, dirty = true, geometryDirty = true, result, capturedNotice = '';
  const specimen = () => SPECIMENS[s.sample];
  const setKnob = (name, value) => {
    if (s[name] === value || s.locked) return;
    s[name] = value; s.stable = 0; dirty = true;
  };
  const iris = e.range('Iris closure', 0, 1, 0.01, s.aperture, value => setKnob('aperture', value));
  const focus = e.range('Focus position', 0, 1, 0.01, s.focus, value => setKnob('focus', value));
  iris.setAttribute('aria-describedby', 'iris-help');
  focus.setAttribute('aria-describedby', 'focus-help');
  function knobHelp(input, id, content) {
    const help = document.createElement('small');
    help.id = id; help.textContent = content;
    input.after(help);
    const value = document.createElement('span');
    value.className = 'knob-value';
    value.id = id + '-value';
    value.setAttribute('aria-hidden', 'true');
    input.before(value);
  }
  knobHelp(iris, 'iris-help', 'Close to sharpen depth, but lose light.');
  knobHelp(focus, 'focus-help', 'Move the sharp plane onto the sensor.');
  const viewButtons = cameraPresets.map(({ label }, index) => e.button(label, () => selectView(index), $('views')));
  const cutButton = e.button('Show section', () => {
    s.cut = !s.cut;
    if (s.cut) selectView(2);
    geometryDirty = true;
    showView();
  }, $('view-tools'));
  const captures = SPECIMENS.map(({ label }, index) => e.button(label, () => selectSample(index), $('captures')));
  const capture = e.button('Capture specimen', takeExposure, $('actions'));
  const next = e.button('Next specimen', () => {
    const missing = SPECIMENS.findIndex((_, index) => !s.captures[index]);
    if (missing < 0) finish();
    else selectSample(missing);
  }, $('actions'));

  function showView() {
    viewButtons.forEach((button, index) => button.setAttribute('aria-pressed', String(index === view)));
    cutButton.textContent = s.cut ? 'Close section' : 'Show section';
    cutButton.setAttribute('aria-pressed', String(s.cut));
    text('view-name', cameraPresets[view].label + (s.cut ? ' / Section open' : ' / Housing on'));
  }
  function selectView(index) { view = index; yaw = 0; showView(); }
  function showTargets() {
    const { label, brief, target, silver, gold } = specimen();
    text('step', 'SPECIMEN 0' + (s.sample + 1) + ' / 02');
    text('specimen', label);
    text('hint', brief);
    $('grades').innerHTML = '<p>A certificate takes the lower of the two medals. Every grade needs at least ' + BLOCKED_MIN + ' blocked rays.</p><ul>' +
      [target, silver, gold].map(({ live, spot, offset, depth }, i) => '<li><strong>' + MEDALS[i + 1] + '</strong>: ≥ ' + live +
        ' live rays · spread ≤ ' + spot + ' · focus within ±' + offset + ' · depth spread ≤ ' + depth + '</li>').join('') + '</ul>';
  }
  function showCaptures() {
    captures.forEach((button, index) => {
      const saved = s.captures[index];
      button.hidden = !saved;
      if (saved) button.textContent = 'Retake ' + SPECIMENS[index].label.split(' · ')[0].toLowerCase() + ' · ' + MEDALS[saved.grade];
    });
    $('captures').hidden = !s.captures.some(Boolean);
    iris.disabled = focus.disabled = s.locked;
    next.hidden = !s.locked;
    next.textContent = SPECIMENS.every((_, index) => s.captures[index]) ? 'Issue certificate' : 'Next specimen';
  }
  function selectSample(index) {
    s.sample = index; s.locked = false; s.stable = 0; dirty = true; capturedNotice = '';
    const saved = s.captures[index];
    if (saved) { s.aperture = saved.aperture; s.focus = saved.focus; }
    showTargets();
    showCaptures();
    updateReadout();
    iris.focus();
  }
  function updateReadout() {
    result = measure(specimen(), s.aperture, s.focus);
    s.optics = result;
    dirty = false; geometryDirty = true;
    const { target } = specimen();
    const { grade, blocked, live, offset, spot, depth } = result;
    const checks = [
      upperLimitReading('spot', spot, target.spot),
      upperLimitReading('offset', offset, target.offset, true),
      ['live', live + ' / ≥ ' + target.live, live >= target.live],
      ['blocked', blocked + ' / ≥ ' + BLOCKED_MIN, blocked >= BLOCKED_MIN],
      upperLimitReading('depth', depth, target.depth),
    ];
    for (const [id, value, ok] of checks) {
      text(id, value + (ok ? ' · OK' : ' · Adjust'));
      $(id).dataset.pass = ok;
    }
    text('quality', grade ? MEDALS[grade] + ' in range' : 'Outside target');
    text('advice', blocked < BLOCKED_MIN ? 'Close the iris to block outer rays.'
      : live < target.live ? 'Open the iris to let more rays reach the sensor.'
        : Math.abs(offset) > target.offset ? (offset > 0 ? 'Increase focus' : 'Decrease focus') + ' to center the focal plane.'
          : spot > target.spot || depth > target.depth ? 'Close the iris a little to narrow the spread; check the live rays.'
            : grade < 3 ? 'Ready for a reading. See medal targets to improve it.'
              : 'All gold targets met.');
    const chart = $('spot').closest('.sensor').querySelector('.spot-chart');
    chart.style.setProperty('--spread', Math.min(100, spot / (target.spot * 4) * 100) + '%');
    iris.value = s.aperture; focus.value = s.focus;
    iris.setAttribute('aria-valuetext', Math.round(s.aperture * 100) + '% closed');
    focus.setAttribute('aria-valuetext', Math.round(s.focus * 100) + ' of 100');
    text('iris-help-value', Math.round(s.aperture * 100) + '%');
    text('focus-help-value', String(Math.round(s.focus * 100)));
  }
  function takeExposure() {
    if (e.done || e.frozen || s.locked || dirty || s.stable < SETTLE_SECONDS || !result.grade) return;
    s.captures[s.sample] = { aperture: s.aperture, focus: s.focus, grade: result.grade, live: result.live, depth: result.depth };
    s.locked = true;
    capturedNotice = MEDALS[result.grade] + ' exposure captured.';
    Arcade.sound.tone({ freq: 523, dur: 0.12, gain: 0.06 });
    Arcade.sound.tone({ freq: 784, dur: 0.24, gain: 0.07, delay: 0.11 });
    showCaptures();
    showStability();
    if (!e.auto) next.focus();
  }
  function showStability() {
    const ready = s.stable >= SETTLE_SECONDS && !!result.grade;
    $('stable').value = Math.floor(4 * Math.min(1, s.stable / SETTLE_SECONDS));
    capture.disabled = !ready || s.locked || e.frozen;
    text('status', capturedNotice || (ready ? 'Stable. Capture this specimen.'
      : result.grade ? 'The sensor is settling.' : 'Match all five targets to capture.'));
  }
  function finish() {
    if (e.done || e.frozen || !SPECIMENS.every((_, index) => s.captures[index])) return;
    const { grade, score } = certificate(s.captures);
    const medal = MEDALS[grade];
    e.done = true; e.score = score;
    text('status', 'Bench complete. Certificate issued.');
    Arcade.mark(ID, 'bench-' + medal.toLowerCase());
    const progress = Arcade.complete(ID, { score, stars: grade, seconds: Math.round(e.elapsed) });
    const best = MEDALS[progress.games[ID].stars];
    text('end-score', medal + ' certificate · ' + score + ' points');
    text('best-certificate', 'Best saved award: ' + best);
    s.captures.forEach((reading, index) => {
      const li = document.createElement('li');
      li.textContent = SPECIMENS[index].label + ': ' + MEDALS[reading.grade] + ' · ' + reading.live + ' live rays · depth spread ' + reading.depth.toFixed(1);
      $('exposures').append(li);
    });
    $('bench').inert = true;
    document.querySelector('.masthead').inert = true;
    $('end').hidden = false;
    $('again').focus();
  }

  function updateCamera() {
    if (e.pointer.down && !e.frozen && !e.done) yaw += e.pointer.dx * 0.005;
    const { target, direction: [x, y, z], distance } = cameraPresets[view];
    const r = distance * Math.max(1, e.h / e.w * 1.15);
    e.camera = { eye: [target[0] + (x * Math.cos(yaw) + z * Math.sin(yaw)) * r,
      target[1] + y * r, target[2] + (z * Math.cos(yaw) - x * Math.sin(yaw)) * r], target, fov: 39 };
  }
  const segments = [...e.base.keys()].filter(id => id.startsWith('ray-')).length / 13;
  function updateGeometry() {
    geometryDirty = false;
    e.set('barrel', { translation: [0, 1.4 + (s.cut ? 1.3 : 0), 0] });
    for (let i = 0; i < 9; i++) e.set('blade-' + i, { translation: [0, 0.8 - s.aperture * 0.45, 0] });
    for (let i = 0; i < 2; i++) {
      const p = [...e.base.get('element-' + i).translation];
      p[0] -= s.focus * 0.44;
      e.set('element-' + i, { translation: p });
    }
    result.rays.forEach((ray, i) => {
      for (let j = 0; j < segments; j++) {
        const id = 'ray-' + i + '-' + j, a = ray.pts[j], b = ray.pts[j + 1];
        if (!a || !b || !s.cut) { e.hide(id); continue; }
        const ax = (a[0] - 0.5) * 2.2, ay = 1.4 + a[1] * 2.6;
        const bx = (b[0] - 0.5) * 2.2, by = 1.4 + b[1] * 2.6;
        e.set(id, { translation: [(ax + bx) / 2, (ay + by) / 2, 0],
          scale: [Math.hypot(bx - ax, by - ay), 0.009, 0.009], rotation: quat([0, 0, 1], Math.atan2(by - ay, bx - ax)) });
      }
    });
    e.set('detector', { translation: [(FILM_Z - 0.5) * 2.2, 1.4, 0] });
  }
  e.canvas.addEventListener('pointercancel', () => { e.pointer.down = false; });
  document.querySelectorAll('.exhibit summary').forEach(summary => {
    summary.addEventListener('keydown', event => {
      if (event.code === 'Space') event.stopPropagation();
    });
  });
  showView(); showTargets(); showCaptures(); updateReadout(); showStability(); updateGeometry();
  e.update = dt => {
    if (!e.done) {
      for (let i = 0; i < viewButtons.length; i++) if (e.pressed.has('Digit' + (i + 1))) selectView(i);
      if (e.pressed.has('KeyX')) cutButton.click();
      if (e.keys.has('KeyA')) setKnob('aperture', clamp(s.aperture + dt * 0.45, 0, 1));
      if (e.keys.has('KeyS')) setKnob('aperture', clamp(s.aperture - dt * 0.45, 0, 1));
      if (e.keys.has('KeyF')) setKnob('focus', (s.focus + dt * 0.2) % 1);
      if (e.auto && !e.frozen) {
        if (s.locked) next.click();
        else {
          if (!s.cut) cutButton.click();
          const { demo } = specimen();
          setKnob('aperture', demo.aperture);
          setKnob('focus', demo.focus);
        }
      }
      if (dirty) updateReadout();
      if (geometryDirty) updateGeometry();
      if (!s.locked) {
        s.stable = result.grade ? Math.min(SETTLE_SECONDS, s.stable + dt) : 0;
        showStability();
        if (e.auto && !capture.disabled) capture.click();
      }
    }
    updateCamera();
  };
  return iris;
}

function rememberedSound() {
  try { return localStorage.getItem(SOUND_KEY) === 'on'; } catch { return false; }
}

function wireSound() {
  const button = $('sound');
  let wanted = rememberedSound();
  button.textContent = wanted ? 'Mute sound' : 'Enable sound';
  button.setAttribute('aria-pressed', String(wanted));
  button.onclick = () => {
    wanted = !wanted;
    if (wanted) wanted = Arcade.sound.enable();
    else Arcade.sound.mute();
    button.textContent = wanted ? 'Mute sound' : 'Enable sound';
    button.setAttribute('aria-pressed', String(wanted));
    try { localStorage.setItem(SOUND_KEY, wanted ? 'on' : 'off'); } catch {}
  };
  $('bench').addEventListener('click', event => {
    if (event.isTrusted && wanted && !Arcade.sound.enabled) Arcade.sound.enable();
  }, { capture: true });
  $('controls').addEventListener('input', event => {
    if (event.isTrusted && wanted && !Arcade.sound.enabled) Arcade.sound.enable();
  });
}

let firstControl, gameEnv;
boot(ID, e => { gameEnv = e; firstControl = setup(e); }, loadFastLensAssets).then(() => {
  wireSound();
  $('loading').hidden = true;
  $('bench').inert = false;
  document.querySelector('.masthead').inert = false;
  firstControl.focus({ preventScroll: true });
  streamFastLensAssets(gameEnv);
}).catch(error => {
  console.error(error);
  text('loading-message', 'The optical bench needs WebGL2. Turn on hardware acceleration in your browser and try again.');
  $('load-retry').hidden = $('load-exit').hidden = false;
  $('load-retry').onclick = () => location.reload();
  $('load-exit').onclick = event => { event.preventDefault(); Arcade.exit(); };
  $('load-retry').focus();
});
