import assert from 'node:assert/strict';
import { createAgentScene, loadAgentSceneModules } from '../assets/67js/agent-scene.js';
import { testPinball } from '../games/under-the-glass/range.test.mjs';
import { WALLS, startBoard, traceRiver, suggest, playMove, readRun } from '../games/tile-river/board.js';
import { moveCircle, circleBlocked, segmentBox } from '../games/shared/worlds.js';
import { optics } from '../games/shared/optics.js';
import tarnScene from '../games/tarn/scene.json' with { type: 'json' };
import { POSITIONS, TARGETS, createPeakField, holdField, matchField, movePosition, readSetup } from '../games/tarn/field.js';
import { CLOSED_POSE, speakerPoseNodes, stepPose } from '../games/tarn/poses.js';
import { PARTS, wave } from '../games/tarn/story.js';
import '../games/breakwater/operation.test.mjs';
import { ROUNDS, advanceRange, aimFor, createRange, launch, prizeFor, runStats, startRound } from '../games/cork-gallery/range.js';
import { aimPour, CLEAN_LIMIT, inMouth, landing, newPour, RECIPES, recipeRecord, tickPour } from '../games/comb/pour.js';
import {
  DELPHI_TRAILS,
  createDelphiState,
  isPrimaryCanvasClick,
  scanMark,
  interpretTrail,
  evaluateOracleQuestion
} from '../games/delphi/delphi-logic.js';
import { SPECIMENS, START, certificate, measure } from '../games/fast-lens/bench.js';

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
const clearedStats = { fired: range.fired, hits: range.hits, streak: range.bestStreak };
startRound(range, 1, targets());
assert(land(range.targets[0]).hit);
while (range.corks > 1) miss();
assert(launch(range, muzzle, aimFor(muzzle, range.targets[1], range.roundTime)));
assert.equal(range.phase, 'round', 'the final cork must land before a loss');
assert.equal(range.corks, 0);
while (range.shot) advanceRange(range, 0.1);
assert.equal(range.phase, 'lost');
assert.equal(range.combo, 1, 'the last cork hit without clearing all plates');
startRound(range, 1, targets());
assert.equal(range.combo, 0, 'a failed round cannot carry its streak into a retry');
assert.deepEqual({ fired: range.fired, hits: range.hits, streak: range.bestStreak }, clearedStats);
assert.equal(range.score, clearedScore);
assert.equal(range.retries, 1);
assert.equal(range.corks, ROUNDS[1].supply);
assert(land(range.targets[0]).hit);
assert.equal(range.score, clearedScore + 110, 'the first retry hit earns a one-hit bonus');
for (const target of range.targets.slice(1)) assert(land(target).hit);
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
  { finish: 1, position: 8, strength: 54, part: 2, comparedParts: [2], sound: true, volume: 0 });
assert.deepEqual(readSetup({ finish: 3, position: 9, strength: '54', part: -1, sound: 'true', volume: -1 }, PARTS.length),
  { finish: 0, position: 4, strength: 15, part: null, comparedParts: [], sound: false, volume: 55 });
