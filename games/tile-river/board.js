export const SIZE = 5;
export const INLET = 10;
export const OUTLET = 14;
export const DIRECTIONS = ['east', 'south', 'west', 'north'];
const STEPS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const opposite = port => (port + 2) % 4;
const routes = {
  straight: [[0, 2]],
  bend: [[2, 1]],
  bridge: [[0, 2], [1, 3]],
  lock: [[0, 2]],
  whirlpool: [[2, 1]],
};

export const WALLS = [
  { name: 'The spring', lesson: 'Turn tiles to join the spring to the sea. Follow the blue water to find the next gap.',
    path: [10, 11, 12, 13, 14] },
  { name: 'The bridge', lesson: 'Use both paths of the bridge. They cross without joining. Use bends to bring water back to the bridge from a new side.',
    path: [10, 11, 12, 13, 8, 3, 2, 7, 12, 17, 18, 19, 14], special: { 12: 'bridge' } },
  { name: 'The tide lock', lesson: 'A lock opens at high tide. Join the ports first, then raise the tide when you are ready.',
    path: [10, 15, 16, 17, 12, 7, 8, 13, 14], special: { 12: 'lock' } },
  { name: 'The whirlpool', lesson: 'A whirlpool sends water one way. Turn it so the arrow points to the exit port.',
    path: [10, 5, 0, 1, 2, 7, 12, 17, 18, 19, 14], special: { 2: 'whirlpool' } },
  { name: 'The two-face wall', lesson: 'Use the bend side of the two-face tile. Choose Flip faces and tap the tile marked 1 or 2.',
    path: [10, 5, 6, 7, 12, 13, 14], special: { 7: 'two-face' } },
  { name: 'From spring to sea', lesson: 'Use both bridge paths, the tide lock, the whirlpool, and the bend face. Take your time.',
    path: [10, 11, 12, 13, 18, 23, 22, 17, 12, 7, 8, 9, 14],
    special: { 7: 'two-face', 11: 'lock', 12: 'bridge', 13: 'whirlpool' } },
];

export function channels(tile) {
  const paths = tile.type === 'two-face' ? (tile.face ? routes.bend : routes.straight) : routes[tile.type];
  return paths.map(path => path.map(port => (port + tile.rotation) % 4));
}

function direction(from, to) {
  return STEPS.findIndex(([x, y]) => x === to % SIZE - from % SIZE
    && y === Math.floor(to / SIZE) - Math.floor(from / SIZE));
}

function carries(type, path, incoming, outgoing) {
  return type === 'whirlpool' ? path[0] === incoming && path[1] === outgoing
    : path.includes(incoming) && path.includes(outgoing);
}

function missingLesson(tiles, seen) {
  const index = tiles.findIndex(({ type, face }, i) => {
    if (type === 'bridge') return !seen.has(i * 2) || !seen.has(i * 2 + 1);
    if (type === 'lock' || type === 'whirlpool') return !seen.has(i * 2);
    return type === 'two-face' && (!face || !seen.has(i * 2));
  });
  return index < 0 ? null : { index, reason: 'lesson' };
}

const goals = WALLS.map(({ path, special }) => {
  const targets = new Map();
  path.forEach((index, n) => {
    if (targets.has(index)) return;
    const incoming = n ? direction(index, path[n - 1]) : 2;
    const outgoing = n < path.length - 1 ? direction(index, path[n + 1]) : 0;
    const straight = opposite(incoming) === outgoing;
    const type = special?.[index] ?? (straight ? 'straight' : 'bend');
    const face = type === 'two-face' && !straight ? 1 : 0;
    const rotation = [0, 1, 2, 3].find(rotation =>
      channels({ type, face, rotation }).some(ports => carries(type, ports, incoming, outgoing)));
    targets.set(index, { type, rotation, face, incoming, outgoing });
  });
  return targets;
});

export function normalizeSeed(seed) {
  return Number.isSafeInteger(seed) ? seed >>> 0 : 2026;
}

