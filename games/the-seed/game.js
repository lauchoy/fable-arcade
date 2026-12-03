import { boot } from '../shared/scene-runtime.js';

const BOOKMARK_PREFIX = 'fable-arcade.the-seed.bookmark.v1.';
const CARE_POINTS = 200;
const chapters = [
  {
    season: 'Spring', title: 'One small seed', need: 'A gold seed lies on the soil. It needs a place to grow.',
    sound: { filter: 'highpass', freq: 1800, dur: 0.14, gain: 0.045 },
    choices: [
      { action: 'Plant the seed', result: 'A soft rustle. A green shoot lifts the soil.' },
      { action: 'Plant under leaves', result: 'The leaves rustle. A green shoot finds a gap.' },
    ],
  },
  {
    season: 'Summer', title: 'Dry ground', need: 'The grass turns gold and the leaves droop. The tree needs water.',
    sound: { filter: 'bandpass', freq: 1200, dur: 0.32, gain: 0.14 },
    choices: [
      { action: 'Water the tree', result: 'Water splashes at the roots. The leaves lift.' },
      { action: 'Catch a rain shower', result: 'Rain taps the ground. The leaves lift.' },
    ],
  },
  {
    season: 'Autumn', title: 'A cover for the roots', need: 'Leaves fall, but the roots lie bare. Give them cover before the cold.',
    sound: { filter: 'highpass', freq: 2500, dur: 0.21, gain: 0.06 },
    choices: [
      { action: 'Shade the roots', result: 'Dry leaves crackle. A gold blanket covers the roots.' },
      { action: 'Lay down grass', result: 'Dry grass rustles. A green blanket covers the roots.' },
    ],
  },
  {
    season: 'Winter', title: 'Snow on the branches', need: 'Snow weighs down the branches. The tree needs a little help.',
    sound: { filter: 'lowpass', freq: 310, dur: 0.18, gain: 0.12 },
    choices: [
      { action: 'Brush off the snow', result: 'Snow falls with a soft thud. The branches spring back.' },
      { action: 'Shake the trunk', result: 'The branches shake. Snow drops beside the trunk.' },
    ],
  },
  {
    season: 'Spring again', title: 'One more seed', need: 'A gold seed falls from the tree. It looks like the one you planted.',
    choices: [
      { action: 'Gather the seed', result: 'The new seed rests in your hands. It can grow into another tree.', cue: 659 },
      { action: 'Plant the new seed', result: 'The new seed goes into the soil. A second tree can grow beside the first.', cue: 698 },
    ],
  },
];
const LAST = chapters.length - 1;
const freshPage = chapter => ({ chapter, choice: null, cleared: false });

function readBookmark(key) {
  try {
    const page = JSON.parse(localStorage.getItem(key));
    if (Number.isInteger(page?.chapter) && chapters[page.chapter]
      && (page.choice === null || Number.isInteger(page.choice) && chapters[page.chapter].choices[page.choice])
      && typeof page.cleared === 'boolean'
      && (!page.cleared || page.chapter === LAST && page.choice !== null)) return page;
  } catch {}
  return null;
}