assert.deepEqual(readSetup({ comparedParts: [0, 1, 1, 2, 3, -1, '0'] }, PARTS.length).comparedParts, [0, 1, 2]);
for (const part of PARTS) assert.notEqual(wave(part.cycles[0], part.amplitude?.[0]), wave(part.cycles[1], part.amplitude?.[1]));
const dome = tarnScene.nodes.find(node => node.id === 'dome-glass');
const profile = tarnScene.geometries.find(geometry => geometry.id === 'spike').profile;
const peakHeight = Math.max(...profile.map(([, height]) => height));
const apex = dome.translation[1] + dome.scale[1];
const spikes = tarnScene.nodes.filter(node => node.id.startsWith('spike-'));
const peakScales = createPeakField(spikes, dome, profile);
const centerPeak = createPeakField([{ translation: [0, 0.88, 0] }], dome, profile);
const uniformRatio = peakScales(100, 4, false)[0] / peakScales(100, 4, true)[0];
for (const [position] of POSITIONS.entries()) {
  const closed = peakScales(100, position, false);
  for (const [i, { translation }] of spikes.entries()) {
    const [x, y, z] = translation;
    const tip = y + peakHeight * closed[i];
    const glass = dome.translation[1] + dome.scale[1] * Math.sqrt(1 - (x / dome.scale[0]) ** 2 - (z / dome.scale[2]) ** 2);
    assert(tip < apex && tip <= glass - 0.039, 'every closed tip clears the glass at full strength');
  }
  let previous = peakScales(0, position, false);
  for (let strength = 1; strength <= 100; strength++) {
    const closed = peakScales(strength, position, false);
    const open = peakScales(strength, position, true);
    assert(closed.every((scale, i) => scale > previous[i]), 'every peak grows with strength');
    assert(closed.every((scale, i) => Math.abs(scale / open[i] - uniformRatio) < 1e-12),
      'closed mode applies the same factor to every peak, strength and magnet cell');
    previous = closed;
  }
}
assert(centerPeak(100, 4, true)[0] > 1.9, 'an open dome keeps the original peak response');
for (const open of [false, true]) {
  const scales = peakScales(positionTarget.strength, positionTarget.position, open);
  assert.equal(spikes[scales.indexOf(Math.max(...scales))].id, 'spike-2', 'the tallest peak stays nearest the top-right magnet');
}
console.log('Tarn dome clearance and field response passed: all nine cells, monotonic growth and uniform falloff.');
await loadAgentSceneModules(tarnScene);
const speaker = createAgentScene(tarnScene);
const layers = new Map(speakerPoseNodes(tarnScene.nodes).map(([node, layer]) => [node.id, layer]));
const speakerNodes = tarnScene.nodes.filter(node => node.geometry && node.id !== 'studio-backdrop');
const meshes = speaker.inspect({ ids: speakerNodes.map(node => node.id), limit: speakerNodes.length, includeBounds: true }).nodes;
const floor = meshes.find(mesh => mesh.id === 'floor').bounds.max[1];
const maxPeakHeight = peakHeight * centerPeak(100, 4, true)[0];
function assertExploded(pose, label) {
  const intervals = { case: [], coil: [], fluid: [], dome: [] };
  for (const mesh of meshes) {
    if (mesh.id === 'floor') continue;
    const layer = layers.get(mesh.id) ?? layers.get(mesh.parent) ?? 'case';
    const lift = pose[layer] ?? 0;
    const min = mesh.bounds.min[1] + lift;
    // The tallest possible full-strength peak bounds all positions and comparison states.
    const max = mesh.id.startsWith('spike-') ? min + maxPeakHeight : mesh.bounds.max[1] + lift;
    assert(min > floor + 0.01, `${label}: ${mesh.id} clears the floor`);
    intervals[layer].push([min, max]);
  }
  const stack = Object.entries(intervals);
  for (let i = 1; i < stack.length; i++) {
    const [below, lower] = stack[i - 1], [above, upper] = stack[i];
    assert(Math.min(...upper.map(([min]) => min)) > Math.max(...lower.map(([, max]) => max)) + 0.15,
      `${label}: ${above} clears ${below}`);
  }
}
for (const { pose, title } of PARTS) {
  assert.equal(stepPose(CLOSED_POSE, pose, 0, false), pose, 'assembly opens directly to a separated pose');
  assert.equal(stepPose(pose, CLOSED_POSE, 0, false), CLOSED_POSE, 'closing returns directly to assembly');
  assertExploded(pose, title);
  for (const { pose: next, title: nextTitle } of PARTS) {
    let frame = pose;
    for (let i = 0; i < 30; i++) {
      frame = stepPose(frame, next, 1 / 60, false);
      assertExploded(frame, `${title} to ${nextTitle}`);
    }
  }
}
console.log('Tarn exploded poses passed: floor clearance and separated case, coil, fluid and dome throughout the parts guide.');
console.log('Tarn logic passed: visible band limits, dual field match, hold reset, direction bounds, settings and signal pairs.');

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
console.log('Scene logic passed: 402 river starts and solutions, swap and special tiles, resume, collision sweeps, known focus and iris, and Delphi evidence trails.');

const [far, near] = SPECIMENS;
for (const specimen of SPECIMENS) {
  assert.equal(measure(specimen, START.aperture, START.focus).grade, 0);
  assert.equal(measure(specimen, specimen.demo.aperture, specimen.demo.focus).grade, 3);
}
assert.equal(measure(near, 0.67, 0.55).grade, 0, 'the far focus cannot capture the near plate');
assert.equal(measure(far, 0.75, 0.60).grade, 1, 'the far chart can clear with fewer photons than gold');
assert.equal(measure(near, 0.88, 0.89).grade, 2, 'closing the iris can sharpen detail at a cost in light');
const bright = measure(near, 0.80, 0.89);
const deep = measure(near, 0.88, 0.89);
assert(bright.live > deep.live && bright.depth > deep.depth);
const starved = measure(near, 1, 0.89);
assert(starved.spot < near.target.spot && starved.live < near.target.live && !starved.grade);
const wide = measure(far, 0, 0.55);
assert(wide.blocked < 3 && !wide.grade);
assert.deepEqual(certificate([bright, deep]), { grade: 2, score: 500 });
console.log('Fast Lens logic passed: two distances, all three grades, light/depth trade-off and certificate.');

testPinball();
