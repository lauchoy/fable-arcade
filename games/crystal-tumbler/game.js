import { boot, clamp, mix, quat } from '../shared/scene-runtime.js';

const LIMIT = 3.14;
const HOLD = 0.8;
const FACETS = 6;
const SETTINGS = [
  { name: 'Rim', angle: 0.4, tolerance: 0.18, facet: null },
  { name: 'Fan', angle: -1.5, tolerance: 0.14, facet: 2 },
  { name: 'Crown', angle: 2.4, tolerance: 0.1, facet: 5 },
];
const VIEWS = [
  { name: 'Table', eye: [3.6, 4.65, 4.8], target: [0, 0.84, 0] },
  { name: 'Above', eye: [0.3, 6.4, 0.8], target: [0, 0.73, 0] },
  { name: 'Rim', eye: [0.2, 2.1, 5.3], target: [0, 1.03, 0] },
  { name: 'Detail', eye: [2.8, 2.8, 3.4], target: [0, 1.24, 0] },
];
const SAVE = 'fable-arcade.crystal-settings.v1';
const byId = id => document.getElementById(id);
const matchesLight = (angle, setting) => Math.abs(angle - setting.angle) <= setting.tolerance + 1e-9;

function savedSettings() {
  try {
    const values = JSON.parse(localStorage.getItem(SAVE));
    if (values?.length === SETTINGS.length && SETTINGS.every((setting, i) => {
      const value = values[i];
      return Number.isFinite(value?.angle) && matchesLight(value.angle, setting)
        && Number.isInteger(value.facet) && value.facet >= 0 && value.facet < FACETS
        && (setting.facet === null || value.facet === setting.facet);
    })) return values;
  } catch {}
  return null;
}

