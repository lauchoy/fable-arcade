import { clamp, quat } from '../shared/scene-runtime.js';
import { hasCombThread, updateCombCaustic } from './asset-loader.js';
import { aimPour, CLEAN_LIMIT, inMouth, landing, LIMIT, newPour, RECIPES, recipeRecord, STEP, tickPour } from './pour.js';

const byId = id => document.getElementById(id);
const percent = amount => Math.round(amount * 100) + '%';
const harvestScore = results => results.reduce((total, result) => total + (result ? 250 + (result.clean ? 50 : 0) : 0), 0);

export function comb(e) {
  const s = e.state;
  const progress = e.auto || e.frozen ? null : Arcade.state('comb');
  const records = RECIPES.map(recipe => recipeRecord(progress?.checkpoints ?? [], recipe));
  const firstUnfilled = records.findIndex(record => !record.filled);
  const restartRequested = e.params.has('replay') || (window.parent !== window && e.params.has('r'));
  const replay = restartRequested || (window.parent !== window && progress?.completed);
  if (restartRequested) {
    const url = new URL(location.href);
    url.searchParams.delete('replay');
    url.searchParams.delete('r');
    history.replaceState(null, '', url.href);
  }
  const completed = replay ? 0 : firstUnfilled < 0 ? RECIPES.length : firstUnfilled;
  const archived = progress?.completed && completed === RECIPES.length;
  const results = records.map((record, index) => index < completed ? record : null);
  s.marks = RECIPES.slice(0, completed).flatMap((recipe, index) =>
    records[index].clean ? ['recipe-' + recipe.id, 'clean-' + recipe.id] : ['recipe-' + recipe.id]);
  e.score = harvestScore(results);

  const exhibitButtons = RECIPES.map((recipe, index) => e.button(recipe.name, () => selectExhibit(index), byId('exhibits')));
  const actions = byId('actions');
  e.button('← Left', () => steer(-1), actions);
  const pourButton = e.button('Start pouring', togglePour, actions);
  e.button('Right →', () => steer(1), actions);
  const retry = e.button('Retry jar', () => {
    load(s.recipeIndex);
    if (!e.auto) pourButton.focus();
  }, byId('jar-actions'));
  const next = e.button('Next recipe', archived ? showArchivedRecap : advance, byId('jar-actions'));
  const view = e.range('Jar view', 0, 100, 1, 0, setView);
  byId('view-control').append(view.parentElement);
  const restart = byId('restart');
  restart.onclick = byId('again').onclick = () => {
    const url = new URL(location.href);
    url.searchParams.set('replay', '1');
    location.assign(url.href);
  };
  byId('inspect').onclick = () => {
    byId('end').hidden = true;
    document.querySelector('main').inert = false;
    selectExhibit(s.recipeIndex);
    exhibitButtons[s.recipeIndex].focus();
  };
  byId('view-recap').onclick = event => {
    event.preventDefault();
    showRecap();
  };

  let exhibit = null, audioAt = 0, lastStatus = '', lastFill = '', lastSpill = '', wasPoured = false;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const glass = e.base.get('jar');
  const viewPresets = [0, 25, 50, 75];

  e.hint('Nudge the dipper until the thread is over the jar. Fill all three recipes.');
  e.camera.target = [0, 2.05, 0];
  e.camera.fov = 41;
  e.set('lid', { translation: [0, 0.03, 0], scale: [2.60, 0.10, 1.54] });
  setView(viewPresets[clamp(Math.trunc(Number(e.params.get('view')) || 1), 1, 4) - 1]);
  load(Math.min(completed, RECIPES.length - 1));
  if (completed === RECIPES.length) {
    s.phase = 'ready';
    s.fill = 1;
    refreshRecipe();
    feedback();
  }

  function setView(value) {
    s.view = clamp(value, 0, 100);
    view.value = s.view;
    view.setAttribute('aria-valuetext', Math.round(s.view * 3.6) + ' degrees');
    e.rotate('jar', [0, 1, 0], 0.5 + s.view * 0.02 * Math.PI);
  }

  function load(index) {
    exhibit = null;
    wasPoured = false;
    s.recipeIndex = index;
    s.phase = 'work';
    s.puddles = [0, 0];
    Object.assign(s, newPour(RECIPES[index]));
    refreshRecipe();
    feedback();
  }

  function selectExhibit(index) {
    if (!records[index].filled || s.pouring) return;
    exhibit = exhibit === index && !e.done ? null : index;
    refreshRecipe();
    feedback();
  }

  function refreshRecipe() {
    const index = exhibit ?? s.recipeIndex;
    const recipe = RECIPES[index];
    const inspecting = exhibit !== null;
    const ready = s.phase === 'ready';
    const playable = !inspecting && !e.done;
    byId('recipe-number').textContent = (inspecting ? 'Jar exhibit' : 'Recipe ' + (index + 1) + ' of ' + RECIPES.length);
    byId('recipe-title').textContent = recipe.name;
    byId('recipe-note').textContent = inspecting ? recipe.exhibit : recipe.note;
    byId('aim-panel').hidden = !playable || ready;
    actions.hidden = !playable || ready;
    next.hidden = !playable || !ready;
    next.textContent = index === RECIPES.length - 1 ? 'See harvest recap' : 'Next recipe';
    retry.hidden = !playable || !wasPoured;
    byId('mouth').style.width = (recipe.opening / LIMIT * 100) + '%';
    const width = recipe.opening / RECIPES[0].opening * 0.62 + 0.38;
    e.set('jar', { scale: [width, glass.scale[1], width] });
    for (let i = 0; i < records.length; i++) {
      const button = exhibitButtons[i];
      button.disabled = !records[i].filled || s.pouring;
      button.setAttribute('aria-pressed', String(exhibit === i));
    }
    byId('bench').classList.toggle('inspecting', inspecting);
    byId('return-recipe').hidden = !inspecting || e.done;
    byId('view-recap').hidden = !e.done;
  }

  byId('return-recipe').onclick = () => {
    exhibit = null;
    refreshRecipe();
    feedback();
    (s.phase === 'ready' ? next : pourButton).focus();
  };

  function steer(direction) {
    if (!e.done && exhibit === null && s.phase === 'work') aimPour(s, direction);
  }

  function togglePour() {
    if (e.done || e.frozen || exhibit !== null || s.phase !== 'work') return;
    s.pouring = !s.pouring;
    wasPoured = true;
    audioAt = e.t;
    refreshRecipe();
    feedback();
  }

  function seal() {
    const recipe = RECIPES[s.recipeIndex];
    const clean = s.spill <= CLEAN_LIMIT;
    s.phase = 'ready';
    results[s.recipeIndex] = { filled: true, clean };
    records[s.recipeIndex] = { filled: true, clean: clean || records[s.recipeIndex].clean };
    e.score = harvestScore(results);
    e.mark('recipe-' + recipe.id, 0);
    if (clean) e.mark('clean-' + recipe.id, 0);
    refreshRecipe();
    if (!e.auto) next.focus();
  }

  function advance() {
    if (s.phase !== 'ready' || exhibit !== null || e.done) return;
    if (s.recipeIndex < RECIPES.length - 1) {
      load(s.recipeIndex + 1);
      if (!e.auto) pourButton.focus();
      return;
    }
    e.finish();
    renderRecap();
  }

  function showArchivedRecap() {
    e.done = true;
    byId('end-score').textContent = progress.stars + '/3 stars. ' + e.score + ' points. ' + progress.seconds + ' seconds.';
    renderRecap();
  }

  function renderRecap() {
    const recap = byId('recap');
    recap.replaceChildren(...RECIPES.map((recipe, index) => {
      const item = document.createElement('li');
      item.textContent = recipe.name + ': ' + (results[index].clean ? 'Clean pour' : 'Jar filled');
      return item;
    }));
    showRecap();
  }

  function showRecap() {
    byId('end').hidden = false;
    document.querySelector('main').inert = true;
    if (!e.auto) byId('inspect').focus();
  }

  function feedback() {
    const recipe = RECIPES[s.recipeIndex];
    const centered = inMouth(s, recipe);
    const direction = s.streamX < 0 ? 'right' : 'left';
    const status = exhibit !== null ? (records[exhibit].clean ? 'Exhibit open. Clean pour earned.' : 'Exhibit open. Jar filled.')
      : s.phase === 'ready' ? (results[s.recipeIndex].clean ? 'Jar sealed. Clean pour earned.' : 'Jar sealed. Try again for a clean pour.')
      : s.pouring ? (centered ? 'Pouring into the jar.' : 'Spilling into the tray. Move ' + direction + '.')
      : centered ? 'Centered. Ready to pour.' : 'Move ' + direction + ' to center the thread.';
    if (status !== lastStatus) { e.status(status); lastStatus = status; }
    const fill = percent(exhibit === null ? s.fill : 1);
    const spill = exhibit === null ? percent(s.spill) : '—';
    if (fill !== lastFill) { byId('fill-value').textContent = fill; byId('fill-meter').value = parseInt(fill, 10); lastFill = fill; }
    if (spill !== lastSpill) { byId('spill-value').textContent = spill; lastSpill = spill; }
    const aim = byId('aim-track');
    aim.dataset.aligned = String(centered);
    aim.style.setProperty('--landing', 50 + clamp(s.streamX / LIMIT, -1, 1) * 50 + '%');
    const label = s.pouring ? 'Pause pour' : s.fill || s.spill ? 'Resume pour' : 'Start pouring';
    if (pourButton.textContent !== label) pourButton.textContent = label;
  }

  function draw(recipe) {
    const inspecting = exhibit !== null;
    const centered = inMouth(s, recipe);
    const fill = inspecting ? 1 : s.fill;
    const x = inspecting ? 0 : s.aim;
    const height = fill * 1.52;
    updateCombCaustic(e, fill);
    e.set('fill', { translation: [0, 0.23 + height / 2, 0], scale: [0.80, Math.max(0.001, height), 0.80] });
    e.set('dipper', { translation: [x + 0.3, 4.05, 0] });
    for (let i = 0; i < 5; i++) e.set('dipper-ring-' + i, { translation: [x, 3.7 + i * 0.1, 0] });
    const pouring = s.pouring && !inspecting;
    const bottom = centered ? 0.23 + height : 0.14;
    const top = 3.7;
    const meshThread = hasCombThread(e);
    const step = (top - bottom) / 15;
    const threadX = t => s.streamX + (x - s.streamX) * t * t
      + (motion.matches ? 0 : Math.sin(e.t * 8 - 2 * t) * Math.sin(Math.PI * t) * 0.013);
    for (let i = 0; i < 16; i++) {
      const t = i / 15;
      const node = 'thread-' + i;
      if (pouring && meshThread && i < 15) {
        const from = threadX(t), to = threadX(t + 1 / 15);
        const dx = to - from;
        const taper = 0.94 + 0.16 * t;
        e.set(node, {
          translation: [(from + to) / 2, bottom + (i + 0.5) * step, 0],
          rotation: quat([0, 0, 1], -Math.atan2(dx, step)),
          scale: [0.05 * taper, Math.hypot(dx, step), 0.05 * taper],
        });
      } else if (pouring && !meshThread) {
        const ripple = motion.matches ? 0 : Math.sin(e.t * 8 - i * 0.7) * 0.022;
        e.set(node, {
          translation: [s.streamX + (x - s.streamX) * t * t + ripple, bottom + (top - bottom) * t, 0],
          rotation: e.base.get(node).rotation,
        });
        e.scale(node, [1.15, (top - bottom) / 1.6, 1.15]);
      } else {
        e.hide(node);
      }
    }
    for (let i = 0; i < 2; i++) {
      const size = inspecting ? 0 : Math.min(0.52, Math.sqrt(s.puddles[i]) * 0.9);
      e.set('thread-' + (16 + i), {
        translation: [i === 0 ? -1.37 : 1.37, 0.092, 0],
        scale: [Math.max(0.0001, size), size ? 0.012 : 0.0001, Math.max(0.0001, size * 0.72)],
      });
    }
  }

  e.wheel = delta => setView(s.view + Math.sign(delta) * 10);
  window.addEventListener('keydown', event => {
    if (event.target.matches?.('input, textarea, select')) return;
    if (event.code === 'ArrowLeft') steer(-1);
    if (event.code === 'ArrowRight') steer(1);
  });
  e.update = dt => {
    const recipe = RECIPES[s.recipeIndex];
    if (!e.done && !e.frozen && exhibit === null && s.phase === 'work') {
      if (e.auto) {
        const offset = landing(s, recipe);
        if (Math.abs(offset) > STEP / 2) steer(-Math.sign(offset));
        if (!s.pouring && inMouth(s, recipe)) pourButton.click();
      }
      const spillBefore = s.spill;
      tickPour(s, recipe, dt);
      s.puddles[s.streamX < 0 ? 0 : 1] += s.spill - spillBefore;
      if (s.fill === 1) seal();
      if (s.pouring && dt > 0 && e.t >= audioAt && Arcade.sound.enabled) {
        const centered = inMouth(s, recipe);
        Arcade.sound.noise({ freq: centered ? 630 : 940, dur: 0.46, gain: 0.023 });
        audioAt = e.t + 0.35;
      }
    } else if (e.auto && s.phase === 'ready' && !e.done) next.click();
    draw(recipe);
    feedback();
  };
}
