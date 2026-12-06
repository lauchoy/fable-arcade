import { boot } from '../shared/scene-runtime.js';
import { loadAssets } from './assets.js';
import {
  BUMPER_CYCLE, CHARGE_TIME, EYE_HEIGHT, RAIL, RING_HOLD, RING_Z, STATIONS, clamp,
  decodeCheckpoint, direction, finalScore, launch, look, move, newRange, openFor, planShot, positionAt,
  resetArea, scoreFor, starsFor, targetAim, tick, worldZ
} from './range.js';

const $ = id => document.getElementById(id);
const audioKey = 'fable-arcade.pinball.sound';
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const photoViews = {
  wide: { eye: [12, 12, 10], target: [0, 0, -13], fov: 55 },
  vehicle: { eye: [4, 3, -10], target: [0, 1, -15], fov: 45 },
  soldier: { eye: [-2, 1.5, 5], target: [-3, 0.8, 2.5], fov: 40 }
};
const photoAliases = { 1: 'wide', 3: 'vehicle', 4: 'soldier' };
const training = [
  'Aim at a plate. Charge and release to drop it.',
  'Aim at a side rail, not the plate. Follow the dotted line after the bounce.',
  'Aim at the bumper. Release while the timing panel says to shoot.'
];
const feedback = {
  bounce: ['Rail bounce', 'bounce', 530],
  drop: ['Target down', 'hit', 780],
  'wrong-rail': ['Bank it off the rail on that side.', 'hazard', 155],
  hazard: ['Bumper closed. Wait for the release window.', 'hazard', 110],
  drain: ['Ball drained. Check aim and add power.', 'hazard', 155]
};

function stored(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function store(key, value) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    return true;
  } catch { return false; }
}

function text(el, value) {
  if (el.textContent !== value) el.textContent = value;
}

function configureField(e) {
  for (let area = 0; area < STATIONS.length; area++) {
    for (const side of [-1, 1]) {
      e.set(`divider-${area}-${side}`, {
        translation: [side * (RAIL + 0.1), 0.80, worldZ(area, -1.48)], scale: [0.2, 1.6, 10.1]
      });
      for (let i = 0; i < 5; i++) {
        e.set(`lamp-${area}-${i + (side === 1 ? 5 : 0)}`, {
          translation: [side * (RAIL + 0.1), 1.62, worldZ(area, 2 - i * 1.85)],
          scale: [0.07, 0.07, 0.32]
        });
      }
    }
    e.set('zone-' + area, { translation: [0, 0.04, worldZ(area, RING_Z)] });
    for (const target of STATIONS[area].targets) {
      if (target.id === 'bumper') {
        e.set('bumper-2-0', { translation: [0, 0.65, worldZ(area, target.z)], scale: [0.65, 1.15, 0.65] });
        e.set('rubber-2-0', { translation: [0, 1.26, worldZ(area, target.z)], scale: [0.67, 0.67, 0.67] });
      } else {
        e.set('enemy-' + target.id, { translation: [target.x, 0, worldZ(area, target.z)] });
      }
    }
  }
  for (const id of [4, 6, 7, 8]) {
    e.hide('target-body-' + id);
    e.hide('target-mark-' + id);
  }
  e.light = { ...e.scene.environment, keyColor: [1.25, 1.38, 1.45], ambientIntensity: 0.31 };
  e.scene.apply([{ type: 'set-effects', effects: { ambientOcclusion: 0, bloom: { strength: 0 } } }],
    { expectedRevision: e.scene.revision });
}

function previewSettings(params) {
  const named = params.get('state');
  const namedArea = ['start area1 a gate', 'area2 b tunnel', 'area3 c tower']
    .findIndex(names => names.split(' ').includes(named));
  const view = params.get('view');
  const photoName = Object.hasOwn(photoAliases, view) ? photoAliases[view] : view;
  const photo = Object.hasOwn(photoViews, photoName) ? photoViews[photoName] : null;
  return { namedArea, photo, recordProgress: !params.has('t') && namedArea < 0 && !photo };
}

