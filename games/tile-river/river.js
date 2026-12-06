import { SIZE, INLET, OUTLET, DIRECTIONS, WALLS, channels, normalizeSeed, startBoard, traceRiver, suggest, playMove, readRun } from './board.js';

const EDGES = [[100, 50], [50, 100], [0, 50], [50, 0]];
const LOCATION = i => 'row ' + (Math.floor(i / SIZE) + 1) + ', column ' + (i % SIZE + 1);
const TILE_PITCH = 1.16;
const POINTS = Array.from({ length: SIZE ** 2 }, (_, i) => [(i % SIZE - 2) * TILE_PITCH, (2 - Math.floor(i / SIZE)) * TILE_PITCH]);
const LABELS = { straight: 'Straight', bend: 'Bend', bridge: 'Bridge', lock: 'Lock', whirlpool: 'Whirlpool', 'two-face': 'Two-face' };

function line([a, b]) {
  return `M ${EDGES[a].join(' ')} Q 50 50 ${EDGES[b].join(' ')}`;
}

function tilePicture(tile, wet, stop, high) {
  const paths = channels(tile);
  const draw = (path, lane) => `<path class="tile-line${wet.has(lane) ? ' wet' : ''}" d="${line(path)}"/>`;
  let art = paths.map(draw).join('');
  if (tile.type === 'bridge') {
    const under = paths.findIndex(path => path.includes(0)), over = 1 - under;
    art = draw(paths[under], under) + `<path class="bridge-deck" d="${line(paths[over])}"/>` + draw(paths[over], over);
  }
  if (tile.type === 'lock' && !high) {
    art += `<path class="tile-gate" d="M 36 50 H 64" transform="rotate(${90 + tile.rotation * 90} 50 50)"/>`;
  }
  if (tile.type === 'whirlpool') {
    const out = paths[0][1];
    art += `<path class="tile-arrow" d="M 74 50 l -13 -8 v 16 Z" transform="rotate(${out * 90} 50 50)"/>`;
  }
  const code = { bridge: 'B', lock: 'L', whirlpool: 'W', 'two-face': tile.face ? '2' : '1' }[tile.type];
  if (code) art += `<text class="tile-code" x="9" y="20">${code}</text>`;
  if (stop !== undefined) {
    const [x, y] = EDGES[stop];
    art += `<circle class="tile-stop" cx="${x * .84 + 8}" cy="${y * .84 + 8}" r="5"/>`;
  }
  return `<svg viewBox="0 0 100 100" aria-hidden="true">${art}</svg>`;
}

function labelTile(tile, i, wet, stop, high) {
  const ports = channels(tile).map(path => path.map(port => DIRECTIONS[port]).join(tile.type === 'whirlpool' ? ' to ' : ' and '));
  const bank = i === INLET ? ' Spring inlet.' : i === OUTLET ? ' Sea outlet.' : '';
  const state = tile.type === 'lock' ? (high ? ' Open.' : ' Shut.')
    : tile.type === 'two-face' ? (tile.face ? ' Bend face.' : ' Straight face.') : '';
  return `${LOCATION(i)}. ${LABELS[tile.type]}.${state} ${ports.join('; ')}.${bank} ${wet.size ? 'Wet path.' : 'Dry path.'}${stop ? ' Water stops here.' : ''}`;
}

