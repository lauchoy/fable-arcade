import { clamp, quat } from '../shared/scene-runtime.js';
import { PLATE_RADIUS, ROUNDS, advanceRange, aimFor, createRange, launch, prizeFor, runStats, startRound, targetAt, trajectory } from './range.js';

const RECORD_KEY = 'fable-arcade.cork-gallery.v1';
const PRIZES = ['', 'Blue ribbon', 'Brass rosette'];
const AIM_LIMIT = 0.03;
const PLATE_LIFT = PLATE_RADIUS + 0.06;
const RAIL_DISPLAY_SCALE = 0.85;
const COUNTER_GUN = [2.6, 0.53, 1.15];

function playerRecordKey() {
  return `${RECORD_KEY}.${Arcade.progress().playerId}`;
}

function readRecord(key) {
  try {
    const record = JSON.parse(localStorage.getItem(key));
    if (record && Number.isFinite(record.accuracy) && Number.isFinite(record.streak) && PRIZES[record.prize] !== undefined) return record;
  } catch { /* storage is optional */ }
  return { accuracy: 0, streak: 0, prize: 0 };
}

function place(el, x, y) {
  el.style.left = x + 'px';
  el.style.top = y + 'px';
}

export function gallery(e) {
  const s = Object.assign(e.state, createRange());
  const dom = Object.fromEntries([
    'station', 'plates', 'corks', 'points', 'status', 'reticle', 'drop-guide', 'cork-flight', 'impact', 'fire',
    'range-tag', 'start-rounds', 'round-card', 'round-kicker', 'round-heading', 'round-message', 'continue-round',
    'ribbon', 'rosette', 'cabinet-record', 'end-stats', 'end-prize', 'again',
  ].map(id => [id, document.getElementById(id)]));
  const origin = e.camera.eye;
  origin[1] = e.camera.target[1] = 2.65;
  const shelves = [0, 5, 10].map(id => e.base.get('target-' + id).translation);
  const ids = Array.from({ length: 15 }, (_, i) => i);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const touch = matchMedia('(any-pointer: coarse)').matches;
  let aim = [0.5, 0.5], activeTouch = null, width = 0, height = 0, recoil = 0, next = null, lastPhase;

  function makeTarget(id, round = -1) {
    const [x, y, z] = e.base.get('target-' + id).translation;
    const [, shelfY, shelfZ] = round === 2 ? shelves[[2, 0, 2, 1, 0][id % 5]] : [x, y, z];
    const points = (round + 1) * 100 + (round === 2 ? Math.round(-shelfZ * 50) : 0);
    return { id, center: [x * 1.3 / 1.55, shelfY + PLATE_LIFT, shelfZ], travel: round === 1 ? 0.31 : 0, points };
  }

  const rounds = ROUNDS.map((_, round) => ids.slice(round * 5, round * 5 + 5).map(id => makeTarget(id, round)));
  const framing = rounds.flatMap(targets => targets.flatMap(target => {
    const [x, y, z] = target.center;
    const extent = target.travel + PLATE_RADIUS;
    const aimY = aimFor(origin, target, 0)[1];
    return [[x - extent, y - PLATE_RADIUS, z], [x + extent, Math.max(y + PLATE_RADIUS, aimY), z]];
  }));
  e.hide('stall');
  e.hide('floor');
  e.set('backboard', { translation: [0, 2.65, -3.5], scale: [9.75, 12, 0.3] });
  e.set('counter', { translation: [0, 0.08, 1.0], scale: [7.8, 0.3, 0.74] });
  shelves.forEach(([, y, z], i) => {
    e.set('shelf-' + i, { translation: [0, y - 0.08, z], scale: [7.1, 0.12, 0.38] });
  });
  for (const id of ids) {
    e.set('plate-' + id, { translation: [0, PLATE_LIFT, 0] });
    e.set('bull-' + id, { translation: [0, PLATE_LIFT, 0.08] });
  }

  function selectTargets(targets) {
    s.targets = targets;
    const visible = new Map(targets.map(target => [target.id, target]));
    for (const id of ids) {
      const target = visible.get(id);
      const displayScale = target?.travel ? RAIL_DISPLAY_SCALE : 1;
      const radius = PLATE_RADIUS * displayScale;
      const mark = 1.42 * displayScale;
      e.scale('plate-' + id, target ? [radius / e.base.get('plate-' + id).scale[0], radius / e.base.get('plate-' + id).scale[1], 1] : 0.0001);
      e.scale('bull-' + id, target ? [mark, mark, 1] : 0.0001);
      e.hide('hinge-' + id, !target);
    }
  }

  function moveAim(x, y) {
    aim = [clamp(x, AIM_LIMIT, 1 - AIM_LIMIT), clamp(y, AIM_LIMIT, 1 - AIM_LIMIT)];
  }

  function refreshRecord(record = readRecord(playerRecordKey())) {
    dom.ribbon.classList.toggle('earned', record.prize >= 1);
    dom.rosette.classList.toggle('earned', record.prize >= 2);
    dom['cabinet-record'].textContent = record.streak ? `Best: ${record.accuracy}% · ${record.streak} streak` : 'Clear without retries';
  }

  function hint() {
    let instructions = touch ? 'Tap or drag to aim. Tap Fire to shoot.' : 'Click to shoot, or use arrows and Space.';
    if (s.phase === 'practice') instructions += ' The small dot shows where the cork will land.';
    else if (s.phase === 'round') instructions += ' ' + ROUNDS[s.round].tip;
    e.hint(instructions);
  }

  function updateBoard() {
    const practice = s.phase === 'practice';
    dom.station.textContent = practice ? 'Practice' : `${s.round + 1}/3 · ${ROUNDS[s.round].name}`;
    dom.plates.textContent = s.targets.filter(t => t.hit).length + '/' + s.targets.length;
    dom.corks.textContent = practice ? '∞' : s.corks;
    dom.points.textContent = practice ? '—' : s.score;
    dom['range-tag'].textContent = practice ? 'NO SCORE' : `STREAK ${s.combo}`;
    dom['start-rounds'].hidden = !practice;
    dom.fire.disabled = !['practice', 'round'].includes(s.phase);
    dom.fire.setAttribute('aria-disabled', String(dom.fire.disabled || Boolean(s.shot)));
  }

  function openRound(index) {
    if (s.phase === 'practice') e.elapsed = 0;
    const targets = rounds[index].map(target => ({ ...target }));
    startRound(s, index, targets);
    selectTargets(targets);
    moveAim(0.5, 0.5);
    e.status(`Round ${index + 1}. ${targets.length} plates, ${s.corks} corks.`);
    hint();
    updateBoard();
    dom['round-card'].hidden = true;
    if (!e.auto) e.canvas.focus({ preventScroll: true });
  }

  function fit() {
    if (e.w === width && e.h === height) return;
    width = e.w;
    height = e.h;
    if (width < 1 || height < 1) return;
    e.camera.fov = 46;
    let ratio = 0;
    for (const point of framing) {
      const p = e.project(point);
      ratio = Math.max(ratio, Math.abs(p.x - width / 2) / (width * 0.46), Math.abs(p.y - height / 2) / (height * 0.43));
    }
    e.camera.fov = Math.atan(Math.tan(46 * Math.PI / 360) * ratio) * 360 / Math.PI;
  }

  function aimPoint() {
    const k = Math.tan(e.camera.fov * Math.PI / 360);
    const [x, y] = [(aim[0] * 2 - 1) * k * e.w / e.h, (1 - aim[1] * 2) * k];
    const rise = e.camera.target[1] - origin[1], depth = origin[2] - e.camera.target[2];
    const pitch = Math.atan2(rise, depth);
    return [
      origin[0] + x * depth,
      origin[1] + (Math.sin(pitch) + y * Math.cos(pitch)) * depth,
      origin[2] + (-Math.cos(pitch) + y * Math.sin(pitch)) * depth,
    ];
  }

  function shoot(point = aimPoint()) {
    if (e.frozen || e.done || !launch(s, origin, point)) return;
    recoil = reducedMotion ? 0 : 0.075;
    Arcade.sound.noise({ dur: 0.07, gain: 0.08, freq: 900 });
    Arcade.sound.tone({ freq: 125, dur: 0.065, gain: 0.07, type: 'triangle' });
    e.status('Cork away.');
    updateBoard();
  }

  function describeImpact(impact) {
    if (impact.hit) {
      Arcade.sound.tone({ freq: 830, dur: 0.16, gain: 0.085, type: 'triangle' });
      Arcade.sound.tone({ freq: 1273, dur: 0.095, gain: 0.035 });
      e.status(s.phase === 'practice' ? 'Hit! Try again, or start a scored run.' : `Hit! Streak: ${s.combo}.`);
    } else {
      Arcade.sound.noise({ dur: 0.11, gain: 0.045, freq: 380 });
      e.status(s.phase === 'practice' ? 'Miss. Put the small dot on the plate.' : 'Miss. Streak reset.');
    }
    updateBoard();
  }

  function handlePhase() {
    if (s.phase === lastPhase) return;
    lastPhase = s.phase;
    if (s.phase === 'lost' || s.phase === 'break') {
      const lost = s.phase === 'lost';
      next = lost ? s.round : s.round + 1;
      dom['round-kicker'].textContent = `ROUND ${s.round + 1} / ${ROUNDS.length}`;
      dom['round-heading'].textContent = lost ? 'Out of corks' : 'Round clear';
      dom['round-message'].textContent = lost ? 'Retry this round with a fresh supply. Earlier rounds stay cleared.' : ROUNDS[next].tip;
      dom['continue-round'].textContent = lost ? `Retry round ${next + 1}` : `Start round ${next + 1}`;
      dom['round-card'].hidden = false;
      if (!e.auto) dom['continue-round'].focus({ preventScroll: true });
    }
    if (s.phase === 'won' && !e.frozen) {
      const stats = runStats(s);
      const prize = prizeFor(stats, s.retries);
      if (!e.auto) {
        const recordKey = playerRecordKey();
        const previous = readRecord(recordKey);
        const record = { accuracy: Math.max(stats.accuracy, previous.accuracy), streak: Math.max(stats.streak, previous.streak), prize: Math.max(prize, previous.prize) };
        try { localStorage.setItem(recordKey, JSON.stringify(record)); } catch { /* storage is optional */ }
        refreshRecord(record);
      }
      s.roundScores.forEach((points, i) => e.mark('round-' + (i + 1), points));
      e.status('Game cleared. All three rounds are complete.');
      e.finish();
      dom['end-stats'].textContent = `${stats.accuracy}% accuracy · ${stats.streak} best streak`;
      dom['end-prize'].textContent = prize ? `Prize won: ${PRIZES[prize]}.`
        : s.retries ? 'Clear without retries to try for a prize.' : 'Improve your accuracy and streak to win a prize.';
      document.querySelector('.marquee').inert = document.querySelector('.cabinet').inert = true;
      dom.again.focus({ preventScroll: true });
    }
  }

  function paint() {
    for (const target of s.targets) {
      const [x, y, z] = targetAt(target, s.roundTime);
      const fall = !target.hit ? 0 : reducedMotion ? Math.PI / 2 : Math.min(Math.PI / 2, (s.roundTime - target.at) * 7);
      e.set('target-' + target.id, { translation: [x, y - PLATE_LIFT, z], rotation: quat([1, 0, 0], -fall) });
    }
    e.set('gun', { translation: [COUNTER_GUN[0], COUNTER_GUN[1], COUNTER_GUN[2] + recoil], rotation: quat([0, 1, 0], (0.5 - aim[0]) * 0.8) });
    const aiming = ['practice', 'round'].includes(s.phase);
    dom.reticle.hidden = !aiming;
    if (aiming) place(dom.reticle, aim[0] * e.w, aim[1] * e.h);
    dom['drop-guide'].hidden = s.phase !== 'practice' || Boolean(s.shot);
    if (!dom['drop-guide'].hidden) {
      const p = aimPoint(), center = s.targets[0].center;
      const offset = aimFor(origin, s.targets[0], s.roundTime)[1] - center[1];
      const fraction = (center[2] - origin[2]) / (p[2] - origin[2]);
      const landing = e.project([origin[0] + (p[0] - origin[0]) * fraction, origin[1] + (p[1] - origin[1]) * fraction - offset, center[2]]);
      place(dom['drop-guide'], landing.x, landing.y);
    }
    const flying = s.shot && s.shot.age >= 0.06 && !reducedMotion;
    dom['cork-flight'].hidden = !flying;
    if (flying) {
      const point = trajectory(s.shot, s.shot.age);
      const p = e.project(point);
      place(dom['cork-flight'], p.x, p.y);
    }
    dom.impact.hidden = !s.impact || s.roundTime - s.impact.time > 0.8;
    if (!dom.impact.hidden) {
      const p = e.project(s.impact.point);
      place(dom.impact, clamp(p.x, 18, e.w - 18), clamp(p.y, 18, e.h - 18));
      dom.impact.classList.toggle('miss', !s.impact.hit);
    }
  }

  function pointerAim(event) {
    const rect = e.canvas.getBoundingClientRect();
    moveAim((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
  }

  function playAction(action) {
    if (e.frozen || e.done) return;
    e.started = true;
    e.interactionCount++;
    action();
  }

  e.canvas.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || e.auto || e.frozen) return;
    pointerAim(event);
    if (event.pointerType === 'touch') activeTouch = event.pointerId;
    else shoot();
  });
  e.canvas.addEventListener('pointermove', event => {
    if (e.auto || e.frozen || !event.isPrimary) return;
    if (event.pointerType !== 'touch' || event.pointerId === activeTouch) pointerAim(event);
  });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    e.canvas.addEventListener(name, event => {
      if (event.pointerId === activeTouch) activeTouch = null;
    });
  }
  dom.fire.onclick = () => playAction(() => shoot());
  dom['start-rounds'].onclick = () => playAction(() => openRound(0));
  dom['continue-round'].onclick = () => playAction(() => openRound(next));
  const observer = new ResizeObserver(() => {
    const { clientWidth, clientHeight } = e.canvas;
    if (e.w === clientWidth && e.h === clientHeight) return;
    e.w = clientWidth;
    e.h = clientHeight;
    e.renderer.resize();
  });
  observer.observe(e.canvas);
  window.addEventListener('pagehide', () => observer.disconnect(), { once: true });

  if (e.auto && !e.frozen) openRound(0);
  else selectTargets([makeTarget(2)]);
  refreshRecord();
  window.addEventListener('storage', event => {
    if (event.key === Arcade.PROGRESS_KEY || event.key === null || event.key === playerRecordKey()) refreshRecord();
  });
  updateBoard();
  hint();
  e.update = dt => {
    fit();
    if (!e.frozen && !e.done) {
      recoil = Math.max(0, recoil - dt * 0.42);
      const impact = advanceRange(s, dt);
      if (impact) describeImpact(impact);
      handlePhase();
      if (s.phase === 'practice' && s.targets[0].hit && s.roundTime - s.targets[0].at > 0.85) {
        s.targets[0].hit = false;
        updateBoard();
      }
      if (e.auto) {
        if (s.phase === 'break' && s.roundTime - s.impact.time >= 0.16) openRound(next);
        const target = s.phase === 'round' && s.targets.find(t => !t.hit);
        if (target && !s.shot) {
          const point = aimFor(origin, target, s.roundTime);
          const p = e.project(point);
          moveAim(p.x / e.w, p.y / e.h);
          shoot(point);
        }
      } else if (['practice', 'round'].includes(s.phase)) {
        const nudge = key => e.pressed.has(key) ? 8 : Number(e.keys.has(key)) * dt * 165;
        moveAim(aim[0] + (nudge('ArrowRight') - nudge('ArrowLeft')) / Math.max(e.w, 1),
          aim[1] + (nudge('ArrowDown') - nudge('ArrowUp')) / Math.max(e.h, 1));
        if (e.pressed.has('Space')) shoot();
      }
    }
    paint();
  };
}
