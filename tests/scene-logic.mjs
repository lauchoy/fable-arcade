import assert from 'node:assert/strict';
import { riverLevel, riverConnected, RIVER_PATHS } from '../games/shared/river.js';
import { moveCircle, circleBlocked, segmentBox } from '../games/shared/worlds.js';
import { optics } from '../games/shared/optics.js';
import { aimPour, CLEAN_LIMIT, inMouth, landing, newPour, RECIPES, recipeRecord, tickPour } from '../games/comb/pour.js';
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

const [clover, orange, buckwheat] = RECIPES;
assert(clover.opening > orange.opening && orange.opening > buckwheat.opening);
assert(clover.flow > orange.flow && orange.flow > buckwheat.flow);
const rim = newPour(clover);
aimPour(rim, 1);
for (let i = 0; i < 30; i++) tickPour(rim, clover, 1 / 60);
assert(inMouth(rim, clover), 'one right nudge settles on the edge of the Clover opening');
rim.pouring = true;
tickPour(rim, clover, 1 / 60);
assert(rim.fill > 0);
assert.equal(rim.spill, 0);
const jar = newPour(clover);
assert(!inMouth(jar, clover));
jar.pouring = true;
tickPour(jar, clover, 0.25);
assert.equal(jar.fill, 0);
assert(jar.spill > CLEAN_LIMIT);
jar.pouring = false;
const paused = [jar.fill, jar.spill, jar.pourTime];
aimPour(jar, 1);
aimPour(jar, 1);
tickPour(jar, clover, 1);
assert(inMouth(jar, clover));
assert.deepEqual([jar.fill, jar.spill, jar.pourTime], paused);
jar.pouring = true;
for (let i = 0; i < 100 && jar.pouring; i++) tickPour(jar, clover, 0.05);
assert.equal(jar.fill, 1);
assert(!jar.pouring, 'an imperfect pour can still seal the jar');
const thick = newPour(buckwheat);
thick.pourTime = 1;
assert(landing(thick, buckwheat) < thick.aim, 'thick honey drifts during the pour');
assert.deepEqual(recipeRecord(['fill-1', 'recipe-clover'], clover), { filled: true, clean: false });
assert.deepEqual(recipeRecord(['recipe-buckwheat', 'clean-buckwheat'], buckwheat), { filled: true, clean: true });
assert.equal(newPour(buckwheat).fill, 0);
console.log('Comb logic passed: opening and flow differences, spill, paused steering, imperfect clear and recipe records.');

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