export function river(e) {
  const get = id => document.getElementById(id);
  const s = e.state;
  const seed = normalizeSeed(e.seed);
  const persistent = !e.auto && !e.frozen;
  const saveKey = persistent && 'fable-arcade.tile-river.v1.' + Arcade.player().id + '.' + seed;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let resumed = null;
  if (e.params.has('r') && window.frameElement?.id === 'gameFrame') {
    removeSave();
    const url = new URL(location.href);
    url.searchParams.delete('r');
    history.replaceState(history.state, '', url);
  } else if (persistent) {
    resumed = readSave();
  }
  Object.assign(s, { level: 0, moves: 0, hints: 0, sailed: false, board: startBoard(0, seed) }, resumed,
    { undo: [], mode: 'turn', selected: -1, nudge: null, sailing: null });
  if (resumed) {
    e.elapsed = resumed.elapsed;
    const clears = s.level + Number(s.sailed);
    s.marks = Array.from({ length: clears }, (_, i) => 'wall-' + i);
    e.score = clears * 500;
  }

  get('title').textContent = 'The Tile River';
  e.hint('Choose a tile to turn it. Use arrow keys to move, then press Enter or Space.');
  const grid = get('tiles'), boat = get('boat'), flow = get('flow'), nudge = get('nudge');
  const tiles = [], steps = [];
  let cursor = INLET, trace;
  let boardSnapshot, boardKey, publishedBoard, canvasBoard = false, frameMargin;
  let dispatchingBoard = false;
  const boardResize = new ResizeObserver(resizeBoardCanvas);
  window.addEventListener('pagehide', () => boardResize.disconnect(), { once: true });
  for (let y = 0; y < SIZE; y++) {
    const row = document.createElement('div'); row.role = 'row'; grid.append(row);
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      const cell = document.createElement('div'); cell.role = 'gridcell'; row.append(cell);
      const button = e.button('', () => editTile(i), cell);
      button.dataset.tile = i;
      if (i === INLET || i === OUTLET) button.dataset.bank = i === INLET ? 'spring' : 'sea';
      button.tabIndex = i === cursor ? 0 : -1;
      button.addEventListener('focus', () => moveCursor(i));
      tiles.push(button);
    }
  }
  grid.addEventListener('keydown', event => {
    const deltas = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const delta = deltas[event.key];
    if (!delta) return;
    event.preventDefault();
    event.stopPropagation();
    const x = Math.max(0, Math.min(SIZE - 1, cursor % SIZE + delta[0]));
    const y = Math.max(0, Math.min(SIZE - 1, Math.floor(cursor / SIZE) + delta[1]));
    tiles[y * SIZE + x].focus();
  });
  document.body.addEventListener('keydown', event => {
    if (event.code === 'Space' && event.target.closest('button, summary')) event.stopPropagation();
  });

  for (const [i, wall] of WALLS.entries()) {
    const step = document.createElement('li');
    step.title = wall.name;
    get('walls').append(step);
    steps.push(step);
  }
  const swap = e.button('Swap tiles', () => changeMode('swap'));
  const flip = e.button('Flip faces', () => changeMode('flip'));
  const tide = e.button('Raise tide', () => commit({ kind: 'tide' }));
  const undo = e.button('Undo', undoMove);
  const reset = e.button('Reset wall', resetWall);
  const hint = e.button('Hint', showHint);
  const apply = e.button('Apply hint', () => commit(s.nudge), get('nudge-controls'));
  const voyage = e.button('Sail boat', sailOrAdvance, get('voyage-controls'));
  get('restart').onclick = get('again').onclick = () => { removeSave(); location.reload(); };
  for (let i = 0; i < tiles.length; i++) {
    e.hide('straight-' + i); e.hide('bend-' + i);
  }
  e.hide('boat');

  function resizeBoardCanvas() {
    const { left, top, width, height } = grid.getBoundingClientRect();
    if (!width || !height) return;
    grid.style.setProperty('--frame-inset', getComputedStyle(grid).marginLeft);
    const canvas = e.canvas.getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;
    const worldHeight = canvas.height * SIZE * TILE_PITCH / (width + gap);
    const distance = worldHeight / (2 * Math.tan(e.recipe.camera.fov * Math.PI / 360));
    e.camera = { ...e.recipe.camera, eye: [0, 0, distance] };
    resizeStage();
    publishInset(Object.freeze({ left: left - canvas.left, top: top - canvas.top, width, height }));
  }
  function resizeStage() {
    e.w = e.canvas.clientWidth;
    e.h = e.canvas.clientHeight;
    e.renderer.resize();
  }
  function setCanvasBoard(enabled, { margin = 0.5 } = {}) {
    if (enabled) {
      if (!Number.isFinite(margin) || margin < 0) margin = 0.5;
      if (canvasBoard && frameMargin === margin) return;
      frameMargin = margin;
      grid.style.setProperty('--frame-ratio', 1 / (2 + SIZE / margin));
      if (!canvasBoard) {
        canvasBoard = true;
        grid.setAttribute('data-canvas-board', '');
        grid.prepend(e.canvas);
        boardResize.observe(grid);
      }
      resizeBoardCanvas();
    } else if (canvasBoard) {
      canvasBoard = false;
      grid.removeAttribute('data-canvas-board');
      grid.style.removeProperty('--frame-ratio');
      grid.style.removeProperty('--frame-inset');
      boardResize.disconnect();
      document.body.prepend(e.canvas);
      resizeStage();
      publishInset(null);
    }
  }
  function publishInset(inset) {
    const previous = boardSnapshot.inset;
    if (inset === previous || (inset && previous && Object.keys(inset).every(key => inset[key] === previous[key]))) return;
    publishSnapshot({ ...boardSnapshot, inset });
  }
  function publishBoard(wet) {
    if (publishedBoard === s.board && boardSnapshot.level === s.level) return;
    publishedBoard = s.board;
    const cells = s.board.tiles.map(({ type, rotation, face }, index) => Object.freeze({
      type, rotation, face, wet: wet[index].size > 0, wetLanes: Object.freeze([...wet[index]].sort((a, b) => a - b)),
    }));
    publishSnapshot({ size: SIZE, level: s.level, high: s.board.high, cells: Object.freeze(cells), inset: boardSnapshot?.inset ?? null });
  }
  function publishSnapshot(next) {
    const key = JSON.stringify(next);
    if (key === boardKey) return;
    boardKey = key;
    boardSnapshot = Object.freeze(next);
    if (dispatchingBoard) return;
    dispatchingBoard = true;
    let dispatched;
    do {
      dispatched = boardSnapshot;
      window.dispatchEvent(new CustomEvent('tileriver:board', { detail: dispatched }));
    } while (dispatched !== boardSnapshot);
    dispatchingBoard = false;
  }
  function moveCursor(i) {
    tiles[cursor].tabIndex = -1;
    cursor = i;
    tiles[cursor].tabIndex = 0;
  }
  function readSave() {
    try { return readRun(localStorage.getItem(saveKey), seed); } catch { return null; }
  }
  function save() {
    if (!persistent) return;
    const { level, moves, hints, board, sailed } = s;
    const stored = readSave();
    if (stored && (stored.level > level || (stored.level === level && stored.sailed && !sailed))) return;
    try { localStorage.setItem(saveKey, JSON.stringify({ version: 1, level, moves, hints, sailed, board, elapsed: e.elapsed })); } catch {}
  }
  function removeSave() {
    if (persistent) {
      try { localStorage.removeItem(saveKey); } catch {}
    }
  }
  function locked() { return s.sailed || s.sailing !== null || e.done; }
  function changeMode(mode) {
    s.mode = s.mode === mode ? 'turn' : mode;
    s.selected = -1;
    paint();
  }
  function editTile(i) {
    if (locked()) return;
    if (s.mode === 'swap') {
      if (s.selected !== -1 && s.selected !== i) {
        commit({ kind: 'swap', index: s.selected, other: i });
      } else {
        s.selected = s.selected === i ? -1 : i;
        paint();
      }
    } else commit({ kind: s.mode, index: i });
  }
  function commit(move) {
    if (locked() || !move) return;
    const next = playMove(s.board, move);
    if (next === s.board) return;
    s.undo.push(s.board);
    s.board = next;
    s.moves++;
    s.selected = -1;
    s.nudge = null;
    e.sound(move.kind === 'tide' ? 270 : 330);
    save();
    paint();
  }
  function undoMove() {
    if (locked() || !s.undo.length) return;
    s.board = s.undo.pop();
    s.selected = -1;
    s.nudge = null;
    save();
    paint();
  }
  function resetWall() {
    if (locked()) return;
    s.board = startBoard(s.level, seed);
    s.undo = [];
    s.mode = 'turn';
    s.selected = -1;
    s.nudge = null;
    save();
    paint();
  }
  function showHint() {
    if (locked() || s.nudge) return;
    s.nudge = suggest(s.level, s.board);
    if (!s.nudge) return;
    s.hints++;
    save();
    paint();
  }
  function flowText() {
    if (s.sailed) return 'The boat reached the sea. Wall cleared.';
    if (s.sailing !== null) return 'The boat is on its way to the sea.';
    if (s.selected >= 0) return `Selected ${LOCATION(s.selected)}. Choose another tile to swap, or tap it again to cancel.`;
    if (!trace.stop) return 'The path is open. Your boat is ready to sail.';
    const { reason, index, incoming } = trace.stop;
    const where = LOCATION(index);
    if (reason === 'lock') return `Water waits at the lock at ${where}. Raise the tide to open it.`;
    if (reason === 'whirlpool') return `The whirlpool at ${where} flows the wrong way.`;
    if (reason === 'edge') return `Water runs off the wall at ${where}. Route it to the sea.`;
    if (reason === 'loop') return `Water returns to ${where}. Route it to the sea.`;
    if (reason === 'lesson') {
      const type = s.board.tiles[index].type;
      const goal = { bridge: 'both bridge paths', lock: 'the lock', whirlpool: 'the whirlpool', 'two-face': 'the bend face' }[type];
      return `Water reaches the sea. The route still needs ${goal} at ${where}.`;
    }
    return `Water needs a ${DIRECTIONS[incoming]} port at ${where}.`;
  }
  function hintText(move) {
    if (move.kind === 'tide') return 'Try raising the tide to open the lock.';
    if (move.kind === 'swap') return `Swap ${LOCATION(move.index)} with ${LOCATION(move.other)}.`;
    return `${move.kind === 'turn' ? 'Turn' : 'Flip'} the tile at ${LOCATION(move.index)}.`;
  }
  function paint() {
    trace = traceRiver(s.board);
    const wet = Array.from({ length: tiles.length }, () => new Set());
    for (const { index, lane } of trace.wet) wet[index].add(lane);
    tiles.forEach((button, i) => {
      const tile = s.board.tiles[i], stopped = trace.stop?.index === i;
      button.setAttribute('aria-label', labelTile(tile, i, wet[i], stopped, s.board.high));
      button.toggleAttribute('data-stop', stopped);
      button.toggleAttribute('data-hint', s.nudge?.index === i || s.nudge?.other === i);
      if (s.mode === 'swap') button.setAttribute('aria-pressed', s.selected === i);
      else button.removeAttribute('aria-pressed');
      button.setAttribute('aria-disabled', locked());
      button.innerHTML = tilePicture(tile, wet[i], stopped ? trace.stop.incoming ?? trace.stop.outgoing : undefined, s.board.high);
    });
    for (const [i, step] of steps.entries()) {
      const cleared = i < s.level || (i === s.level && s.sailed);
      step.classList.toggle('cleared', cleared);
      step.textContent = cleared ? '✓' : i + 1;
      step.setAttribute('aria-label', `Wall ${i + 1}: ${WALLS[i].name}${cleared ? ', cleared' : ''}`);
      if (i === s.level) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
    }
    swap.setAttribute('aria-pressed', s.mode === 'swap');
    flip.setAttribute('aria-pressed', s.mode === 'flip');
    flip.hidden = !s.board.tiles.some(t => t.type === 'two-face');
    tide.hidden = !s.board.tiles.some(t => t.type === 'lock');
    tide.textContent = s.board.high ? 'Lower tide' : 'Raise tide';
    swap.disabled = flip.disabled = tide.disabled = reset.disabled = locked();
    hint.disabled = locked() || !trace.stop;
    undo.disabled = locked() || !s.undo.length;
    apply.hidden = nudge.hidden = !s.nudge || locked();
    nudge.textContent = s.nudge ? hintText(s.nudge) : '';
    flow.textContent = flowText();
    e.status(`Wall ${s.level + 1}/${WALLS.length} · ${s.moves} moves · ${s.hints} hints`);
    voyage.textContent = s.sailed ? (s.level === WALLS.length - 1 ? 'See results' : 'Next wall') : 'Sail boat';
    voyage.disabled = trace.stop !== null || s.sailing !== null;
    publishBoard(wet);
  }
  function loadWall() {
    get('wall-title').textContent = WALLS[s.level].name;
    e.panel('<p>' + WALLS[s.level].lesson + '</p>');
    boat.hidden = !s.sailed;
    e.hide('boat', !s.sailed);
    paint();
    if (s.sailed) placeBoat(boatPath().at(-1));
  }
  function boatPath() {
    return [
      [-2.88, 0], ...trace.wet.map(({ index }) => POINTS[index]), [2.88, 0],
    ];
  }
  function placeBoat([x, y]) {
    boat.style.left = (50 + x / 5.8 * 100) + '%';
    boat.style.top = (50 - y / 5.8 * 100) + '%';
    e.set('boat', { translation: [x, y, .27] });
  }
  function endSail() {
    placeBoat(boatPath().at(-1));
    s.sailing = null;
    s.sailed = true;
    e.mark('wall-' + s.level, 500);
    save();
    paint();
  }
  function sailOrAdvance() {
    if (e.done || e.frozen || trace.stop || s.sailing !== null) return;
    if (!s.sailed) {
      boat.hidden = false;
      e.hide('boat', false);
      if (motion.matches || e.auto) endSail();
      else {
        s.sailing = { start: performance.now(), points: boatPath() };
        placeBoat(s.sailing.points[0]);
        paint();
      }
    } else if (s.level < WALLS.length - 1) {
      s.level++;
      s.sailed = false;
      resetWall();
      loadWall();
      if (!e.auto) tiles[INLET].focus();
    } else {
      get('recap').textContent = `${s.moves} moves · ${s.hints} hints. ${s.hints ? 'Try a run without hints for an extra challenge.' : 'No-hint challenge complete.'}`;
      e.finish();
      if (e.done) {
        removeSave();
        document.querySelector('main').inert = true;
        get('again').focus();
      }
    }
  }
  window.tileRiver = Object.freeze({ getBoard: () => boardSnapshot, setCanvasBoard: (enabled, options) => setCanvasBoard(Boolean(enabled), options) });
  loadWall();
  e.update = () => {
    if (!canvasBoard) e.camera = { ...e.recipe.camera, eye: [0, 0, 10.8 * Math.max(1, e.h / e.w)] };
    if (e.frozen || e.done) return;
    if (e.pressed.has('KeyU')) undoMove();
    if (e.pressed.has('KeyH')) showHint();
    if (e.auto) {
      if (trace.stop) commit(suggest(s.level, s.board));
      else sailOrAdvance();
    }
    if (s.sailing) {
      const { start, points } = s.sailing;
      const position = (performance.now() - start) / (1700 / (points.length - 1));
      const n = Math.floor(position);
      if (n >= points.length - 1) endSail();
      else {
        const a = points[n], b = points[n + 1], f = position - n;
        placeBoat([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
      }
    }
  };
}
