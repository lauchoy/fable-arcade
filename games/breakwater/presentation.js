import {
  HOLD_SECONDS, POINTS, SQUAD_SECONDS, flatDistance, guardsLeft, insideRing, launcherBlock, ringOf, smokeBlock,
} from './operation.js';

const byId = id => document.getElementById(id);
const prefsKey = 'fable-arcade.breakwater.audio.v1';
const change = (node, value) => { if (node.textContent !== value) node.textContent = value; };

export function store(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch { /* The game still works when local storage is unavailable. */ }
  return null;
}

export function hud(e, restart) {
  const stage = e.canvas;
  const status = byId('status'), pointName = byId('point-name'), progress = byId('progress'), label = byId('progress-label');
  const event = byId('event'), health = byId('health'), ammo = byId('ammo'), weapon = byId('weapon-name');
  const launcher = byId('launcher'), smoke = byId('smoke-button'), reload = byId('reload');
  const ring = byId('ring-marker'), crate = byId('crate-marker'), car = byId('car-marker');
  const launcherHelp = byId('launcher-help'), smokeHelp = byId('smoke-help');
  const guide = byId('guide'), retry = byId('retry'), warning = byId('warning');
  const route = [...document.querySelectorAll('.route li')];
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const touch = matchMedia('(any-pointer: coarse)');
  const active = new Map();
  const pendingShots = [];
  let feedbackUntil = 0;
  const focusStage = () => stage.focus({ preventScroll: true });
  const clearInputs = () => {
    active.clear(); pendingShots.length = 0; e.keys.clear(); e.pointer.down = false; e.pointer.right = false;
  };
  const paused = () => guide.open || retry.open;

  function instructions() {
    e.hint(touch.matches
      ? 'Hold the directional pad to move. Drag across the harbour to look. Tap Fire once per shot.'
      : 'WASD to move, Shift to sprint, C to crouch. Use arrow keys or right-drag to look. Click to aim and fire or press Space to fire. Escape releases the mouse.');
  }
  instructions();
  touch.addEventListener('change', instructions);
  addEventListener('blur', clearInputs);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearInputs(); });
  for (const dialog of [guide, retry]) dialog.addEventListener('close', focusStage);
  byId('briefing').onclick = () => { clearInputs(); guide.showModal(); };
  byId('restart').onclick = restart;

  const sound = byId('sound'), volume = byId('volume');
  let audio;
  try { audio = JSON.parse(store(prefsKey)); } catch { /* Ignore invalid settings. */ }
  let wantsSound = audio?.enabled === true;
  volume.value = Number.isFinite(audio?.volume) ? audio.volume : 65;
  const saveAudio = () => store(prefsKey, { enabled: wantsSound, volume: Number(volume.value) });
  const toggleLabel = () => change(sound, wantsSound ? 'Mute sound' : 'Enable sound');
  const activateSound = () => { if (wantsSound && !Arcade.sound.enabled) Arcade.sound.enable(); };
  addEventListener('pointerdown', activateSound);
  addEventListener('keydown', activateSound);
  sound.onclick = () => {
    wantsSound = !wantsSound;
    if (wantsSound) activateSound(); else Arcade.sound.mute();
    saveAudio(); toggleLabel();
  };
  volume.oninput = saveAudio;
  toggleLabel();

  function say(text, kind = '') {
    change(event, text);
    event.dataset.kind = kind;
    event.classList.add('show');
    feedbackUntil = e.t + (kind === 'fire' ? 1.4 : 3.5);
  }

  function bindHold(button, key) {
    button.addEventListener('pointerdown', evt => {
      if (evt.button !== 0 || e.done || paused()) return;
      evt.preventDefault();
      e.started = true;
      active.set(evt.pointerId, key);
      button.setPointerCapture(evt.pointerId);
    });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      button.addEventListener(name, evt => {
        active.delete(evt.pointerId);
      });
    }
  }
  for (const [key, name, symbol] of [
    ['KeyW', 'forward', '↑'], ['KeyA', 'left', '←'], ['KeyS', 'back', '↓'], ['KeyD', 'right', '→'],
  ]) {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = symbol; button.ariaLabel = 'Move ' + name;
    bindHold(button, key);
    byId('movement').append(button);
  }
  const fire = byId('fire');
  function queueShot(pointerId) {
    if (e.done || e.frozen || paused()) return;
    e.started = true;
    pendingShots.push(pointerId);
  }
  fire.addEventListener('pointerdown', event => {
    if (event.button === 0) queueShot(event.pointerId);
  });
  fire.addEventListener('pointercancel', event => {
    const index = pendingShots.lastIndexOf(event.pointerId);
    if (index !== -1) pendingShots.splice(index, 1);
  });
  fire.onclick = event => { if (event.detail === 0) queueShot(null); };

  function placement(node, point) {
    if (!point || point.z <= 0.4 || point.x <= 24 || point.x >= e.w - 24 || point.y <= 0 || point.y >= e.h - 76) {
      node.hidden = true;
      return;
    }
    node.hidden = false;
    node.style.left = Math.round(point.x) + 'px';
    node.style.top = Math.round(point.y) + 'px';
  }

  function draw(s, markers) {
    const point = POINTS[s.area], guards = guardsLeft(s), inRing = insideRing(s);
    const launchBlock = launcherBlock(s), smBlock = smokeBlock(s);
    const distance = Math.ceil(flatDistance(s.player, ringOf(s)));
    const cap = Math.floor(s.capture / HOLD_SECONDS * 100);
    change(pointName, 'POINT ' + point.letter + ' / ' + point.name.toUpperCase());
    let objective, caption, amount = cap;
    if (e.done) { objective = 'Harbour secured. All three points are clear.'; caption = 'Operation complete'; amount = 100; }
    else if (s.area === 1 && s.vehicleHp) {
      objective = !s.launcher ? launchBlock || 'Take the launcher here. Use the crate as cover.'
        : s.equipped ? 'Aim at the armoured car from a clear lane. Rifle fire cannot damage it.'
          : 'Equip the launcher to disable the armoured car.';
      caption = 'Armour remaining: ' + s.vehicleHp + ' / 2'; amount = s.vehicleHp * 50;
    } else if (guards) {
      objective = 'Clear the ' + (s.area === 2 ? 'yard ' : '') + 'guards. Use cover when the incoming warning appears.';
      caption = 'Guards remaining: ' + guards + ' / 2'; amount = (2 - guards) * 50;
    } else if (s.area === 2 && !s.smoke) {
      objective = smBlock || 'Deploy smoke to screen the crossing. Enter the ring before it clears.';
      caption = 'Squad waiting behind cover'; amount = 0;
    } else if (s.area === 2 && s.squad < SQUAD_SECONDS) {
      objective = inRing ? 'Stay in the ring. Your squad is crossing.' : 'Move into the ring to wave the squad across.';
      caption = 'Smoke: ' + Math.ceil(s.smoke) + ' s · Squad crossing';
      amount = Math.floor(s.squad / SQUAD_SECONDS * 100);
    } else {
      objective = inRing ? 'Stay inside the ring until it locks.' : 'Follow the lit marker and step into the ring.';
      caption = (s.area === 2 ? 'Smoke: ' + Math.ceil(s.smoke) + ' s · ' : '') + 'Ring hold: ' + cap + '%';
    }
    change(status, objective); change(label, caption);
    progress.value = amount;
    change(health, String(s.health));
    health.classList.toggle('low', s.health <= 30);
    change(weapon, s.equipped ? 'Launcher' : 'Rifle');
    change(ammo, s.equipped ? s.cooldown ? 'Re-arming' : 'Ready'
      : s.reload ? 'Reloading…' : s.ammo + ' / 12');
    warning.hidden = !s.threats || e.done || paused();
    document.body.classList.toggle('wounded', s.hurt > 0);
    event.classList.toggle('show', e.t < feedbackUntil && !e.done);
    launcher.setAttribute('aria-disabled', String(Boolean(launchBlock)));
    smoke.setAttribute('aria-disabled', String(Boolean(smBlock)));
    launcher.classList.toggle('equipped', s.equipped);
    change(launcherHelp, launchBlock || (s.equipped ? 'Switch to the rifle.' : 'Equip the launcher.'));
    change(smokeHelp, smBlock || 'Screen the squad crossing.');
    for (let i = 0; i < route.length; i++) {
      const node = route[i];
      node.classList.toggle('secured', i < s.captures);
      if (i === s.area && !e.done) node.setAttribute('aria-current', 'step');
      else node.removeAttribute('aria-current');
    }
    change(ring, '◇ ' + point.letter + ' · ' + distance + ' m');
    placement(ring, inRing || e.done ? null : markers.ring);
    placement(crate, markers.crate);
    placement(car, markers.car);
  }

  return {
    reduced: reduceMotion, paused, clearInputs, say, draw,
    held: key => [...active.values()].includes(key),
    shotPending: () => pendingShots.length > 0,
    takeShot: () => pendingShots.shift(),
    tone(freq) { if (Number(volume.value)) Arcade.sound.tone({ freq, dur: 0.09, gain: Number(volume.value) * 0.0009 }); },
    controls(actions) {
      for (const [button, action] of [[launcher, actions.launcher], [smoke, actions.smoke], [reload, actions.reload]]) {
        button.onclick = event => {
          if (e.done || e.frozen) return;
          action();
          if (event.detail > 0) focusStage();
        };
      }
    },
    retry(point) {
      if (e.auto) return;
      byId('retry-copy').textContent = 'Return to Point ' + point.letter + ' · ' + point.name
        + ' with a full kit. This point resets; previous points stay secured.';
      if (document.pointerLockElement) document.exitPointerLock();
      retry.showModal();
    },
    finish() {
      if (document.pointerLockElement) document.exitPointerLock();
      const list = byId('debrief');
      for (const point of POINTS) {
        const row = document.createElement('li'), title = document.createElement('strong');
        title.textContent = point.letter + ' / ' + point.name;
        row.append(title, point.debrief);
        list.append(row);
      }
      for (const node of document.body.children) {
        if (node.id !== 'end') node.inert = true;
      }
      byId('again').focus();
    },
  };
}