function crystal(e) {
  const s = e.state;
  Object.assign(s, { angle: -0.9, stage: 0, hold: 0, ice: 0, facet: 0 });
  let rawAngle = s.angle;
  let yaw = 0;
  let view = clamp(Math.trunc(Number(e.params.get('view')) || 1), 1, VIEWS.length) - 1;
  let reveal = -1, inspecting = false, chosen = -1;
  let saved = savedSettings();
  const arrangements = [];
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const dock = document.querySelector('.dock');
  const tools = document.querySelector('.tools');
  const end = byId('end');
  const markers = [...byId('settings').children];
  const status = byId('status'), collection = byId('collection');
  const targetArc = byId('target-arc'), lightMarker = byId('light-marker');
  const bar = byId('hold').firstElementChild;
  const bubbles = [...e.base.values()].filter(node => node.id.startsWith('bubble-'));
  const dialPosition = angle => (angle + LIMIT) / (2 * LIMIT);
  e.hint('Move the light into the marked arc. Hold it there to save a setting.');

  function setLight(angle) {
    rawAngle = clamp(angle, -LIMIT, LIMIT);
    s.angle = Math.round(rawAngle * 100) / 100;
    if (light.valueAsNumber !== s.angle) light.value = s.angle;
    if (SETTINGS[s.stage] && !matchesLight(s.angle, SETTINGS[s.stage])) s.hold = 0;
  }

  function setFacet(facet) {
    s.facet = facet % FACETS;
    s.ice = s.facet * Math.PI / 3;
    ice.textContent = 'Turn ice · ' + (s.facet + 1);
    ice.setAttribute('aria-label', 'Turn ice, face ' + (s.facet + 1) + ' of 6');
    if (SETTINGS[s.stage]?.facet != null && s.facet !== SETTINGS[s.stage].facet) s.hold = 0;
  }

  const light = e.range('Light angle', -LIMIT, LIMIT, 0.01, s.angle, setLight);
  light.setAttribute('aria-describedby', 'target status');
  const ice = e.button('Turn ice', () => setFacet(s.facet + 1));
  setFacet(0);
  const viewButtons = VIEWS.map(({ name }, i) => e.button(name, () => selectView(i), byId('views')));
  function selectView(i) {
    view = i;
    yaw = 0;
    viewButtons.forEach((button, j) => button.setAttribute('aria-pressed', String(i === j)));
  }
  selectView(view);
  light.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat) return;
    const index = VIEWS.findIndex((_, i) => event.code === 'Digit' + (i + 1));
    if (index < 0) return;
    event.preventDefault();
    selectView(index);
  });

  function loadArrangement(i) {
    const value = (saved || arrangements)[i];
    setLight(value.angle);
    setFacet(value.facet);
    chosen = i;
  }

  const openSaved = e.button('Open saved settings', () => {
    loadArrangement(2);
    enterInspection();
  }, collection);
  const savedButtons = SETTINGS.map(({ name }, i) => e.button(name, () => loadArrangement(i), collection));
  const replay = e.button('Replay reveal', () => showReveal(), collection);
  collection.hidden = !saved;
  savedButtons.forEach(button => { button.hidden = true; });
  replay.hidden = true;

  function updateStage() {
    markers.forEach((marker, i) => {
      if (i === s.stage && !inspecting) marker.setAttribute('aria-current', 'step');
      else marker.removeAttribute('aria-current');
      marker.toggleAttribute('data-complete', inspecting || i < s.stage);
    });
    const setting = SETTINGS[s.stage];
    if (inspecting || !setting) {
      byId('setting').textContent = inspecting ? 'Free inspection' : 'Study complete';
      byId('target').textContent = '';
      targetArc.style.display = 'none';
      byId('hold').hidden = true;
      return;
    }
    byId('setting').textContent = setting.name + ' light';
    byId('target').textContent = 'Target ' + setting.angle.toFixed(2) + ' rad';
    const offset = dialPosition(setting.angle - setting.tolerance) * 100;
    const width = setting.tolerance / LIMIT * 100;
    targetArc.setAttribute('stroke-dasharray', `0 ${offset} ${width} 100`);
  }

  function enterInspection() {
    reveal = -1;
    inspecting = true;
    end.hidden = true;
    dock.inert = false;
    tools.inert = false;
    delete document.body.dataset.revealing;
    e.hint('Move the light, turn the ice, or revisit a saved setting.');
    openSaved.hidden = true;
    collection.hidden = false;
    savedButtons.forEach(button => { button.hidden = false; });
    replay.hidden = false;
    updateStage();
    light.focus({ preventScroll: true });
  }

  function showReveal(scored = false) {
    loadArrangement(2);
    selectView(0);
    reveal = 0;
    dock.inert = true;
    tools.inert = true;
    document.body.dataset.revealing = '';
    byId('end-score').hidden = !scored;
    end.hidden = false;
    byId('inspect').focus({ preventScroll: true });
  }

  byId('inspect').addEventListener('click', enterInspection);
  end.addEventListener('keydown', event => {
    if (event.key === 'Escape') enterInspection();
    if (event.key !== 'Tab') return;
    const first = byId('inspect'), last = byId('exit');
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });
  e.canvas.addEventListener('pointermove', event => {
    if (reveal >= 0 || event.pointerType === 'touch') return;
    if (event.buttons & 2) setLight(rawAngle + event.movementX * 0.012);
    else if (event.buttons & 1) yaw += event.movementX * 0.006;
  });
  e.touchLook = dx => { if (reveal < 0) yaw += dx * 0.006; };

  let lastView = '', lastLight = '';
  function draw() {
    const progress = reveal < 0 ? 0 : motion.matches ? 1 : Math.min(1, reveal / 1.5);
    const eased = progress * progress * (3 - 2 * progress);
    const fov = e.w < 480 ? 44 : 36;
    const cameraKey = [view, yaw, eased, fov].join();
    if (lastView !== cameraKey) {
      lastView = cameraKey;
      const preset = VIEWS[view];
      const turn = yaw + eased * 0.36;
      const radius = 1 - eased * 0.11;
      const [x, y, z] = preset.eye;
      e.camera = {
        eye: [(x * Math.cos(turn) + z * Math.sin(turn)) * radius, y + eased * 0.58,
          (z * Math.cos(turn) - x * Math.sin(turn)) * radius],
        target: preset.target, fov,
      };
    }
    const lightKey = [s.angle, s.ice, eased].join();
    if (lastLight === lightKey) return;
    lastLight = lightKey;
    e.rotate('ice', [0, 1, 0], s.ice);
    const offset = [0.26 * Math.cos(s.ice), 0.26 * Math.sin(s.ice)];
    e.set('ice', { translation: [offset[0], 1.45, offset[1]] });
    for (const [i, bubble] of bubbles.entries()) {
      const turn = i * 2.4 + s.ice, radius = 0.035 * i;
      e.set(bubble.id, { translation: [offset[0] + Math.cos(turn) * radius, 1.55 + i * 0.031,
        offset[1] + Math.sin(turn) * radius] });
    }
    e.light = {
      ...e.scene.environment,
      lightDirection: [Math.cos(s.angle) * 5, 4, Math.sin(s.angle) * 5],
      ambientIntensity: 0.42,
      keyIntensity: 0.95 + eased * 0.85,
    };
    for (let i = 0; i < 24; i++) {
      const spoke = i / 24 * Math.PI * 2;
      const a = spoke + s.angle + s.ice * 0.58;
      const fan = (1 + Math.cos(spoke * 3 + s.ice)) / 2;
      const spread = 1.16 + (i % 3) * 0.28 + fan * 0.35 + eased * 0.32;
      e.set('caustic-' + i, {
        translation: [Math.cos(a) * spread, 0.008, Math.sin(a) * spread],
        rotation: quat([0, 1, 0], -a),
        scale: [0.018 + eased * 0.012, 0.006, 0.17 + fan * 0.39 + eased * 0.37],
      });
    }
  }

  let lastAngle, lastHold;
  function feedback() {
    if (lastAngle !== s.angle) {
      lastAngle = s.angle;
      const position = (dialPosition(s.angle) * 2 - 1) * Math.atan2(108, 81);
      lightMarker.setAttribute('cx', 120 + 135 * Math.sin(position));
      lightMarker.setAttribute('cy', 137 - 135 * Math.cos(position));
      byId('bearing').textContent = 'Light ' + s.angle.toFixed(2) + ' rad';
    }
    if (lastHold !== s.hold) {
      lastHold = s.hold;
      bar.style.transform = 'scaleX(' + Math.min(1, s.hold / HOLD) + ')';
    }
    let text;
    if (inspecting) text = chosen < 0 ? 'Explore any angle or ice face.' : SETTINGS[chosen].name + ' setting loaded.';
    else if (s.stage === SETTINGS.length) text = 'All three settings complete.';
    else {
      const setting = SETTINGS[s.stage];
      const lightReady = matchesLight(s.angle, setting);
      const iceReady = setting.facet === null || s.facet === setting.facet;
      text = !iceReady ? 'Turn ice to face ' + (setting.facet + 1) + ' of 6. ' + (lightReady ? 'Light matches.' : 'Move the light into the arc.')
        : !lightReady ? (setting.facet === null ? '' : 'Ice matches. ') + 'Move the light into the arc.'
          : setting.facet === null ? 'Light matches. Hold steady.' : 'Both in place. Hold steady.';
    }
    if (status.textContent !== text) e.status(text);
  }

  updateStage();
  e.update = dt => {
    if (reveal >= 0) reveal = Math.min(1.5, reveal + dt);
    else {
      const direction = Number(e.keys.has('ArrowRight')) - Number(e.keys.has('ArrowLeft'));
      if (direction) setLight(rawAngle + direction * dt);
      if (e.pressed.has('Space')) setFacet(s.facet + 1);
      VIEWS.forEach((_, i) => { if (e.pressed.has('Digit' + (i + 1))) selectView(i); });
      if (inspecting && chosen >= 0) {
        const value = (saved || arrangements)[chosen];
        if (s.angle !== value.angle || s.facet !== value.facet) chosen = -1;
      }
    }
    const setting = SETTINGS[s.stage];
    if (!inspecting && setting && !e.frozen) {
      if (e.auto) {
        setLight(mix(rawAngle, setting.angle, Math.min(1, dt * 8)));
        if (setting.facet !== null && s.facet !== setting.facet) setFacet(setting.facet);
      }
      const matching = matchesLight(s.angle, setting) && (setting.facet === null || s.facet === setting.facet);
      s.hold = (e.started || e.auto) && matching ? s.hold + dt : 0;
      if (s.hold >= HOLD) {
        arrangements.push({ angle: s.angle, facet: s.facet });
        e.mark('light-' + s.stage, 250);
        s.stage++;
        s.hold = 0;
        updateStage();
        if (s.stage === SETTINGS.length) {
          saved = arrangements;
          if (!e.auto) {
            try { localStorage.setItem(SAVE, JSON.stringify(arrangements)); } catch {}
          }
          e.finish();
          showReveal(true);
        }
      }
    }
    draw();
    feedback();
  };
}

boot('crystal-tumbler', crystal).then(e => {
  byId('loading').hidden = true;
  if (!e.auto && !e.frozen && document.activeElement === document.body) {
    byId('controls').querySelector('input').focus({ preventScroll: true });
  }
}).catch(error => {
  console.error(error);
  byId('loading').textContent = 'The 3D scene could not start. This game needs WebGL2.';
  byId('loading').append(byId('restart'));
  byId('restart').onclick = () => location.reload();
});
