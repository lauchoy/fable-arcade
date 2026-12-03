import assert from 'node:assert/strict';
import { WALLS, startBoard, traceRiver, suggest, playMove, readRun } from '../games/tile-river/board.js';
import { moveCircle, circleBlocked, segmentBox } from '../games/shared/worlds.js';
import { optics } from '../games/shared/optics.js';
function solveRiver(level, initial) {
  let board = initial;
  for (let move = 0; move < 160 && traceRiver(board).stop; move++) {
    const next = playMove(board, suggest(level, board));
    assert.notEqual(next, board, 'a suggested action must change the board');
    board = next;
  }
  assert.equal(traceRiver(board).stop, null, `wall ${level + 1} must be solvable`);
  return board;
}
for (let level = 0; level < WALLS.length; level++) for (const seed of Array.from({ length: 64 }, (_, i) => i).concat(-7, 2026, NaN)) {
  const board = startBoard(level, seed);
  assert(traceRiver(board).stop, `wall ${level + 1} must start unsolved`);
  assert.deepEqual(traceRiver(solveRiver(level, board)).wet.map(t => t.index), WALLS[level].path);
}
const seed = 7;
const first = startBoard(0, seed);
const offRouteBend = first.tiles.findIndex(t => t.type === 'bend');
assert.equal(playMove(first, { kind: 'swap', index: 10, other: 10 }), first);
const swapped = playMove(first, { kind: 'swap', index: 10, other: offRouteBend });
assert.deepEqual(suggest(0, swapped), { kind: 'swap', index: 10, other: offRouteBend });
assert.deepEqual(suggest(0, playMove(first, { kind: 'swap', index: 12, other: 11 })), { kind: 'turn', index: 11 });
solveRiver(0, swapped);
let bypass = startBoard(1, seed);
for (let i = 10; i <= 14; i++) {
  if (bypass.tiles[i].type !== 'straight') {
    const other = bypass.tiles.findIndex((t, index) => t.type === 'straight' && (index < 10 || index > 14));
    bypass = playMove(bypass, { kind: 'swap', index: i, other });
  }
  if (bypass.tiles[i].rotation % 2) bypass = playMove(bypass, { kind: 'turn', index: i });
}
assert.equal(traceRiver(bypass).stop.reason, 'lesson', 'a full route cannot skip the bridge');
solveRiver(1, bypass);
const combined = solveRiver(5, startBoard(5, seed));
assert.deepEqual(traceRiver(combined).wet.filter(t => t.index === 12).map(t => t.lane), [0, 1]);
assert.equal(traceRiver(playMove(combined, { kind: 'tide' })).stop.reason, 'lock');
const whirl = 13;
assert.equal(traceRiver(playMove(combined, { kind: 'turn', index: whirl })).stop.reason, 'whirlpool');
assert.equal(traceRiver(playMove(combined, { kind: 'flip', index: 7 })).stop.reason, 'gap');
const run = { version: 1, level: 5, moves: 40, hints: 1, sailed: true, board: combined, elapsed: 99 };
assert.deepEqual(readRun(JSON.stringify(run), seed), run);
assert.equal(readRun(JSON.stringify({ ...run, board: startBoard(5, seed) }), seed), null, 'cannot resume uncleared board as sailed');
assert.equal(readRun(JSON.stringify({ ...run, level: 6 }), seed), null, 'cannot load a nonexistent wall');
const wall = { min: [-0.1, 0, -4], max: [0.1, 2, 4] };
assert(circleBlocked(0.3, 0, [wall]));
assert(!circleBlocked(0.5, 0, [wall]));
assert(moveCircle([-1, 0, 0], 5, 0, [wall])[0] <= -0.39, 'a large move cannot tunnel through a thin wall');
assert(moveCircle([-1, 0, 0], 2, 2, [wall])[2] > 1.9, 'movement slides along walls');
assert.deepEqual(segmentBox([-3, 1, 0], [3, 1, 0], wall), { t: 2.9 / 6, axis: 0 });
assert.equal(segmentBox([-3, 3, 0], [3, 3, 0], wall), null, 'shots can pass above cover');
assert.equal(segmentBox([-3, 1, 5], [3, 1, 5], wall), null);
assert(optics(0.5, 0.78).inside, 'the known focus setting reaches the focal mark');
assert.equal(optics(0.5, 0.78).rays.length, 13);
assert(optics(0.5, 0.95).live < optics(0.5, 0).live, 'the iris blocks outer rays');
console.log('Scene logic passed: 402 river starts and solutions, swap and special tiles, resume, collision sweeps, known focus and iris.');