function range(e, { namedArea, photo, recordProgress }) {
  const playerId = Arcade.player().id;
  const key = 'fable-arcade.pinball.checkpoint.' + playerId;
  const savesCheckpoint = !e.auto && recordProgress;
  if (e.params.has('r') && savesCheckpoint) {
    store(key, null);
    const url = new URL(location.href);
    url.searchParams.delete('r');
    history.replaceState(history.state, '', url);
  }
  let snapshot = savesCheckpoint ? stored(key) : null;
  const save = savesCheckpoint ? decodeCheckpoint(snapshot) : null;
  const s = e.state = newRange(save || { area: Math.max(0, namedArea) });
  const canvas = e.canvas, dialog = $('end');
  const charge = $('charge-button'), forward = $('forward'), ring = $('walk-ring');
  const station = $('station'), targets = $('targets'), credits = $('credits'), objective = $('status');
  const meter = $('charge-meter'), power = $('power'), signal = $('feedback'), gate = $('bumper-state');
  const fieldLabel = $('field-label'), ringLabel = $('ring-label');
  const guide = $('aim-guide'), aimLine = $('aim-path'), shotLine = $('shot-path'), railMark = $('rail-mark');
  const steps = [...document.querySelectorAll('.lanes li')];
  let chargeOwner = null, drag = null, forwardPointer = null, walk = false, botHold = 0;
  let saved = !!save?.area, audioWanted = stored(audioKey) === 'on';
  let message = saved ? 'Checkpoint resumed on this device.' : 'Three credits at each station.';
  let tone = 'hit';

  configureField(e);
  e.hint('A first-person pinball range');

  const enableAudio = () => { if (audioWanted && !Arcade.sound.enabled) Arcade.sound.enable(); };
  const audioButton = $('sound');
  const soundLabel = () => text(audioButton, audioWanted ? 'Mute sound' : 'Enable sound');
  soundLabel();
  audioButton.onclick = () => {
    audioWanted = !audioWanted;
    store(audioKey, audioWanted ? 'on' : 'off');
    if (audioWanted) enableAudio();
    else Arcade.sound.mute();
    soundLabel();
  };

  function saveCheckpoint() {
    if (!savesCheckpoint || !samePlayer() || stored(key) !== snapshot) return false;
    const next = JSON.stringify({ v: 1, area: s.area, drains: s.drains, seconds: s.seconds });
    if (!store(key, next)) return false;
    snapshot = next;
    return true;
  }
  const samePlayer = () => Arcade.player().id === playerId;

  function notify(copy, style = 'hit', frequency) {
    message = copy;
    tone = style;
    if (frequency) e.sound(frequency);
  }

  function shoot(value) {
    if (launch(s, value)) {
      e.started = true;
      notify('Ball in play', 'hit', 340);
    }
  }

  function startCharge(owner) {
    if (chargeOwner || s.phase !== 'shoot' || s.shot || s.cooldown || e.frozen) return;
    chargeOwner = owner;
    s.charge = 0;
    e.started = true;
    enableAudio();
    notify('Charging. Release to shoot.');
  }

  function releaseCharge(owner, fire) {
    if (owner !== chargeOwner) return;
    if (fire) shoot(s.charge);
    else notify('Charge canceled.');
    chargeOwner = null;
    s.charge = 0;
  }

  function cancelInput() {
    if (chargeOwner !== null) releaseCharge(chargeOwner, false);
    drag = null;
    forwardPointer = null;
    walk = false;
  }

  function interact() {
    e.started = true;
    enableAudio();
  }

  canvas.addEventListener('pointerdown', event => {
    if (drag || (event.button !== 0 && event.button !== 2)) return;
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    interact();
  });
  canvas.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    look(s, (event.clientX - drag.x) * 0.004, (drag.y - event.clientY) * 0.004);
    drag.x = event.clientX; drag.y = event.clientY;
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, event => { if (drag?.id === event.pointerId) drag = null; });
    forward.addEventListener(type, event => { if (forwardPointer === event.pointerId) forwardPointer = null; });
    charge.addEventListener(type, event => releaseCharge('p' + event.pointerId, type === 'pointerup'));
  }
  charge.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    charge.setPointerCapture(event.pointerId);
    startCharge('p' + event.pointerId);
  });
  charge.addEventListener('click', event => {
    if (event.detail !== 0) return;
    if (chargeOwner === 'accessible') releaseCharge('accessible', true);
    else startCharge('accessible');
  });
  charge.addEventListener('contextmenu', event => event.preventDefault());
  forward.addEventListener('pointerdown', event => {
    if (event.button !== 0 || forwardPointer !== null) return;
    forward.setPointerCapture(event.pointerId);
    forwardPointer = event.pointerId;
    interact();
  });
  forward.addEventListener('click', event => {
    if (!event.detail && (s.phase === 'shoot' || s.phase === 'ring')) move(s, 0, -0.4);
  });
  ring.onclick = () => { walk = true; interact(); };

  function chargeKey(event) {
    if (event.target === charge) return event.code === 'Space' || event.code === 'Enter';
    return event.code === 'Space' && (event.target === canvas || event.target === document.body);
  }
  window.addEventListener('keydown', event => {
    if (!chargeKey(event)) return;
    event.preventDefault();
    if (!event.repeat) startCharge('k' + event.code);
  });
  window.addEventListener('keyup', event => {
    if (!chargeKey(event) && chargeOwner !== 'k' + event.code) return;
    event.preventDefault();
    releaseCharge('k' + event.code, true);
  });
  for (const element of [canvas, charge]) element.addEventListener('blur', () => {
    if (chargeOwner?.startsWith('k')) releaseCharge(chargeOwner, false);
  });
  window.addEventListener('blur', cancelInput);
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancelInput(); });

  function result(clear) {
    cancelInput();
    const stars = starsFor(s.drains);
    $('result-kicker').textContent = clear ? 'RANGE COMPLETE' : 'OUT OF CREDITS';
    $('result-title').textContent = clear ? 'Table cleared' : 'Ball drained';
    $('end-score').textContent = clear
      ? `Three stations · ${e.score} points · ${stars} of 3 stars`
      : `${STATIONS[s.area].title}: all three credits used.`;
    $('result-note').textContent = clear
      ? `${s.drains} drains · ${Math.round(s.seconds)} seconds. No drains earns three stars.`
      : 'Retry this station with three credits. Earlier stations stay clear.';
    $('again').textContent = clear ? 'Play again' : 'Retry station';
    $('again').onclick = clear ? restart : () => {
      resetArea(s);
      dialog.close();
      notify('Station reset. Three credits ready.');
      canvas.focus();
    };
    dialog.showModal();
    $('again').focus();
  }

  function restart() {
    if (savesCheckpoint && samePlayer()) store(key, null);
    location.reload();
  }
  $('restart').onclick = restart;
  dialog.addEventListener('cancel', event => event.preventDefault());

  function checkpoint() {
    const next = s.area + 1;
    e.score = scoreFor(next);
    if (recordProgress && samePlayer()) Arcade.mark(e.id, 'area-' + s.area);
    cancelInput();
    if (next === STATIONS.length) {
      e.done = true;
      s.phase = 'clear';
      e.score = finalScore(next, s.drains);
      if (savesCheckpoint && samePlayer() && stored(key) === snapshot) store(key, null);
      if (recordProgress && samePlayer()) Arcade.complete(e.id, { score: e.score, stars: starsFor(s.drains), seconds: Math.round(s.seconds) });
      Arcade.sound.chord([440, 554, 659], 0.45, 0.09);
      result(true);
      return;
    }
    resetArea(s, next);
    saved = saveCheckpoint();
    notify(saved ? 'Checkpoint saved on this device.' : 'Checkpoint reached.', 'hit', 680);
    canvas.focus();
  }

  function drive(dt) {
    if (e.auto) {
      if (s.phase === 'ring') walk = true;
      else if (!s.shot && !s.cooldown) {
        const target = STATIONS[s.area].targets.find(t => !s.drops.has(t.id));
        Object.assign(s, targetAim(s, target));
        botHold += dt;
        if (botHold > 0.52 && planShot(s, 1).result === 'drop') { shoot(1); botHold = 0; }
      }
    }
    const down = code => Number(e.keys.has(code));
    look(s, (down('ArrowRight') - down('ArrowLeft')) * dt * 1.3,
      (down('ArrowUp') - down('ArrowDown')) * dt * 0.85);
    if (walk) {
      move(s, clamp(-s.player[0], -3 * dt, 3 * dt), clamp(RING_Z - s.player[2], -4.8 * dt, 4.8 * dt));
    } else {
      const x = down('KeyD') - down('KeyA');
      const z = down('KeyS') - Math.max(down('KeyW'), Number(forwardPointer !== null));
      move(s, x * dt * 3.7, z * dt * 3.7);
    }
    if (chargeOwner !== null) s.charge = Math.min(1, s.charge + dt / CHARGE_TIME);
  }

  const world = ([x, y, z], area = s.area) => [x, y, worldZ(area, z)];
  function render() {
    const active = STATIONS[s.area];
    const eye = world([s.player[0], EYE_HEIGHT, s.player[2]]);
    const facing = direction(s.yaw, s.pitch);
    e.camera = photo || { eye, target: eye.map((v, i) => v + facing[i]), fov: e.w / e.h < 0.8 ? 108 : 72 };
    const weapon = world([s.player[0] + Math.cos(s.yaw) * 0.28 + facing[0] * 0.45,
      EYE_HEIGHT - 0.29, s.player[2] + Math.sin(s.yaw) * 0.28 + facing[2] * 0.45]);
    e.set('weapon', { translation: weapon });
    e.rotate('weapon', [0, 1, 0], -s.yaw);
    for (let i = 0; i < 8; i++) e.set('spring-' + i, { translation: [0, 0, -0.1 - i * 0.06 * (1 - s.charge * 0.55)] });
    for (let area = 0; area < STATIONS.length; area++) {
      e.hide('zone-' + area, area !== s.area || s.phase !== 'ring');
      for (const target of STATIONS[area].targets) {
        const dropped = area < s.area || (area === s.area && s.drops.has(target.id));
        if (target.id === 'bumper') {
          e.hide('bumper-2-0', dropped);
          e.hide('rubber-2-0', dropped);
        } else {
          e.rotate('enemy-' + target.id, [1, 0, 0], dropped ? -Math.PI / 2 : 0);
        }
      }
    }
    const bumper = s.area === 2 && s.phase === 'shoot';
    const open = openFor(s.time);
    e.hide('hazard', !bumper || !!open);
    if (bumper && !open) {
      e.set('hazard', { translation: world([reduceMotion.matches ? 0 : Math.sin((s.time % BUMPER_CYCLE) * 3) * 0.2, 0.8, -4.25]) });
    }
    const showShot = !!s.shot;
    e.hide('shot-0', !showShot);
    if (showShot) e.set('shot-0', { translation: world(positionAt(s.shot, s.shot.travelled)), scale: [0.095, 0.095, 0.095] });
    const project = p => e.project(world(p));
    const path = (plan, end = plan.distance) => [
      positionAt(plan, Math.min(0.6, end)),
      ...plan.points.filter(p => p.bounce && p.distance < end).map(p => p.p),
      positionAt(plan, end)
    ].map(project).filter(p => p.z > 0.12)
      .map(({ x, y }, i) => (i ? 'L' : 'M') + x.toFixed(1) + ',' + y.toFixed(1)).join(' ');
    const preview = s.phase === 'shoot' && !showShot ? planShot(s, chargeOwner ? s.charge : 0.72) : null;
    const trail = s.shot || (s.trail?.until > s.time && s.trail);
    aimLine.setAttribute('d', preview ? path(preview) : '');
    shotLine.setAttribute('d', trail ? path(trail, s.shot ? trail.travelled : trail.distance) : '');
    const bounce = preview?.points.find(p => p.bounce);
    const reflection = bounce && project(bounce.p);
    railMark.toggleAttribute('hidden', !reflection || reflection.z <= 0.12);
    if (reflection) {
      railMark.setAttribute('cx', reflection.x);
      railMark.setAttribute('cy', reflection.y);
    }
    guide.dataset.aim = preview?.result === 'hazard' ? 'hazard' : bounce ? 'bounce' : '';
    function label(element, p, value, show) {
      const at = project(p);
      element.hidden = !show || at.z <= 0 || at.x < 35 || at.x > e.w - 35 || at.y < 90 || at.y > e.h - 150;
      if (!element.hidden) {
        element.style.left = at.x + 'px'; element.style.top = at.y + 'px';
        text(element, value);
      }
    }
    label(fieldLabel, [0, 1.92, s.area === 0 ? -3.5 : -4.5],
      bumper ? (open ? 'Bumper open' : 'Guard closed') : active.mode, s.phase === 'shoot');
    label(ringLabel, [0, 0.27, RING_Z], 'Checkpoint ring', s.phase === 'ring');
    steps.forEach((step, i) => {
      if (i === s.area) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
    });
    text(station, active.title);
    text(credits, s.credits + ' / 3 credits');
    const left = active.targets.length - s.drops.size;
    text(targets, s.phase === 'ring' ? `Ring ${Math.floor(clamp(s.capture / RING_HOLD, 0, 1) * 100)}%`
      : left + (left === 1 ? ' target left' : ' targets left'));
    text(objective, s.phase === 'ring' ? 'Walk onto the lit ring and stay there.'
      : s.phase === 'loss' ? 'Out of credits. Retry this station.'
      : s.phase === 'clear' ? 'All three stations cleared.' : training[s.area]);
    text(signal, message);
    signal.dataset.tone = tone;
    gate.hidden = !bumper;
    if (bumper) {
      const reachesBumper = preview?.hit?.id === 'bumper';
      const ready = reachesBumper && preview.result === 'drop' && open > 0;
      text(gate, !open ? 'CLOSED · Opens in ' + (BUMPER_CYCLE - s.time % BUMPER_CYCLE).toFixed(1) + 's'
        : showShot ? 'OPEN · Ball in play'
          : !reachesBumper ? 'OPEN · Check aim and power'
            : !ready ? 'CLOSING · Wait'
              : chargeOwner === null ? 'OPEN · Hold to charge' : 'OPEN · Release now');
      gate.classList.toggle('open', ready);
    }
    const percent = Math.round(s.charge * 100);
    meter.value = percent;
    text(power, percent + '%');
    charge.classList.toggle('charging', chargeOwner !== null);
    charge.setAttribute('aria-disabled', String(s.phase !== 'shoot' || !!s.shot || !!s.cooldown));
    ring.hidden = s.phase !== 'ring';
    forward.hidden = !ring.hidden;
  }

  e.score = scoreFor(s.area);
  e.update = dt => {
    if (!e.frozen && s.phase !== 'loss' && !e.done) {
      drive(dt);
      const event = tick(s, dt);
      if (event === 'checkpoint') checkpoint();
      else if (event) {
        notify(...feedback[event]);
        if (['hazard', 'drain', 'wrong-rail'].includes(event)) saveCheckpoint();
        if (s.phase === 'loss') result(false);
        else if (s.phase === 'ring') { notify('Station clear. Ring lit.', 'hit', 860); ring.hidden = false; ring.focus(); }
      }
    }
    render();
  };
}

const preview = previewSettings(new URLSearchParams(location.search));
boot('under-the-glass', e => range(e, preview), { recordStart: preview.recordProgress, loadAssets }).then(e => {
  $('loading').hidden = true;
  if (!e.auto && !e.frozen) e.canvas.focus();
}).catch(error => {
  console.error(error);
  $('loading-message').textContent = 'This range needs WebGL2. Try a browser with hardware acceleration.';
  $('reload').hidden = false;
  $('reload').onclick = () => location.reload();
  $('reload').focus();
});
