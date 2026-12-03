import { BAND_RADIUS, FINISHES, HOLD_SECONDS, POSITIONS, TARGETS, holdField, matchField, movePosition, readSetup } from './field.js';
import { PARTS, wave } from './story.js';

const STORAGE_KEY = 'fable-arcade.tarn.setup.v1';
const THREE_STAR_SECONDS = 45;
const $ = id => document.getElementById(id);
const parts = ['intro', 'calibration', 'details', 'end'];
const directions = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
const format = n => (n / 100).toFixed(2);
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

function loadSetup() {
  try { return readSetup(JSON.parse(localStorage.getItem(STORAGE_KEY)), PARTS.length); }
  catch { return readSetup(null, PARTS.length); }
}

function speakerScene(e) {
  if (!e.base) return ({ strength, position, part }) => {
    const x = position % 3 - 1, y = Math.floor(position / 3) - 1;
    const diagram = $('schematic');
    diagram.style.setProperty('--field-x', x * 20 + 'px');
    diagram.style.setProperty('--field-y', y * 8 + 'px');
    diagram.style.setProperty('--field-size', 0.4 + strength / 100);
    diagram.dataset.part = part?.label || '';
  };
  const nodes = [...e.base.values()];
  const spikes = nodes.filter(n => n.id.startsWith('spike-'));
  const caseDetails = nodes.filter(n => n.id === 'dial' || n.id.startsWith('vent-'));
  const base = e.recipe.camera;
  let spread = [0, 0, 0], finish, lastField, lastCaseDrop = 0;
  return ({ strength, position, part, finish: coat }, dt) => {
    if (finish !== coat) {
      finish = coat;
      e.set('body-shell', { material: FINISHES[finish].material });
    }
    const field = strength + ':' + position;
    if (field !== lastField) {
      lastField = field;
      const x = position % 3 - 1, y = Math.floor(position / 3) - 1;
      const mx = 0.55 * (x + y), mz = 0.55 * (y - x);
      for (const { id, translation: [px, , pz] } of spikes) {
        const d = (px - mx) ** 2 + (pz - mz) ** 2;
        e.set(id, { scale: [1, 0.11 + strength * 0.018 * Math.exp(-d * 1.3), 1] });
      }
    }
    const target = part?.spread || [0, 0, 0];
    spread = spread.map((v, i) => {
      const diff = target[i] - v;
      return reduceMotion.matches || Math.abs(diff) < 0.01 ? target[i] : v + diff * Math.min(1, dt * 9);
    });
    const [cover, coil, body] = spread;
    e.set('dome', { translation: [0, cover, 0] });
    e.set('coil', { translation: [0, 0.6 + coil, 0] });
    const caseDrop = body * 0.38;
    if (caseDrop !== lastCaseDrop) {
      lastCaseDrop = caseDrop;
      e.set('body', { translation: [0, -caseDrop, 0] });
      for (const { id, translation: [x, y, z] } of caseDetails) {
        e.set(id, { translation: [x, y - caseDrop, z] });
      }
    }
    e.camera = { ...base, target: [0, 0.7 + cover * 0.25, 0] };
  };
}

