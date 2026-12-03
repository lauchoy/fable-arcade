import assert from 'node:assert/strict';
import { riverLevel, riverConnected, RIVER_PATHS } from '../games/shared/river.js';
import { moveCircle, circleBlocked, segmentBox } from '../games/shared/worlds.js';
import { optics } from '../games/shared/optics.js';
import { TARGETS, holdField, matchField, movePosition, readSetup } from '../games/tarn/field.js';
import { PARTS, wave } from '../games/tarn/story.js';
import {
  DELPHI_TRAILS,
  createDelphiState,
  isPrimaryCanvasClick,
  scanMark,
  interpretTrail,
  evaluateOracleQuestion
} from '../games/delphi/delphi-logic.js';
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

// Delphi evidence trails, primary-click scanning, and oracle matching
assert.equal(isPrimaryCanvasClick({ button: 0 }), true);
assert.equal(isPrimaryCanvasClick({ button: 2 }), false, 'right-click must not scan a mark');
assert.equal(isPrimaryCanvasClick({ button: 1 }), false, 'middle-click must not scan a mark');
const ds = createDelphiState();
for (const gibberish of ['abcd', 'efgh', 'ijkl', '   ', 'How do I change the sound?', 'Can I check the volume?', 'Where can I check the result of a football match?']) {
  const res = evaluateOracleQuestion(ds, gibberish);
  assert.equal(res.ok, false, 'unknown, unrelated, or short questions must not advance trails');
  assert.equal(res.milestone, null);
}
assert.equal(evaluateOracleQuestion(ds, 'Why do we run a test?').trailIndex, 0, 'natural test question matches Research');
assert.equal(evaluateOracleQuestion(ds, 'Why do we need benchmarks?').trailIndex, 1, 'plural benchmarks question matches Models');
assert.equal(ds.trailsDone.length, 0);
assert.equal(interpretTrail(ds, 0).changed, false, 'cannot interpret before scanning');
assert.equal(evaluateOracleQuestion(ds, DELPHI_TRAILS[0].prompts[0]).kind, 'needs-scan');
assert.equal(scanMark(ds, 0).milestone, 'scan-0');
assert.equal(scanMark(ds, 0).changed, false, 'rescanning a mark does not duplicate');
assert.equal(evaluateOracleQuestion(ds, DELPHI_TRAILS[0].prompts[0]).kind, 'needs-interpret');
assert.equal(interpretTrail(ds, 0, DELPHI_TRAILS[0].interpretations[1].id).milestone, 'interpret-0');
assert.equal(ds.readings[0], DELPHI_TRAILS[0].interpretations[1].id, 'alternate reading is accepted');
const q0 = evaluateOracleQuestion(ds, DELPHI_TRAILS[0].prompts[0]);
assert.equal(q0.kind, 'complete');
assert.equal(q0.milestone, 'trail-0');
assert.equal(evaluateOracleQuestion(ds, DELPHI_TRAILS[0].prompts[1]).kind, 'repeat');
for (const i of [1, 2]) {
  assert.equal(scanMark(ds, i).milestone, 'scan-' + i);
  assert.equal(interpretTrail(ds, i).milestone, 'interpret-' + i);
  assert.equal(evaluateOracleQuestion(ds, DELPHI_TRAILS[i].prompts[0]).milestone, 'trail-' + i);
}
assert.deepEqual(ds.trailsDone, [0, 1, 2]);
console.log('Scene logic passed: 24 river starts and solutions, collision sweeps, known focus and iris, and Delphi evidence trails.');
