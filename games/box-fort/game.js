import { createEnvironmentMap } from '../../assets/67js/hdri.js';
import { boot } from '../shared/scene-runtime.js';
import { createAssetLoader } from './asset-loader.js';
import { begin, botCenter, bounds, clamp, enterRoom, eye, MAGAZINE, MAX_STARS, retry, ROOMS, step, view } from './fort-logic.js';

const $ = id => document.getElementById(id);
const soundKey = 'fable-arcade.box-fort.sound';
const volumeKey = 'fable-arcade.box-fort.volume';
const saved = key => { try { return localStorage.getItem(key); } catch { return null; } };
function remember(key, value) {
  try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch {}
}
function text(node, value) { if (node.textContent !== value) node.textContent = value; }
const angle = n => Math.atan2(Math.sin(n), Math.cos(n));
const namedAreas = ['gate', 'tunnel', 'tower'];
const tip = [
  'Wait for the lookout to line up a throw, then step sideways.',
  'Stay behind the tall crate until you’re ready to circle around it.',
  'Use the center crate to block one bot while you aim at the other.',
];

function aimAt(s, target) {
  const [x, y, z] = target.map((v, i) => v - eye(s)[i]);
  s.yaw = Math.atan2(x, -z);
  s.pitch = Math.atan2(y, Math.hypot(x, z));
}

function autoInput(s) {
  if (s.phase === 'won') return {};
  let goal;
  if (s.phase === 'clear') goal = ROOMS[s.area].exit;
  else if (s.area && s.autoWaypoint < 2) {
    goal = [[2.55, ROOMS[s.area].line - 0.25], [2.55, s.area === 1 ? -13.3 : -24.1]][s.autoWaypoint];
  } else if (s.armed) {
    const bot = s.enemies.find(e => e.hp);
    aimAt(s, botCenter(bot));
    return { fire: true };
  } else goal = [0, ROOMS[s.area].line - 0.5];
  const [x, z] = [goal[0] - s.player[0], goal[1] - s.player[2]];
  const d = Math.hypot(x, z);
  if (d < 0.19 && s.phase !== 'clear' && s.area) s.autoWaypoint++;
  s.yaw = Math.atan2(x, -z);
  s.pitch = -0.12;
  return { forward: Math.min(1, d * 3) };
}

function drawTrace(e, trace) {
  if (!trace) return e.hide('band-trace');
  const vec = trace.b.map((v, i) => v - trace.a[i]), d = Math.hypot(...vec);
  if (d < 0.12) return e.hide('band-trace');
  const start = trace.a.map((v, i) => v + vec[i] * 0.08);
  const axis = [-vec[1], vec[0], 0];
  const r = Math.hypot(...axis);
  const half = Math.acos(clamp(vec[2] / d, -1, 1)) / 2;
  const rotation = r ? axis.map(v => v / r * Math.sin(half)).concat(Math.cos(half))
    : vec[2] < 0 ? [0, 1, 0, 0] : [0, 0, 0, 1];
  e.set('band-trace', { translation: start.map((v, i) => (v + trace.b[i]) / 2),
    rotation, scale: [0.015, 0.015, d * 0.92] });
}

