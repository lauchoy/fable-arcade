import assert from 'node:assert/strict';
import { riverLevel, riverConnected, RIVER_PATHS } from '../games/shared/river.js';
import { moveCircle, circleBlocked, segmentBox } from '../games/shared/worlds.js';
import { optics } from '../games/shared/optics.js';
import { TARGETS, holdField, matchField, movePosition, readSetup } from '../games/tarn/field.js';
import { PARTS, wave } from '../games/tarn/story.js';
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
const strengthTarget = TARGETS[0], positionTarget = TARGETS[2];
assert.deepEqual(matchField(28, 0, strengthTarget), { strength: 'match', position: true });
assert.equal(matchField(32, 8, strengthTarget).strength, 'match');
assert.equal(matchField(27, 4, strengthTarget).strength, 'low');
assert.equal(matchField(33, 4, strengthTarget).strength, 'high');
assert.equal(holdField(0.4, 0.2, matchField(85, 4, positionTarget)), 0, 'the second challenge also needs position');
assert.equal(holdField(0.4, 0.2, matchField(82, 2, positionTarget)), 0, 'correct position alone does not count');
assert.equal(holdField(0.4, 0.65, matchField(85, 2, positionTarget)), 1);
assert.equal(movePosition(0, -1, 0), 0, 'left from a corner does not wrap');
assert.equal(movePosition(movePosition(4, 0, -1), 1, 0), positionTarget.position);
assert.deepEqual(readSetup({ finish: 1, position: 8, strength: 54, part: 2, compared: true, sound: true, volume: 0 }, PARTS.length),
  { finish: 1, position: 8, strength: 54, part: 2, compared: true, sound: true, volume: 0 });
assert.deepEqual(readSetup({ finish: 3, position: 9, strength: '54', part: -1, sound: 'true', volume: -1 }, PARTS.length),
  { finish: 0, position: 4, strength: 15, part: null, compared: false, sound: false, volume: 55 });
for (const part of PARTS) assert.notEqual(wave(part.cycles[0], part.amplitude?.[0]), wave(part.cycles[1], part.amplitude?.[1]));
console.log('Tarn logic passed: visible band limits, dual field match, hold reset, direction bounds, settings and signal pairs.');
