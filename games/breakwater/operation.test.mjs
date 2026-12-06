import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { battle } from './battle.js';
import {
  HOLD_SECONDS, LOCKER, MAGAZINE, POINTS, RING_RADIUS, SMOKE_SECONDS, SQUAD_COLUMN_SPACING, SQUAD_HOME, SQUAD_SECONDS,
  VEHICLE, VEHICLE_LENGTH, VEHICLE_WRECK,
  advanceCapture, checkpoint, decodeCheckpoint, flatDistance,
  deploySmoke, enterPoint, namedStart, ringOf, toggleLauncher,
} from './operation.js';

const state = { enemies: Array.from({ length: 6 }, (_, id) => ({ id, area: Math.floor(id / 2) })) };
const scene = JSON.parse(readFileSync(new URL('./scene.json', import.meta.url)));
const node = id => scene.nodes.find(part => part.id === id);
const clearGuards = () => state.enemies.filter(enemy => enemy.area === state.area).forEach(enemy => { enemy.hp = 0; });

assert.deepEqual(namedStart(new URLSearchParams('state=c&kit=low')), { area: 2, low: true });
enterPoint(state, 0);
state.player = ringOf(state);
assert.match(toggleLauncher(state), /unlocks at B/);
assert.match(deploySmoke(state), /reserved for C/);
assert.equal(advanceCapture(state, HOLD_SECONDS), false, 'guards contest the ring');
clearGuards();
assert.equal(advanceCapture(state, HOLD_SECONDS / 2), false);
state.player[0] = 2;
assert.equal(advanceCapture(state, HOLD_SECONDS), false);
assert.equal(state.capture, 0, 'leaving the ring interrupts the hold');

enterPoint(state, 1, true);
assert.ok(Math.max(VEHICLE[2], VEHICLE_WRECK[2]) + VEHICLE_LENGTH / 2 < ringOf(state)[2] - RING_RADIUS,
  'both vehicle poses leave the bridge capture ring clear');
const divider = node('divider-1-1');
assert.ok(VEHICLE_WRECK[2] + VEHICLE_LENGTH / 2 < divider.translation[2] - divider.scale[2] / 2,
  'the wreck sits clear of the bridge divider');
assert.equal(state.health, 18);
assert.equal(state.ammo, 1);
assert.match(toggleLauncher(state), /marked launcher crate/);
state.player = [...LOCKER];
assert.equal(toggleLauncher(state), '');
assert.equal(state.equipped, true);
state.player = ringOf(state);
clearGuards();
assert.equal(advanceCapture(state, HOLD_SECONDS), false, 'armour contests the ring');
state.vehicleHp = 0;
assert.equal(advanceCapture(state, HOLD_SECONDS), true);
enterPoint(state, 1);
assert.equal(state.vehicleHp, 2, 'a retry restores the vehicle');
assert.equal(state.ammo, MAGAZINE);
assert.equal(state.launcher, false);

enterPoint(state, 2);
const arm = node('squad-0-arm-1');
const squadWidth = 2 * arm.translation[0] + arm.scale[0];
assert.ok(SQUAD_COLUMN_SPACING > squadWidth, 'adjacent squad members leave room for their arms');
for (const id of ['enemy-4', 'enemy-5']) {
  assert.ok(SQUAD_HOME.every(position => flatDistance(position, node(id).translation) > 1.3),
    id + ' spawns clear of the squad');
}
assert.equal(state.vehicleHp, 0, 'the cleared bridge stays clear');
assert.match(deploySmoke(state), /Clear the yard guards/);
clearGuards();
assert.match(deploySmoke(state), /Move within/);
state.player = [0, 0, -23];
assert.equal(deploySmoke(state), '');
assert.equal(advanceCapture(state, SMOKE_SECONDS - 1), false);
state.player = ringOf(state);
assert.equal(advanceCapture(state, 0.5), false);
assert(state.squad > 0);
assert.equal(advanceCapture(state, 0.6), false);
assert.equal(state.squad, 0, 'the squad falls back if smoke expires');
assert.equal(deploySmoke(state), '');
assert.equal(advanceCapture(state, SQUAD_SECONDS - 0.2), false);
assert.equal(advanceCapture(state, 0.21), false);
assert.equal(advanceCapture(state, HOLD_SECONDS), true);
enterPoint(state, 2);
assert.equal(state.smoke, 0);
assert.equal(state.squad, 0);
assert.equal(state.enemies[4].hp, 2);