function setup(e) {
  e.light = {
    ...e.scene.environment,
    map: createEnvironmentMap({ width: 8, height: 4, data: new Float32Array(8 * 4 * 3).fill(0.22) }),
  };
  const s = e.state;
  const stateParam = e.params.get('state');
  const named = namedAreas.indexOf(stateParam);
  const legacy = ['area1', 'area2', 'area3'].indexOf(stateParam);
  const manual = !e.auto && !e.frozen && !e.params.has('state');
  const checkpointKey = manual ? 'fable-arcade.box-fort.checkpoint.' + Arcade.player().id : null;
  if (manual && e.params.has('r')) remember(checkpointKey, null);
  const stored = checkpointKey ? clamp(Number(saved(checkpointKey)) || 0, 0, 2) : 0;
  const initialArea = named >= 0 ? named : legacy >= 0 ? legacy : manual && Number.isInteger(stored) ? stored : 0;
  const solids = [...e.base.values()].filter(n => n.label === 'solid').map(n => bounds(n.id, n.translation, n.scale));
  const ui = Object.fromEntries(['deploy', 'room-tag', 'room-name', 'room-tip', 'status', 'hint', 'stickers',
    'bands', 'reload', 'danger', 'danger-text', 'cue', 'fire', 'end', 'failure', 'retry-tip',
    'retry', 'retreat', 'again', 'exit', 'back', 'restart', 'sound', 'volume', 'challenge'].map(id => [id, $(id)]));
  const touch = matchMedia('(any-pointer: coarse)');
  const mode = document.body.dataset;
  const pointerKeys = new Map();
  let drag = null, trigger = null, reload = false, tapFire = false;
  let runSeconds = 0, lastElapsed = 0, shots = 0, hits = 0, eligible = initialArea === 0;
  let soundWanted = saved(soundKey) === 'on';
  ui.volume.value = saved(volumeKey) ?? '65';
  const reticle = document.querySelector('.reticle');
  const roomSteps = [...document.querySelectorAll('[data-room]')];
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

  function resetInput() {
    drag = null; trigger = null; tapFire = false; reload = false;
    pointerKeys.clear(); e.keys.clear(); e.pressed.clear();
  }
  function syncAudio() {
    ui.sound.setAttribute('aria-pressed', String(soundWanted));
    text(ui.sound, soundWanted ? 'Sound on' : 'Sound off');
  }
  function unlockAudio() {
    if (soundWanted && !Arcade.sound.enabled) Arcade.sound.enable();
  }
  function sound(freq, dur = 0.1) {
    const gain = Number(ui.volume.value) / 100 * 0.085;
    if (gain > 0 && soundWanted) Arcade.sound.tone({ freq, dur, gain, type: 'triangle' });
  }
  function prepare(area, phase) {
    enterRoom(s, area, phase);
    s.autoWaypoint = 0;
    resetInput();
  }
  function restart() {
    if (manual) remember(checkpointKey, null);
    e.done = false; e.score = 0; e.elapsed = 0; e.state.marks = [];
    runSeconds = 0; lastElapsed = 0; shots = 0; hits = 0; eligible = true;
    ui.failure.hidden = true; ui.end.hidden = true;
    prepare(0);
    renderHud();
    ui.deploy.focus({ preventScroll: true });
  }
  function hidePanels() {
    ui.failure.hidden = true; ui.end.hidden = true;
  }
  function play() {
    begin(s);
    e.started = true;
    resetInput();
    unlockAudio();
    e.canvas.focus({ preventScroll: true });
    renderHud();
  }
  function doRetry() {
    retry(s);
    s.autoWaypoint = 0;
    resetInput();
    hidePanels();
    e.canvas.focus({ preventScroll: true });
    renderHud();
  }
  function save(key, value) { if (manual) remember(key, value); }
  function mark(key, points) {
    if (e.frozen || e.done) return;
    (s.marks ??= []).push(key);
    e.score += points;
    Arcade.mark(e.id, key);
    Arcade.score(e.id, e.score);
  }
  function nextRoom() {
    mark('area-' + s.area, 500);
    if (s.area < ROOMS.length - 1) {
      const area = s.area + 1;
      save(checkpointKey, area);
      prepare(area, 'playing');
      sound(590, 0.18);
      return;
    }
    s.phase = 'won';
    resetInput();
    save(checkpointKey, null);
    const accuracy = shots ? Math.round(hits * 100 / shots) : 0;
    const award = eligible && accuracy >= 80;
    if (award) mark('golden-biscuit', 250);
    e.elapsed = runSeconds;
    e.finish();
    text(ui.challenge, award ? 'Golden biscuit earned · ' + accuracy + '% accuracy'
      : eligible ? accuracy + '% accuracy · Replay and land 80% for a golden biscuit.'
        : 'Start at the gate to try the golden biscuit accuracy challenge.');
    sound(740, 0.25);
    ui.again.focus({ preventScroll: true });
  }

  const events = {
    hit: () => sound(460), miss: () => sound(210), loaded: () => sound(370),
    windup: () => sound(160), throw: () => sound(120), hurt: () => sound(100, 0.2),
    clear: () => sound(610, 0.18),
    exit: nextRoom,
    defeat: () => {
      resetInput();
      if (!e.auto) {
        Arcade.fail(e.id, 'Out of stickers');
        text(ui['retry-tip'], tip[s.area]);
        ui.failure.hidden = false;
        ui.retry.focus({ preventScroll: true });
      }
    },
  };

  function renderHud() {
    const room = ROOMS[s.area], remaining = s.enemies.filter(bot => bot.hp).length;
    mode.phase = s.phase;
    mode.touch = String(touch.matches);
    roomSteps.forEach((item, i) => {
      if (i === s.area) item.setAttribute('aria-current', 'step'); else item.removeAttribute('aria-current');
      item.classList.toggle('complete', i < s.area || s.phase === 'won');
    });
    text(ui['room-tag'], 'Checkpoint 0' + (s.area + 1) + ' / 03 · ' + room.tag);
    text(ui['room-name'], room.name);
    text(ui['room-tip'], room.briefing);
    text(ui.status, s.phase === 'ready' ? 'Safe side · Start when ready.'
      : s.phase === 'clear' ? (s.area === 2 ? 'All clear · Walk to the biscuit tin.' : 'All clear · Walk into the green ring.')
        : s.phase === 'playing' && !s.armed ? 'Cross the tape stripe to engage.'
          : remaining + (remaining === 1 ? ' box bot remains' : ' box bots remain'));
    ui.deploy.hidden = s.phase !== 'ready';
    text(ui.deploy, s.area ? 'Resume at ' + room.name : 'Start patrol');
    text(ui.hint, touch.matches ? 'Move pad · Drag the arena to aim · Fire separately'
      : 'WASD move · Arrows or right-drag aim · Click or Space fire · R reload');
    text(ui.stickers, '★'.repeat(s.health) + '☆'.repeat(MAX_STARS - s.health));
    ui.stickers.setAttribute('aria-label', s.health + ' of ' + MAX_STARS + ' stickers');
    text(ui.bands, s.reload ? 'Reloading' : s.ammo + ' / ' + MAGAZINE);
    ui.reload.disabled = s.phase !== 'playing' || !!s.reload || s.ammo === MAGAZINE;
    ui.fire.disabled = s.phase !== 'playing';
    const winding = s.enemies.find(bot => bot.windup > 0);
    ui.danger.hidden = !winding && !s.bolts.length;
    if (winding || s.bolts.length) {
      const [x, , z] = winding ? botCenter(winding) : s.bolts[0].p;
      const bearing = angle(Math.atan2(x - s.player[0], s.player[2] - z) - s.yaw);
      const side = Math.abs(bearing) > 2.25 ? 'behind' : bearing < -0.32 ? 'left' : bearing > 0.32 ? 'right' : 'ahead';
      text(ui['danger-text'], (winding ? 'Wind-up' : 'Paper incoming') + ' · ' + side);
    }
    text(ui.cue, s.cueTime && s.phase !== 'defeat' ? s.cue.message : '');
    reticle.dataset.feedback = s.cueTime && s.cue.type === 'hit' ? 'hit' : '';
  }

  function renderScene() {
    const at = eye(s), direction = view(s.yaw, s.pitch);
    e.camera.eye = at; e.camera.target = at.map((v, i) => v + direction[i]);
    for (let i = 0; i < ROOMS.length; i++) {
      const open = i === s.area && (s.phase === 'clear' || s.phase === 'won');
      e.hide('zone-' + i, !open);
      if (i < 2) {
        e.hide('gate-' + i, open);
        e.hide('gate-tape-' + i, !open);
      }
      for (const base of ROOMS[i].bots) {
        const bot = s.enemies.find(b => b.id === base.id);
        const folded = bot ? !bot.hp : i < s.area;
        const p = [base.x, base.y, base.z];
        const heading = Math.atan2(at[0] - p[0], at[2] - p[2]);
        e.set('enemy-' + base.id, { translation: p, scale: [1, folded ? 0.18 : 1, 1] });
        e.rotate('enemy-' + base.id, [0, 1, 0], heading);
        e.hide('beacon-' + base.id, !bot || bot.windup <= 0);
      }
    }
    for (let i = 0; i < 10; i++) {
      const bolt = s.bolts[i];
      if (bolt) e.set('paper-' + i, { translation: bolt.p, scale: [0.15, 0.15, 0.15] });
      else e.hide('paper-' + i);
    }
    const openTin = s.area === 2 && (s.phase === 'clear' || s.phase === 'won');
    const [x, y, z] = e.base.get('tin-lid').translation;
    e.set('tin-lid', { translation: openTin ? [x, y + 0.29, z - 0.45] : [x, y, z] });
    e.rotate('tin-lid', [1, 0, 0], openTin ? 1.06 : 0);
    for (let i = 0; i < 3; i++) e.hide('biscuit-' + i, !openTin);
    drawTrace(e, reduceMotion.matches ? null : s.trace);
  }

  function held(key) { return e.keys.has(key) || [...pointerKeys.values()].includes(key); }
  function manualInput(dt) {
    s.yaw = angle(s.yaw + (held('ArrowRight') - held('ArrowLeft')) * dt * 1.65);
    s.pitch = clamp(s.pitch + (held('ArrowUp') - held('ArrowDown')) * dt * 1.4, -1.12, 1.12);
    const input = { forward: held('KeyW') - held('KeyS'), side: held('KeyD') - held('KeyA'),
      fire: held('Space') || e.pressed.has('Space') || trigger !== null || tapFire,
      reload: e.pressed.has('KeyR') || reload };
    if (dt > 0) { reload = false; tapFire = false; }
    return input;
  }

  function capture(event) {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    unlockAudio();
  }
  function finishPointer(event) {
    if (drag?.id === event.pointerId) drag = null;
    if (trigger === event.pointerId) trigger = null;
    pointerKeys.delete(event.pointerId);
  }
  function stops(node) {
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) node.addEventListener(event, finishPointer);
  }
  e.canvas.addEventListener('pointerdown', event => {
    if (s.phase === 'defeat' || e.done) return;
    if (event.pointerType !== 'mouse' || event.button === 2) {
      if (drag !== null) return;
      capture(event);
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    } else if (event.button === 0) {
      capture(event);
      trigger = event.pointerId; tapFire = true;
      e.canvas.focus({ preventScroll: true });
    }
  });
  e.canvas.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    const scale = event.pointerType === 'mouse' ? 0.006 : 0.008;
    s.yaw = angle(s.yaw + (event.clientX - drag.x) * scale);
    s.pitch = clamp(s.pitch - (event.clientY - drag.y) * scale, -1.12, 1.12);
    drag.x = event.clientX; drag.y = event.clientY;
  });
  stops(e.canvas);
  for (const button of document.querySelectorAll('[data-key]')) {
    button.addEventListener('pointerdown', event => {
      capture(event);
      pointerKeys.set(event.pointerId, button.dataset.key);
    });
    stops(button);
  }
  ui.fire.addEventListener('pointerdown', event => {
    if (event.button !== 0 || trigger !== null) return;
    capture(event);
    trigger = event.pointerId; tapFire = true;
  });
  ui.fire.addEventListener('click', event => { if (event.detail === 0) tapFire = true; });
  stops(ui.fire);
  window.addEventListener('blur', resetInput);
  document.addEventListener('visibilitychange', () => { if (document.hidden) resetInput(); });

  ui.deploy.onclick = play; ui.retry.onclick = doRetry;
  ui.again.onclick = restart; ui.restart.onclick = restart;
  ui.retreat.onclick = () => Arcade.exit();
  ui.reload.onclick = () => { reload = true; e.canvas.focus({ preventScroll: true }); };
  ui.volume.oninput = () => remember(volumeKey, ui.volume.value);
  ui.sound.onclick = () => {
    soundWanted = !soundWanted;
    if (soundWanted) unlockAudio(); else Arcade.sound.mute();
    remember(soundKey, soundWanted ? 'on' : 'off'); syncAudio();
  };
  syncAudio();
  ui.deploy.disabled = false;
  prepare(initialArea, e.auto ? 'playing' : 'ready');
  e.score = initialArea * 500;

  e.update = dt => {
    if (e.auto && s.phase === 'defeat') doRetry();
    const input = e.auto ? autoInput(s) : manualInput(dt);
    if (s.phase === 'playing' || s.phase === 'clear') runSeconds += Math.max(0, e.elapsed - lastElapsed);
    lastElapsed = e.elapsed;
    const previous = [s.fired, s.hits];
    const result = step(s, input, dt, solids);
    shots += s.fired - previous[0]; hits += s.hits - previous[1];
    for (const event of result) events[event]?.();
    renderScene();
    renderHud();
  };
  renderHud();
  renderScene();
  if (!e.auto && !e.frozen) ui.deploy.focus({ preventScroll: true });
}

const assetLoader = createAssetLoader();
boot('box-fort', setup, assetLoader.prepare).then(e => {
  $('loading').hidden = true;
  if (!document.body.dataset.phase || document.body.dataset.phase === 'ready') $('deploy').focus({ preventScroll: true });
  const controller = new AbortController();
  const dispose = e.dispose;
  window.addEventListener('pagehide', () => controller.abort(), { once: true });
  e.dispose = () => { controller.abort(); dispose(); };
  const update = e.update;
  e.update = dt => {
    e.update = update;
    update(dt);
    assetLoader.stream(e, controller.signal).catch(error => {
      if (!controller.signal.aborted) console.warn('Box Fort: using procedural models', error);
    });
  };
}).catch(error => {
  console.error(error);
  text($('load-message'), 'The 3D fort could not start. Try a browser or device with WebGL2, then open the game again.');
  $('load-retry').hidden = false; $('load-retry').onclick = () => location.reload();
  $('load-back').hidden = false; $('load-back').onclick = () => Arcade.exit();
  $('load-retry').focus();
});
