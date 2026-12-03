import assert from 'node:assert/strict';
import { riverLevel, riverConnected, RIVER_PATHS } from '../games/shared/river.js';
import { moveCircle, circleBlocked, segmentBox } from '../games/shared/worlds.js';
import { optics } from '../games/shared/optics.js';
import { ROUNDS, advanceRange, aimFor, createRange, launch, prizeFor, runStats, startRound } from '../games/cork-gallery/range.js';
for (let level = 0; level < 6; level++) for (const seed of [0, 1, 7, 2026]) {
  const { tiles } = riverLevel(level, seed);
  assert.equal(riverConnected(tiles), null, `wall ${level} must start unsolved`);
  tiles.forEach(t => { t.rotation = t.goal; });
  assert.deepEqual(riverConnected(tiles), RIVER_PATHS[level]);
}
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
console.log('Scene logic passed: 24 river starts and solutions, collision sweeps, known focus and iris.');

const range = createRange();
const muzzle = [0, 2.25, 8.8];
const targets = () => [
  { id: 0, center: [-2, 1.35, 0], points: 100 },
  { id: 1, center: [1, 2.45, -0.9], travel: 0.31, points: 145 },
  { id: 2, center: [2, 3.55, -1.8], points: 190 },
];
function resolveCork(s, point) {
  assert(launch(s, muzzle, point));
  assert(!launch(s, muzzle, point), 'a shot in flight blocks the trigger');
  let impact;
  for (let step = 0; step < 6 && !impact; step++) impact = advanceRange(s, 0.1);
  assert(impact, 'every shot resolves');
  return impact;
}
const land = target => resolveCork(range, aimFor(muzzle, target, range.roundTime));
const miss = () => resolveCork(range, [-8, 6, 0]);
range.targets = targets().slice(0, 1);
assert(land(range.targets[0]).hit);
assert.deepEqual(runStats(range), { accuracy: 0, streak: 0, score: 0 });
startRound(range, 0, targets());
assert(land(range.targets[0]).hit);
assert.equal(range.combo, 1);
assert(!miss().hit);
assert.equal(range.combo, 0);
assert(land(range.targets[1]).hit, 'a stepped shot must intercept the moving plate at the actual crossing time');
assert.equal(range.combo, 1);
assert.equal(range.score, 265);
assert(land(range.targets[2]).hit);
assert.equal(range.phase, 'break');
assert(!launch(range, muzzle, [-8, 6, 0]));
const clearedScore = range.score;
startRound(range, 1, targets());
assert(land(range.targets[0]).hit);
while (range.corks > 1) miss();
assert(launch(range, muzzle, [-8, 6, 0]));
assert.equal(range.phase, 'round', 'the final cork must land before a loss');
assert.equal(range.corks, 0);
while (range.shot) advanceRange(range, 0.1);
assert.equal(range.phase, 'lost');
startRound(range, 1, targets());
assert.equal(range.score, clearedScore);
assert.equal(range.retries, 1);
assert.equal(range.corks, ROUNDS[1].supply);
for (const target of range.targets) assert(land(target).hit);
startRound(range, 2, targets());
for (const target of range.targets.slice(0, 2)) assert(land(target).hit);
while (range.corks > 1) miss();
assert(land(range.targets[2]).hit);
assert.equal(range.phase, 'won', 'clearing the last plate with the last cork wins');
assert.equal(range.roundScores.length, 3);
assert.equal(prizeFor({ accuracy: 90, streak: 5 }, 0), 2);
assert.equal(prizeFor({ accuracy: 75, streak: 3 }, 0), 1);
assert.equal(prizeFor({ accuracy: 100, streak: 15 }, 1), 0);
console.log('Cork Gallery logic passed: practice isolation, swept plate hits, streak reset, retry rollback, last-cork win and prizes.');