const saved = checkpoint(2, 1130, ['area-0', 'area-1', 'vehicle'], 34.2);
assert.deepEqual(decodeCheckpoint(JSON.stringify(saved)), saved);
for (const raw of ['{', '{}', null, JSON.stringify({ ...saved, version: 0 }), JSON.stringify({ ...saved, area: 3 })]) {
  assert.equal(decodeCheckpoint(raw), null);
}

const noop = () => {};
const env = {
  assets: new Map(), state: {}, base: new Map(scene.nodes.map(part => [part.id, part])),
  params: new URLSearchParams(), keys: new Set(), frozen: true,
  canvas: { addEventListener: noop }, set: noop, hide: noop, scale: noop, project: noop, rotate: noop,
  pressed: new Set(), pointer: { clicks: [] },
  point: id => node(id).translation,
};
const view = {
  reduced: { matches: true }, clearInputs: noop, controls: noop, draw: noop, paused: () => false,
  held: () => false, shotPending: () => false, say: noop, tone: noop,
};
const originalMatchMedia = globalThis.matchMedia;
try {
  globalThis.matchMedia = () => ({ matches: false });
  battle(env, view, { area: 0 }, {});
} finally {
  if (originalMatchMedia === undefined) delete globalThis.matchMedia;
  else globalThis.matchMedia = originalMatchMedia;
}
assert.doesNotThrow(() => env.update(0), 'asset maps without a render hook work unchanged');
let renderEnv;
env.assets.beforeRender = context => { renderEnv = context; };
env.update(0);
assert.equal(renderEnv, env);
assert.deepEqual([renderEnv.state.equipped, renderEnv.state.tracers, renderEnv.state.smoke], [false, [], 0]);
assert.deepEqual(renderEnv.camera.eye, [0, 1.25, 3]);
assert.equal(typeof renderEnv.set, 'function');
assert.equal(typeof renderEnv.hide, 'function');

enterPoint(env.state, 2);
env.frozen = false;
env.started = true;
env.state.enemies[4].hp = 0;
env.state.smoke = SMOKE_SECONDS;
env.keys.add('KeyS');
for (let i = 0; i < 3; i++) env.update(0.1);
env.keys.delete('KeyS');
env.keys.add('KeyD');
for (let i = 0; i < 8; i++) env.update(0.1);
env.keys.delete('KeyD');
assert.ok(env.state.player[0] > 3, 'the player can strafe behind the wreck');
env.state.enemies[5].nextFire = 0;
env.update(0.1);
assert.equal(env.state.health, 100, 'the wreck blocks the right guard at the yard spawn');
const behindWreck = env.state.player[2];
env.keys.add('KeyW');
for (let i = 0; i < 8; i++) env.update(0.1);
env.keys.delete('KeyW');
assert.ok(env.state.player[2] < behindWreck && env.state.player[2] > VEHICLE_WRECK[2] + VEHICLE_LENGTH / 2,
  'the wreck stops the player from walking through the hull');
env.state.player = [0, 0, POINTS[2].start];
env.state.enemies[5].nextFire = 0;
env.update(0.1);
assert.equal(env.state.health, 86, 'the same guard can shoot when the wreck is out of the sightline');

const shootRightGuard = () => {
  const { player, enemies } = env.state;
  const [x, , z] = enemies[5].origin;
  env.state.yaw = Math.atan2(x - player[0], player[2] - z);
  env.state.pitch = Math.atan2(0.93 - 1.25, Math.hypot(x - player[0], z - player[2]));
  env.state.cooldown = 0;
  env.pressed.add('Space');
  env.update(0.1);
  env.pressed.delete('Space');
};
env.state.player = [0.76, 0, POINTS[2].start];
shootRightGuard();
assert.equal(env.state.enemies[5].hp, 1, 'a shot above the low side of the tilted hull hits the guard');
env.state.player = [3.04, 0, behindWreck];
shootRightGuard();
assert.equal(env.state.enemies[5].hp, 1, 'a shot through the tilted hull does not hit the guard');

console.log('Breakwater logic passed: ring hold, armour and smoke gates, smoke fallback, full-kit retry, versioned checkpoints.');