export function tarn(e) {
  const s = e.state;
  const setup = loadSetup();
  const draw = speakerScene(e);
  const strength = $('strength'), meter = $('hold-meter'), status = $('status');
  const grid = $('positions'), route = [...document.querySelectorAll('.route li')];
  const assist = $('assist'), check = $('check-field'), next = $('next-field');
  const compare = $('compare'), partNext = $('part-next'), partBack = $('part-back');
  const comparedParts = new Set();
  let phase = 'intro', stage = 0, hold = 0, locked = false, touched = false;
  let runStarted = false;
  let partIndex = 0, compared = false, revisiting = false, value = setup.strength, position = setup.position;
  let fieldFeedback = '', botAt = 0;
  s.strength = value / 100;
  s.position = position;

  function save() {
    if (e.auto || e.frozen) return;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(setup)); } catch {}
  }
  function show(panel, step) {
    phase = panel;
    parts.forEach(id => { $(id).hidden = id !== panel; });
    route.forEach((item, i) => {
      if (i === step) item.setAttribute('aria-current', 'step');
      else item.removeAttribute('aria-current');
      item.classList.toggle('passed', i < step);
    });
  }
  function focus(element) {
    if (!e.auto && !e.frozen) element.focus();
  }
  function speak(message) {
    if (status.textContent !== message) status.textContent = message;
  }
  function interact() {
    e.started = true;
    e.attract = e.auto;
    e.interactionCount++;
  }
  function tone(options) {
    if (setup.volume > 0) Arcade.sound.tone({ ...options, gain: options.gain * setup.volume / 100 });
  }
  function mark(key, points = 0) {
    if (e.frozen || e.done) return;
    s.marks ??= [];
    if (s.marks.includes(key)) return;
    s.marks.push(key);
    e.score += points;
    Arcade.mark('tarn', key);
    if (points) Arcade.score('tarn', e.score);
  }
  function fieldMatch() { return matchField(value, position, TARGETS[stage]); }
  function refreshField() {
    const target = TARGETS[stage];
    const match = fieldMatch();
    strength.value = format(value);
    strength.setAttribute('aria-valuetext', format(value));
    $('strength-value').textContent = format(value);
    $('position-value').textContent = POSITIONS[position];
    strength.disabled = locked;
    cells.forEach((cell, i) => {
      cell.tabIndex = i === position ? 0 : -1;
      cell.disabled = locked;
      cell.setAttribute('aria-pressed', String(i === position));
      cell.setAttribute('aria-label', POSITIONS[i] + (i === target.position ? ', target' : ''));
      cell.dataset.target = String(i === target.position);
      cell.textContent = i === target.position ? 'T' : '·';
    });
    check.hidden = !s.assist || locked;
    assist.disabled = locked;
    next.hidden = !locked;
    meter.hidden = $('hold-label').hidden = s.assist && !locked;
    meter.value = hold;
    if (locked) speak(s.assist ? 'Mark locked. Continue when ready.' : 'Mark locked. Let go and continue.');
    else if (fieldFeedback) speak(fieldFeedback);
    else if (match.strength !== 'match') speak('Strength is too ' + match.strength + (match.position ? '.' : '. Move the magnet to the target too.'));
    else if (!match.position) speak('Strength is in the band. Move the magnet to ' + POSITIONS[target.position].toLowerCase() + '.');
    else if (s.assist) speak('On target. Check the match when ready.');
    else if (!touched) speak('On target. Adjust the setting to start the hold, or use untimed assist.');
    else speak('On target. Hold this setting for one second.');
  }
  function adjust(newValue, newPosition) {
    if (phase !== 'calibration' || locked) return;
    interact();
    value = newValue;
    position = newPosition;
    s.strength = value / 100;
    s.position = position;
    setup.strength = value;
    setup.position = position;
    save();
    const match = fieldMatch();
    const released = hold > 0 && (match.strength !== 'match' || !match.position);
    if (released) hold = 0;
    touched = true;
    fieldFeedback = released ? 'Hold released. Move back to the target to try again.' : '';
    refreshField();
  }
  const cells = POSITIONS.map((_, i) => {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.onclick = () => adjust(value, i);
    cell.onkeydown = event => {
      const dir = directions[event.key];
      if (!dir) return;
      event.preventDefault();
      event.stopPropagation();
      const target = movePosition(i, ...dir);
      adjust(value, target);
      cells[target].focus();
    };
    grid.append(cell);
    return cell;
  });

  function showField(index) {
    stage = index;
    const target = TARGETS[index], withPosition = target.position !== undefined;
    locked = touched = false;
    fieldFeedback = '';
    hold = 0;
    show('calibration', withPosition ? 1 : 0);
    $('display-mode').textContent = withPosition ? '02 / FIELD MAP' : '01 / FIELD BENCH';
    $('scene-caption').textContent = e.base ? 'FERROFLUID SPEAKER' : 'SPEAKER DIAGRAM / 3D UNAVAILABLE';
    $('field-step').textContent = 'MARK ' + (index + 1) + ' / ' + TARGETS.length;
    $('field-title').textContent = withPosition ? 'Place the field.' : 'Set the strength.';
    const low = target.strength - BAND_RADIUS, high = target.strength + BAND_RADIUS;
    $('field-goal').textContent = 'Set strength in the band: ' + format(low) + '–' + format(high) + '.'
      + (withPosition ? ' Move the magnet to ' + POSITIONS[target.position].toLowerCase() + '.' : '');
    $('strength-rail').style.setProperty('--band-start', low + '%');
    $('strength-rail').style.setProperty('--band-size', (high - low) + '%');
    $('position-panel').hidden = !withPosition;
    next.textContent = index === TARGETS.length - 1 ? 'Open speaker' : index === 1 ? 'Map the field' : 'Next mark';
    refreshField();
    focus(withPosition && index === 2 ? cells[position] : strength);
  }
  function lockField() {
    if (locked || e.frozen) return;
    hold = HOLD_SECONDS;
    locked = true;
    mark('field-' + stage, 75);
    tone({ freq: 480 + stage * 85, dur: 0.12, gain: 0.07 });
    refreshField();
    focus(next);
  }

  function showPart(index) {
    partIndex = index;
    compared = comparedParts.has(index);
    const part = PARTS[index];
    show('details', 2);
    $('display-mode').textContent = '03 / OPEN SPEAKER';
    $('scene-caption').textContent = 'IN VIEW / ' + part.label;
    $('part-step').textContent = (revisiting ? 'REVISIT' : 'PARTS GUIDE') + ' / ' + (index + 1) + ' OF ' + PARTS.length;
    $('part-title').textContent = part.title;
    $('part-copy').textContent = part.copy;
    $('revisit-back').hidden = !revisiting;
    partBack.hidden = index === 0;
    partNext.hidden = revisiting && index === PARTS.length - 1;
    partNext.textContent = index === PARTS.length - 1 ? 'Read recap' : 'Next part';
    part.signals.forEach((label, i) => {
      const key = i === 0 ? 'a' : 'b';
      $('signal-' + key).textContent = label;
      $('wave-' + key).setAttribute('d', wave(part.cycles[i], part.amplitude?.[i]));
    });
    refreshComparison();
    savePart();
    focus(compare);
  }
  function refreshComparison() {
    $('signals').hidden = !compared;
    $('comparison').textContent = compared ? PARTS[partIndex].comparison : '';
    compare.textContent = compared ? 'Compare again' : 'Compare signals';
    partNext.disabled = !compared && !revisiting;
  }
  function savePart() {
    setup.part = partIndex;
    setup.compared = compared;
    save();
  }
  function restoreSound() {
    if (setup.sound && setup.volume > 0 && !Arcade.sound.enabled) Arcade.sound.enable();
  }
  function showRecap() {
    if (e.frozen) return;
    if (!e.done && !revisiting) e.finish();
    show('end', 3);
    $('display-mode').textContent = '04 / FIELD NOTES';
    $('scene-caption').textContent = e.base ? 'FERROFLUID SPEAKER' : 'SPEAKER DIAGRAM / 3D UNAVAILABLE';
    $('result-kicker').textContent = e.done ? 'FIELD NOTES / COMPLETE' : 'FIELD NOTES / REVISIT';
    $('result-title').textContent = e.done ? 'Speaker tuned.' : 'Speaker notes.';
    $('result-copy').textContent = e.done ? 'Four marks locked. Three parts explored. Game cleared.' : 'Review the field and the parts that shape the sound.';
    $('end-score').hidden = !e.done;
    focus($('revisit'));
  }
  function revisit() {
    interact();
    restoreSound();
    revisiting = true;
    value = setup.strength;
    position = setup.position;
    if (setup.compared && setup.part !== null) comparedParts.add(setup.part);
    showPart(setup.part ?? 0);
  }
  function updateFinish() {
    $('finish').textContent = 'Finish: ' + FINISHES[setup.finish].name;
    $('schematic').dataset.finish = FINISHES[setup.finish].material;
  }

  $('start').onclick = () => {
    runStarted = true;
    e.elapsed = 0;
    comparedParts.clear();
    interact();
    restoreSound();
    value = 15;
    position = 4;
    s.strength = value / 100;
    s.position = position;
    showField(0);
  };
  $('resume').hidden = setup.part === null;
  $('resume').onclick = $('revisit').onclick = revisit;
  $('finish').onclick = () => {
    setup.finish = (setup.finish + 1) % FINISHES.length;
    updateFinish();
    save();
  };
  updateFinish();
  $('volume').value = setup.volume;
  $('volume').oninput = event => {
    setup.volume = Number(event.target.value);
    restoreSound();
    save();
  };
  document.querySelector('.audio summary').onkeydown = event => {
    if (event.code === 'Space') event.stopPropagation();
  };
  const sound = $('sound');
  const updateSoundLabel = () => { sound.textContent = setup.sound ? 'Mute sound' : 'Enable sound'; };
  updateSoundLabel();
  sound.onclick = () => {
    setup.sound = !setup.sound;
    if (setup.sound) restoreSound();
    else Arcade.sound.mute();
    updateSoundLabel();
    save();
  };
  strength.oninput = () => adjust(Math.round(Number(strength.value) * 100), position);
  assist.onclick = () => {
    s.assist = !s.assist;
    assist.setAttribute('aria-pressed', String(s.assist));
    hold = 0;
    fieldFeedback = '';
    refreshField();
    if (s.assist) focus(check);
  };
  check.onclick = () => {
    const match = fieldMatch();
    if (match.strength === 'match' && match.position) lockField();
    else {
      fieldFeedback = 'Not on target yet. ' + (match.strength === 'match'
        ? 'Move the magnet to the target.' : 'Set strength in the band.');
      refreshField();
    }
  };
  next.onclick = () => stage < TARGETS.length - 1 ? showField(stage + 1) : showPart(0);
  compare.onclick = () => {
    restoreSound();
    const part = PARTS[partIndex];
    part.tones.forEach((freq, i) => tone({ freq, delay: i * 0.39, dur: 0.28, gain: part.gains?.[i] ?? 0.06 }));
    if (!revisiting) mark('part-' + part.label.toLowerCase());
    comparedParts.add(partIndex);
    compared = true;
    refreshComparison();
    savePart();
  };
  partBack.onclick = () => showPart(partIndex - 1);
  partNext.onclick = () => partIndex < PARTS.length - 1 ? showPart(partIndex + 1) : showRecap();
  $('revisit-back').onclick = showRecap;

  e.update = dt => {
    if (!runStarted) e.elapsed = 0;
    if (e.auto && !e.frozen && !e.done && e.t >= botAt) {
      botAt = e.t + 0.32;
      if (phase === 'intro') $('start').click();
      else if (phase === 'calibration') {
        if (locked) next.click();
        else if (!touched) adjust(TARGETS[stage].strength, TARGETS[stage].position ?? position);
      } else if (phase === 'details') {
        if (!compared) compare.click();
        else partNext.click();
      }
    }
    if (phase === 'calibration' && touched && !locked && !s.assist) {
      const nextHold = holdField(hold, dt, fieldMatch());
      if (nextHold !== hold) {
        hold = nextHold;
        meter.value = hold;
        if (hold >= HOLD_SECONDS) lockField();
      }
    }
    const part = phase === 'details' ? PARTS[partIndex] : null;
    const preview = part ? (part.label === 'FLUID' && compared ? 85 : part.strength) : value;
    draw({ strength: preview, position, part, finish: setup.finish }, dt);
  };
  e.update(0);
}