export function startBoard(level, seed) {
  let random = (normalizeSeed(seed) ^ Math.imul(level + 1, 0x9e3779b9)) >>> 0;
  const roll = n => {
    random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
    return Math.floor(random / 2 ** 32 * n);
  };
  const tiles = Array.from({ length: SIZE ** 2 }, (_, id) => ({
    id, type: roll(2) ? 'straight' : 'bend', rotation: roll(4), face: 0,
  }));
  for (const [id, target] of goals[level]) {
    const { type, rotation: goal, face } = target;
    const scramble = level === 0 ? id === 12 || id === OUTLET : id === INLET || roll(3) !== 0;
    const rotation = (goal + (scramble && type !== 'bridge' ? (type === 'straight' || type === 'lock' ? 1 : 1 + roll(3)) : 0)) % 4;
    tiles[id] = { id, type, rotation, face: type === 'two-face' ? 1 - face : face };
  }
  return { tiles, high: false };
}

export function traceRiver({ tiles, high }) {
  let index = INLET, incoming = 2;
  const seen = new Set(), wet = [];
  for (;;) {
    const tile = tiles[index];
    const paths = channels(tile);
    const lane = paths.findIndex(path => path.includes(incoming));
    if (lane < 0 || (tile.type === 'whirlpool' && paths[lane][0] !== incoming)) {
      return { wet, stop: { index, reason: lane < 0 ? 'gap' : 'whirlpool', incoming } };
    }
    const visit = index * 2 + lane;
    if (seen.has(visit)) return { wet, stop: { index, reason: 'loop', incoming } };
    seen.add(visit);
    if (tile.type === 'lock' && !high) return { wet, stop: { index, reason: 'lock', incoming } };
    const outgoing = paths[lane].find(port => port !== incoming);
    wet.push({ index, lane, incoming, outgoing });
    const [dx, dy] = STEPS[outgoing];
    const x = index % SIZE + dx, y = Math.floor(index / SIZE) + dy;
    if (x < 0 || x >= SIZE || y < 0 || y >= SIZE) {
      const stop = index === OUTLET && outgoing === 0 ? missingLesson(tiles, seen) : { index, reason: 'edge', outgoing };
      return { wet, stop };
    }
    index = y * SIZE + x; incoming = opposite(outgoing);
  }
}

export function suggest(level, board) {
  if (!traceRiver(board).stop) return null;
  const targets = goals[level];
  for (const [index, target] of targets) {
    const tile = board.tiles[index];
    if (tile.type !== target.type) {
      const other = board.tiles.findIndex((t, i) => t.type === target.type && targets.get(i)?.type !== t.type);
      return { kind: 'swap', index, other };
    }
    if (tile.face !== target.face) return { kind: 'flip', index };
    if (!channels(tile).some(path => carries(tile.type, path, target.incoming, target.outgoing))) return { kind: 'turn', index };
  }
  return board.high ? null : { kind: 'tide' };
}

export function playMove(board, { kind, index, other }) {
  if (kind === 'tide') return { ...board, high: !board.high };
  const tile = board.tiles[index];
  if (!tile) return board;
  const tiles = board.tiles.slice();
  if (kind === 'swap' && index !== other && tiles[other]) [tiles[index], tiles[other]] = [tiles[other], tile];
  else if (kind === 'turn' && tile.type !== 'bridge') tiles[index] = { ...tile, rotation: (tile.rotation + 1) % 4 };
  else if (kind === 'flip' && tile.type === 'two-face') tiles[index] = { ...tile, face: 1 - tile.face };
  else return board;
  return { ...board, tiles };
}

export function readRun(raw, seed) {
  const run = JSON.parse(raw);
  if (run?.version !== 1 || !Number.isInteger(run.level) || !WALLS[run.level]
    || ![run.moves, run.hints].every(n => Number.isSafeInteger(n) && n >= 0)
    || !Number.isFinite(run.elapsed) || run.elapsed < 0 || typeof run.sailed !== 'boolean'
    || !Array.isArray(run.board?.tiles) || run.board.tiles.length !== SIZE ** 2
    || typeof run.board.high !== 'boolean') return null;
  const initial = startBoard(run.level, seed);
  const ids = new Set();
  for (const tile of run.board.tiles) {
    if (!tile || initial.tiles[tile.id]?.type !== tile.type || ids.has(tile.id)
      || !Number.isInteger(tile.id) || ![0, 1, 2, 3].includes(tile.rotation)
      || !(tile.face === 0 || (tile.type === 'two-face' && tile.face === 1))) return null;
    ids.add(tile.id);
  }
  return run.sailed && traceRiver(run.board).stop ? null : run;
}