function stageStory(e, page) {
  const { chapter, choice } = page;
  const tended = choice !== null;
  const size = [tended ? 0.27 : 0.12, 0.52, 0.71, 0.89, 1][chapter];
  const base = e.base.get('tree').translation;
  const winter = chapter === 3;
  const replanted = chapter === LAST && choice === 1;
  e.scale('tree', chapter === 0 && !tended ? 0.0001 : size);
  e.set('grass', { material: winter ? 'cream' : chapter === 1 && !tended ? 'gold' : 'green' });
  e.set('gardener', { translation: tended ? [-0.55, 0, 0.75] : [-1.5, 0, 0.5] });
  e.hide('can', chapter !== 1);
  e.set('can', { translation: tended && choice === 0 ? [0, 0.43, 0.75] : [-1.15, 0.3, 0.75] });
  e.rotate('can', [0, 0, 1], tended && choice === 0 ? -0.95 : 0);
  if (chapter === LAST && !replanted || chapter === 0 && !tended) {
    e.scale('seed', 1.8);
    e.set('seed', { translation: chapter === LAST && tended && choice === 0 ? [-0.18, 0.72, 1.02] : [-0.7, 0.16, 0.9] });
  } else e.hide('seed');
  for (let i = 0; i < 9; i++) {
    const leaf = 'leaf-' + i;
    const [x, y, z] = e.base.get(leaf).translation;
    const droop = (chapter === 1 || winter) && !tended;
    e.set(leaf, {
      material: winter ? tended ? 'soil' : 'cream' : chapter === 2 ? 'gold' : 'leaves',
      translation: [x, y - (droop ? 0.42 : 0), z],
    });
    e.scale(leaf, winter ? tended ? [0.62, 0.14, 0.46] : 0.66 : droop ? 0.74 : 1);
  }
  for (let i = 0; i < 20; i++) {
    const id = 'snow-' + i;
    const a = i * 2.4;
    if (replanted) {
      e.set(id, { material: 'leaves', translation: [-0.7 + (i - 1) * 0.09, i === 1 ? 0.28 : 0.2, 0.9] });
      e.scale(id, i < 3 ? [2.5, 3.1, 1.8] : 0.0001);
    } else if (winter || chapter === 2 || tended && (chapter === 0 && choice === 1 || chapter === 1)) {
      const settled = winter && tended || chapter === 2 || chapter === 0;
      const radius = chapter === 2 ? tended ? 0.75 : 1.65 : chapter === 0 ? 0.38 : 0.9;
      const center = winter ? choice === 0 ? 0.1 : 1.65 : chapter === 1 && choice === 0 ? 0.35 : base[0];
      e.set(id, {
        material: winter ? 'cream' : chapter === 1 ? 'blue' : chapter === 2 && tended && choice === 1 ? 'leaves' : 'gold',
        translation: [center + Math.cos(a) * radius, 0.12, Math.sin(a) * radius + 0.3],
      });
      e.scale(id, settled ? [5, winter ? 2.8 : 1, 3.4] : 2);
    } else e.hide(id);
  }
}

