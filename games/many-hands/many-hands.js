import { BEATS, CHAPTERS, HELPERS, JOBS, beatAt, canStart, chapterWait, firstText, nextBeatTime, nextJob, waitText } from './plan.js';

const TUNE = [523.25, 659.25, 783.99, 659.25, 587.33, 698.46, 880, 1046.5];
const GATHER = 1, NOTE_GAP = 0.45, FINALE_END = GATHER + TUNE.length * NOTE_GAP + 0.9;
const MOTION_KEY = 'fable-arcade.many-hands.motion.v1';
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const mix = (a, b, t) => a + (b - a) * t;
const ease = t => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a.map((v, i) => mix(v, b[i], t));
const yaw = angle => [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)];
const facing = (from, to) => Math.atan2(to[0] - from[0], to[2] - from[2]);

function storage(key, value) {
  try {
    if (value === undefined) return JSON.parse(localStorage.getItem(key) || 'null');
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch { return null; }
}

export function manyHands(e) {
  const s = e.state;
  const bookmarkKey = 'fable-arcade.many-hands.bookmark.v1.' + Arcade.player().id;
  const live = !e.auto && !e.frozen;
  s.jobs = JOBS.map(() => null);
  s.completed = 0; s.paused = false; s.freePlay = false; s.clock = 0; s.ring = 0;
  s.finale = null; s.captions = []; s.replaying = false;
  const savedMotion = storage(MOTION_KEY);
  s.reduceMotion = savedMotion === null ? matchMedia('(prefers-reduced-motion: reduce)').matches : savedMotion;

  const geo = JOBS.map(job => {
    const i = job.helper, home = [...e.base.get('helper-' + i).translation];
    const { translation: bench, scale } = e.base.get('workbench-' + i);
    // Stand in front of the bench face nearest the box, clear of the tabletop.
    const front = Math.sign(bench[2]) * (scale[2] / 2 + 0.4);
    const angle = Math.atan2(home[2], home[0]);
    return {
      home, rest: [...e.base.get('part-' + i).translation],
      bench: [bench[0], 0, bench[2]], spot: [bench[0], 0, bench[2] - front],
      drop: [Math.cos(angle) * 1.75, 0, Math.sin(angle) * 1.3],
      gather: [Math.cos(angle) * 1.95, 0, Math.sin(angle) * 1.5],
      slot: [Math.cos(angle) * 0.78, 0.9, Math.sin(angle) * 0.45],
    };
  });

  const done = () => new Set(JOBS.filter((_, k) => s.jobs[k]?.done).map(job => job.id));
  const started = () => new Set(JOBS.filter((_, k) => s.jobs[k]).map(job => job.id));
  const running = () => s.jobs.some(job => job && job.time < BEATS.back);

  function caption(text) {
    if (s.captions[0] === text) return;
    s.captions.unshift(text); s.captions.length = Math.min(s.captions.length, 3);
    captionList.replaceChildren(...s.captions.map((line, k) => {
      const li = document.createElement('li'); li.textContent = line; if (k) li.className = 'old'; return li;
    }));
  }

  function nudge(k, text) {
    caption(text);
    const b = jobButtons[k]; b.classList.remove('nudge'); void b.offsetWidth; b.classList.add('nudge');
  }

  function send(k, fromPlayer = true) {
    const job = JOBS[k], have = done();
    if (s.finale || e.done) return;
    if (s.jobs[k]) return fromPlayer && nudge(k, s.jobs[k].done ? `${job.name} is done.` : `${HELPERS[job.helper]} is busy.`);
    if (!canStart(job, have, s.freePlay)) return nudge(k, `${HELPERS[job.helper]} waits. ${firstText(job, have)}`);
    s.jobs[k] = { time: 0, done: false, beat: -1 };
    e.sound(300 + job.helper * 50);
    caption(`${HELPERS[job.helper]} walks to the bench.`);
    if (s.paused) setPaused(false);
  }

  function setPaused(value) {
    s.paused = value;
    pause.textContent = value ? 'Resume' : 'Pause';
    pause.setAttribute('aria-pressed', String(value));
    caption(value ? 'The film pauses.' : 'The film plays.');
  }

  function step() {
    if (!s.paused) setPaused(true);
    s.jobs.forEach(job => { if (job && job.time < BEATS.back) job.time = nextBeatTime(job.time); });
    if (s.finale !== null && s.finale < FINALE_END) {
      const note = s.finale < GATHER ? 0 : Math.floor((s.finale - GATHER) / NOTE_GAP) + 1;
      s.finaleStep = Math.min(FINALE_END, GATHER + note * NOTE_GAP);
    }
    s.stepping = true;
  }

  function toggle(button, key, label) {
    s[key] = !s[key];
    button.setAttribute('aria-pressed', String(s[key]));
    caption(label(s[key]));
  }

  // Job board: one row per chapter, the job buttons stay inside #controls.
  const controls = document.querySelector('#controls');
  const chapterRows = CHAPTERS.map((name, c) => {
    const row = document.createElement('section'); row.className = 'chapter';
    row.innerHTML = `<h3><span class="chapter-num">${c + 1}</span> ${name}</h3><p class="chapter-wait"></p><div class="jobs"></div>`;
    controls.append(row); return row;
  });
  const jobButtons = JOBS.map((job, k) => {
    const b = e.button(job.name, () => send(k), chapterRows[job.chapter].querySelector('.jobs'));
    b.className = 'job'; b.dataset.job = job.id;
    b.innerHTML = `<span class="job-name">${job.name}</span><span class="job-who">${HELPERS[job.helper]}</span><span class="job-state"></span>`;
    b.addEventListener('animationend', () => b.classList.remove('nudge'));
    return b;
  });
  // Space pauses the film even when a job button has focus, instead of pressing that job again.
  for (const type of ['keydown', 'keyup']) controls.addEventListener(type, event => {
    if (event.code !== 'Space' || !event.target.closest('button.job')) return;
    event.preventDefault();
    if (type === 'keydown' && !event.repeat) setPaused(!s.paused);
  });
  const tools = document.querySelector('#film-tools');
  const pause = e.button('Pause', () => setPaused(!s.paused), tools);
  pause.setAttribute('aria-pressed', 'false');
  const stepButton = e.button('Step', step, tools);
  stepButton.title = 'Pause and move each helper to the next beat';
  const free = e.button('Free play', () => toggle(free, 'freePlay', on => on ? 'Free play: send any helper.' : 'Plan mode: follow the job order.'), tools);
  free.setAttribute('aria-pressed', 'false');
  const motion = e.button('Reduce motion', () => { toggle(motion, 'reduceMotion', on => on ? 'Motion reduced.' : 'Full motion.'); storage(MOTION_KEY, s.reduceMotion); }, tools);
  motion.setAttribute('aria-pressed', String(s.reduceMotion));
  const captionList = document.querySelector('#captions');
  const pips = [...document.querySelectorAll('#progress .pip')];
  const statusEl = document.querySelector('#status');
  const say = text => { if (statusEl.textContent !== text) statusEl.textContent = text; };

  const replays = document.querySelector('#replays');
  e.button('Play the tune again', () => { s.finale = GATHER - 0.01; setPaused(false); caption('The music box plays again.'); }, replays);
  CHAPTERS.forEach((name, c) => e.button('Replay ' + name.toLowerCase(), () => replay(c), replays));
  function replay(c) {
    s.replaying = true;
    JOBS.forEach((job, k) => { if (job.chapter === c) s.jobs[k] = { time: 0, done: true, beat: -1, replay: true }; });
    s.finale = FINALE_END; setPaused(false);
    caption(`Replay: ${CHAPTERS[c]}.`);
  }

  const restart = document.querySelector('#restart');
  restart.onclick = () => { storage(bookmarkKey, null); location.reload(); };

  // The arcade's Restart loads the frame with ?r=, which starts a fresh run once; later reloads resume.
  if (live && e.params.has('r')) {
    storage(bookmarkKey, null);
    const url = new URL(location.href);
    url.searchParams.delete('r');
    history.replaceState(history.state, '', url);
  }
  if (live) {
    const saved = storage(bookmarkKey);
    const ids = new Set(Array.isArray(saved?.done) ? saved.done : []);
    JOBS.forEach((job, k) => {
      if (!ids.has(job.id)) return;
      s.jobs[k] = { time: BEATS.back, done: true, beat: 4 };
      s.completed++; e.mark('job-' + job.helper, 200);
    });
    if (s.completed) caption(`Welcome back. ${s.completed} of 8 jobs are done.`);
  }
  if (!s.captions.length) caption('Eight helpers wait in the workshop.');

  function pose(k, time) {
    const g = geo[k], i = JOBS[k].helper, calm = s.reduceMotion;
    let at = g.home, face = 0, hop = 0, swing = 0.12, part = null;
    if (time > 0 && time < BEATS.walk) {
      const p = ease(time / BEATS.walk); at = lerp(g.home, g.spot, p); face = facing(g.home, g.spot); hop = 1;
    } else if (time >= BEATS.walk && time < BEATS.work) {
      at = g.spot; face = facing(g.spot, g.bench);
      swing = Math.sin(time * (calm ? 3 : 7)) * (calm ? 0.25 : 0.8); hop = calm ? 0 : 0.5;
    } else if (time >= BEATS.work && time < BEATS.deliver) {
      const p = ease((time - BEATS.work) / (BEATS.deliver - BEATS.work));
      at = lerp(g.spot, g.drop, p); face = facing(g.spot, g.drop); hop = 1; swing = -2.6;
      part = [at[0], 1.45, at[2]];
    } else if (time >= BEATS.deliver && time < BEATS.back) {
      const p = ease((time - BEATS.deliver) / (BEATS.back - BEATS.deliver));
      at = lerp(g.drop, g.home, p); face = facing(g.drop, g.home); hop = 1;
    }
    if (time >= BEATS.deliver) part = g.slot;
    const bounce = calm ? 0 : Math.abs(Math.sin(time * 10)) * 0.07 * hop;
    e.set('helper-' + i, { translation: [at[0], bounce, at[2]], rotation: yaw(face) });
    for (let arm = 0; arm < 2; arm++) e.rotate('helper-' + i + '-arm-' + arm, [1, 0, 0], arm && swing > -1 ? -swing : swing);
    e.set('part-' + i, { translation: part || g.rest });
  }

  // The renderer cannot swap materials at runtime, so state reads through size and motion.
  function look(k, state) {
    const i = JOBS[k].helper, calm = s.reduceMotion;
    const pulse = state === 'next' && !calm ? 1 + Math.abs(Math.sin(s.clock * 3)) * 0.18 : state === 'next' ? 1.15 : 1;
    e.scale('note-' + i, state === 'done' ? 0.8 : state === 'locked' ? 0.5 : pulse);
    e.scale('helper-' + i, state === 'locked' ? [1, 0.82, 1] : 1);
    if (state === 'next' && !calm) e.rotate(`helper-${i}-arm-1`, [1, 0, 0], -2.4 + Math.sin(s.clock * 6) * 0.4);
  }

  function frozenTime(k) {
    const stage = [0, 1, 2, 2, 2, 2, 3, 3][k];
    return clamp(e.t - stage * 3.2 - (k % 2) * 0.4, 0, BEATS.back);
  }

  function fitCamera() {
    const aspect = e.w / Math.max(1, e.h), base = e.recipe.camera;
    const fit = clamp(1.05 / aspect, 0.9, 1.7), t = base.target;
    e.camera.eye = base.eye.map((v, n) => t[n] + (v - t[n]) * fit);
    e.camera.target = [t[0], t[1] - 0.2, t[2] + 0.3];
  }

  e.update = dt => {
    fitCamera();
    if (e.pressed.has('Space')) setPaused(!s.paused);
    if (e.pressed.has('KeyN')) { const job = nextJob(started(), done(), s.freePlay); if (job) send(JOBS.indexOf(job)); }
    for (let n = 1; n <= 8; n++) if (e.pressed.has('Digit' + n)) send(n - 1);
    for (const click of e.pointer.clicks) {
      if (click.button !== 0) continue;
      const hit = e.nearest(geo.map((g, k) => { const p = e.point('helper-' + JOBS[k].helper); return [p[0], 0.7, p[2]]; }), click, 70);
      if (hit >= 0) send(hit);
    }
    if (e.auto && !s.paused && e.t > (s.nextBot || 0)) {
      const job = nextJob(started(), done());
      if (job) send(JOBS.indexOf(job), false);
      s.nextBot = e.t + 0.5;
    }
    if (s.paused && !s.stepping) dt = 0;
    s.stepping = false;
    s.clock += dt;

    const have = done(), going = started(), next = nextJob(going, have, s.freePlay);
    JOBS.forEach((job, k) => {
      const run = s.jobs[k];
      const time = e.frozen ? frozenTime(k) : run ? (run.time = Math.min(BEATS.back, run.time + dt)) : 0;
      if (s.finale === null || s.replaying) pose(k, time);
      if (run && !e.frozen) {
        const beat = beatAt(run.time);
        if (beat !== run.beat) {
          run.beat = beat;
          if (beat === 1) caption(job.work);
          if (beat === 2) caption(job.deliver);
        }
        if (!run.done && run.time >= BEATS.deliver) {
          run.done = true; s.completed++;
          e.mark('job-' + job.helper, 200); e.sound(420 + job.helper * 40);
          if (live) storage(bookmarkKey, { done: [...new Set([...(storage(bookmarkKey)?.done || []), ...done()])] });
        }
      }
      const state = run?.done ? 'done' : run ? 'working' : next === job && !s.finale ? 'next' : canStart(job, have, s.freePlay) ? 'ready' : 'locked';
      look(k, e.frozen ? (time >= BEATS.deliver ? 'done' : time > 0 ? 'working' : 'ready') : state);
      const b = jobButtons[k];
      b.dataset.state = state;
      b.setAttribute('aria-disabled', String(state !== 'next' && state !== 'ready'));
      b.querySelector('.job-state').textContent = state === 'locked' ? waitText(job, have) : state === 'next' ? 'Next job' : state === 'working' ? 'Working' : state === 'done' ? 'Done' : 'Ready';
    });
    chapterRows.forEach((row, c) => {
      const jobs = JOBS.map((job, k) => ({ job, k })).filter(o => o.job.chapter === c);
      const all = jobs.every(o => s.jobs[o.k]?.done);
      row.dataset.state = all ? 'done' : jobs.some(o => s.jobs[o.k]) ? 'working' : s.freePlay || !chapterWait(c, have) ? 'open' : 'locked';
      row.querySelector('.chapter-wait').textContent = all ? 'Done' : s.freePlay ? '' : chapterWait(c, have);
    });
    pips.forEach((pip, n) => { pip.dataset.on = String(s.finale !== null ? n < clamp(Math.floor((s.finale - GATHER) / NOTE_GAP) + 1, 0, 8) : n < s.completed); });
    stepButton.disabled = e.frozen || !(running() || (s.finale !== null && s.finale < FINALE_END));

    const settled = s.jobs.every(job => job && job.time >= BEATS.back);
    if (!e.frozen && s.completed === 8 && settled && s.finale === null) { s.finale = 0; caption('The helpers gather at the box.'); }
    if (s.finale !== null && !e.frozen) {
      const before = s.finale;
      s.finale = Math.min(FINALE_END, s.finaleStep ?? s.finale + dt);
      s.finaleStep = null;
      if (!s.replaying || s.finale < FINALE_END) {
        const g = ease(clamp(s.finale / GATHER, 0, 1));
        JOBS.forEach((job, k) => {
          if (s.replaying) return;
          const at = lerp(geo[k].home, geo[k].gather, g);
          e.set('helper-' + job.helper, { translation: at, rotation: yaw(facing(at, [0, 0, 0])) });
          for (let arm = 0; arm < 2; arm++) e.rotate(`helper-${job.helper}-arm-${arm}`, [1, 0, 0], s.finale > GATHER && !s.reduceMotion ? -2.4 - Math.sin(s.finale * 6 + arm) * 0.3 : 0.12);
        });
      }
      TUNE.forEach((freq, n) => {
        const at = GATHER + n * NOTE_GAP, i = JOBS[n].helper;
        if (before < at && s.finale >= at) { e.sound(freq); caption(`Note ${n + 1} of 8.`); }
        const glow = clamp(1 - Math.abs(s.finale - at - 0.12) / 0.3, 0, 1);
        e.scale('part-' + i, 1 + glow * (s.reduceMotion ? 0.25 : 0.7));
      });
      if (s.finale >= FINALE_END && !e.done) {
        e.finish(); if (live) storage(bookmarkKey, null);
        caption('The music box plays for the whole workshop.');
        document.querySelector('#replays button')?.focus({ preventScroll: true });
      }
    }
    const spin = s.finale !== null ? (s.reduceMotion ? 0.6 : 2.2) : s.reduceMotion ? 0 : 0.08 * s.completed;
    s.ring += dt * spin;
    e.rotate('music-ring', [0, 1, 0], e.frozen ? e.t * 0.3 : s.ring);

    if (e.done) say(s.replaying && running() ? 'Replay. The workshop film plays back.' : 'Cleared. The music box is finished.');
    else if (s.paused) say(`Paused. ${s.completed} of 8 jobs done. Press Resume or Space.`);
    else if (s.finale !== null) say('All eight jobs done. The music box plays.');
    else if (next) say(`${s.completed} of 8 jobs done. Next: ${next.name}.`);
    else if (s.completed < 8) say(`${s.completed} of 8 jobs done. The helpers work.`);
    document.body.dataset.state = e.done ? 'done' : s.finale !== null ? 'finale' : 'play';
  };
}