export function fallback() {
  $('stage').hidden = true;
  $('schematic').removeAttribute('hidden');
  $('scene-caption').textContent = 'SPEAKER DIAGRAM / 3D UNAVAILABLE';
  const params = new URLSearchParams(location.search);
  const e = {
    state: {}, score: 0, interactionCount: 0, elapsed: 0, t: 0,
    auto: params.get('auto') === '1',
    frozen: params.has('t'),
    finish() {
      if (e.done || e.frozen) return;
      e.done = true;
      const seconds = Math.round(e.elapsed);
      const stars = e.elapsed <= THREE_STAR_SECONDS ? 3 : e.elapsed <= THREE_STAR_SECONDS * 2 ? 2 : 1;
      Arcade.complete('tarn', { score: e.score, stars, seconds });
      $('end-score').textContent = stars + '/3 stars. ' + e.score + ' points. ' + seconds + ' seconds.';
    },
  };
  $('restart').onclick = $('again').onclick = () => location.reload();
  $('back').onclick = $('exit').onclick = () => Arcade.exit();
  tarn(e);
  if (!e.frozen) Arcade.start('tarn');
  let last;
  document.addEventListener('visibilitychange', () => { last = undefined; });
  function frame(now) {
    const rawDt = last === undefined || document.hidden || e.frozen ? 0 : (now - last) / 1000;
    const dt = Math.min(0.1, rawDt);
    last = now;
    e.t += dt;
    if (!e.done && (e.started || e.auto)) e.elapsed += rawDt;
    e.update(dt);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
