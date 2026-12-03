import assert from 'node:assert/strict';
import {
  STATIONS, RAIL, RING_Z, decodeCheckpoint, finalScore, launch, move, newRange,
  planShot, positionAt, resetArea, starsFor, targetAim, tick,
} from './range.js';

export function testPinball() {
  const finishShot = (s, charge = 1) => {
    assert(launch(s, charge));
    assert(!launch(s, charge), 'only one ball can be in flight');
    let event;
    while (s.shot) event = tick(s, 0.03);
    return event;
  };

  const s = newRange();
  move(s, 0, -30);
  assert(s.player[2] > STATIONS[0].targets[0].z, 'the launch line prevents walking past the plates');
  resetArea(s);
  assert.equal(planShot(s, 0).result, 'drain');
  for (const target of STATIONS[0].targets) {
    Object.assign(s, targetAim(s, target));
    assert.equal(finishShot(s), 'drop');
    tick(s, 0.25);
  }
  assert.equal(s.phase, 'ring');
  s.player[2] = RING_Z;
  assert.equal(tick(s, 0.5), null);
  s.player[0] = 2;
  tick(s, 0.5);
  assert.equal(s.capture, 0);
  s.player[0] = 0;
  assert.equal(tick(s, 0.8), 'checkpoint');

  resetArea(s, 1);
  for (const target of STATIONS[1].targets) {
    Object.assign(s, targetAim(s, target, false));
    assert.equal(planShot(s, 1).result, 'wrong-rail');
    Object.assign(s, targetAim(s, target));
    const path = planShot(s, 1);
    const bounce = path.points.find(p => p.bounce);
    assert.equal(bounce.p[0], target.rail * RAIL);
    assert.deepEqual(positionAt(path, bounce.distance), bounce.p);
    assert.equal(finishShot(s), 'drop');
    tick(s, 0.25);
  }
  assert.equal(s.phase, 'ring');

  resetArea(s, 2);
  Object.assign(s, targetAim(s, STATIONS[2].targets[0]));
  assert.equal(planShot(s, 1).result, 'drop');
  s.time = 1.6;
  assert.equal(planShot(s, 1).result, 'hazard', 'test the window on impact, not release');
  for (let death = 1; death <= 2; death++) {
    for (let credit = 0; credit < 3; credit++) {
      s.time = 2;
      assert.equal(finishShot(s), 'hazard');
      tick(s, 0.25);
    }
    assert.equal(s.phase, 'loss');
    assert.equal(s.drains, 3 * death);
    resetArea(s);
    assert.deepEqual(
      [s.phase, s.area, s.credits, s.time, s.yaw, s.charge, s.shot, s.drops.size, s.capture],
      ['shoot', 2, 3, 0, 0, 0, null, 0, 0],
    );
    Object.assign(s, targetAim(s, STATIONS[2].targets[0]));
  }
  assert.equal(finishShot(s), 'drop');
  assert(finalScore(3, s.drains) < finalScore(3, 0));
  assert.deepEqual([0, 3, 6].map(starsFor), [3, 2, 1]);
  assert.deepEqual(decodeCheckpoint('{"v":1,"area":2,"drains":4,"seconds":13}'), { area: 2, drains: 4, seconds: 13 });
  for (const bad of [null, '{', '{"v":2,"area":1}', '{"v":1,"area":3,"drains":0,"seconds":0}']) {
    assert.deepEqual(decodeCheckpoint(bad), { area: 0, drains: 0, seconds: 0 });
  }
  console.log('Pinball logic passed: straight and bank shots, bumper impact, ring hold, retry, scoring and checkpoints.');
}