function theSeed(e) {
  const s = e.state;
  const find = selector => document.querySelector(selector);
  const playerId = e.auto || e.frozen ? null : Arcade.player().id;
  const bookmarkKey = playerId === null ? null : BOOKMARK_PREFIX + playerId;
  const stored = bookmarkKey === null ? null : readBookmark(bookmarkKey);
  const preview = Math.floor((Number(e.params.get('t')) || 0) / 12);
  s.bookmark = stored || freshPage(e.frozen ? (preview % chapters.length + chapters.length) % chapters.length : 0);
  s.replay = null;
  const savedMarks = s.bookmark.chapter + Number(s.bookmark.choice !== null);
  s.marks = Array.from({ length: savedMarks }, (_, index) => 'season-' + index);
  e.score = savedMarks * CARE_POINTS;
  let saved = !!stored;
  let pickedAt = e.t;
  let nextAuto = 0.7;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const story = find('#story');
  const ending = find('#end');
  const title = find('#chapter');
  const note = find('#bookmark');
  const nav = find('#chapters');
  const currentPage = () => s.replay ?? s.bookmark;
  const primary = e.button('', advance);
  const alternate = e.button('', () => care(1));
  const tabs = chapters.map(({ season }, index) => e.button(season, () => openChapter(index), nav));
  const startOver = () => {
    if (bookmarkKey !== null) {
      try { localStorage.removeItem(bookmarkKey); } catch {}
    }
    location.reload();
  };
  find('#restart').onclick = startOver;
  find('#again').onclick = startOver;
  find('#replay').onclick = () => {
    openChapter(LAST);
    tabs[LAST].focus();
  };
  document.addEventListener('keydown', event => {
    if (event.code === 'Space' && event.target instanceof HTMLButtonElement) event.stopPropagation();
  });
  if (playerId !== null) window.addEventListener('storage', () => {
    if (Arcade.player().id !== playerId) location.reload();
  });
  e.hint('A year on a small island');

  function saveBookmark() {
    if (bookmarkKey === null) return;
    try {
      localStorage.setItem(bookmarkKey, JSON.stringify(s.bookmark));
      saved = true;
    } catch { saved = false; }
  }

  function openChapter(index) {
    if (e.frozen || index > s.bookmark.chapter) return;
    s.replay = index === s.bookmark.chapter && !s.bookmark.cleared ? null : freshPage(index);
    if (s.replay) e.sound(220 + index * 40);
    renderPage();
  }

  function care(index) {
    const page = currentPage();
    if (e.frozen || page.cleared || page.choice !== null) return;
    page.choice = index;
    pickedAt = e.t;
    if (!s.replay) {
      e.mark('season-' + page.chapter, CARE_POINTS);
      saveBookmark();
    }
    const { sound, choices } = chapters[page.chapter];
    if (sound) Arcade.sound.noise(sound);
    else e.sound(choices[index].cue);
    const focusPrimary = document.activeElement === alternate;
    renderPage();
    if (focusPrimary) primary.focus();
  }

  function advance() {
    if (e.frozen || currentPage().cleared) return;
    const page = currentPage();
    if (page.choice === null) care(0);
    else if (s.replay) {
      s.replay = null;
      renderPage();
      if (s.bookmark.cleared) find('#ending').focus();
    } else if (page.chapter === LAST) {
      page.cleared = true;
      e.finish();
      saveBookmark();
      renderPage();
      if (!e.auto) find('#ending').focus();
    } else {
      s.bookmark = freshPage(page.chapter + 1);
      saveBookmark();
      renderPage();
    }
  }

  function renderPage() {
    const page = currentPage();
    const { season, title: chapterTitle, need, choices } = chapters[page.chapter];
    const outcome = choices[page.choice];
    document.body.dataset.chapter = page.chapter;
    story.hidden = page.cleared;
    ending.hidden = !page.cleared;
    title.textContent = chapterTitle;
    e.status(page.cleared ? 'Game cleared. A new seed can start the story again.' : outcome?.result ?? need);
    find('#epilogue').textContent = page.cleared ? outcome.result : '';
    find('#end-score').textContent = page.cleared ? 'Game cleared. ' + e.score + ' points.' : '';
    primary.textContent = !outcome ? choices[0].action
      : s.replay ? s.bookmark.cleared ? 'Return to the ending' : 'Return to bookmark'
      : page.chapter === LAST ? 'Read the ending' : 'Next chapter';
    alternate.textContent = choices[1].action;
    alternate.hidden = !!outcome;
    tabs.forEach((tab, index) => {
      tab.disabled = e.frozen || index > s.bookmark.chapter;
      if (index === page.chapter) tab.setAttribute('aria-current', 'step');
      else tab.removeAttribute('aria-current');
    });
    note.textContent = s.replay ? 'Replay: ' + season + '. Your bookmark stays in place.'
      : saved ? 'Bookmark saved on this device. No timer.'
      : 'Read at your own pace. No timer.';
    stageStory(e, page);
  }

  if (s.bookmark.cleared) e.done = true;
  renderPage();
  e.update = () => {
    if (e.pressed.has('Space')) advance();
    if (e.auto && !e.done && e.t >= nextAuto) {
      advance();
      nextAuto = e.t + 0.8;
    }
    const { chapter, choice } = currentPage();
    e.camera.eye = [5.9, 3.8, 7.7];
    e.camera.target = [0, chapter === 0 ? 0.74 : 1.27, 0];
    e.camera.fov = e.w < 600 ? 50 : 39;
    if (reducedMotion.matches) return;
    if (chapter === 3 && choice === null) {
      for (let i = 0; i < 20; i++) {
        e.set('snow-' + i, { translation: [Math.sin(i * 6) * 3, 4 - ((e.t * 0.4 + i * 0.23) % 4), Math.cos(i * 2) * 2.3] });
      }
    } else if (chapter === 1 && choice !== null) {
      const age = e.t - pickedAt;
      for (let i = 0; i < 20; i++) {
        if (age < 2) {
          const phase = (age * 2 + i * 0.09) % 1;
          const x = choice === 0 ? phase * 0.65 : 0.65 + Math.sin(i * 6);
          e.set('snow-' + i, { translation: [x, choice === 0 ? 0.15 + Math.sin(phase * Math.PI) * 0.65 : 2 * (1 - phase), 0.5 + Math.cos(i * 2) * 0.35] });
        } else e.hide('snow-' + i);
      }
    }
  };
}

boot('the-seed', theSeed).then(() => {
  document.querySelector('#loading').hidden = true;
}).catch(error => {
  console.error(error);
  document.querySelector('#loading').textContent = 'The 3D scene could not start. This game needs WebGL2. Choose Start over to try again.';
});
