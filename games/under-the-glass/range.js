export const RAIL = 3.3;
export const RING_Z = -5.35;
export const RING_HOLD = 0.8;
export const CHARGE_TIME = 0.85;
export const BUMPER_CYCLE = 4;
export const BUMPER_OPEN = 1.7;
export const START = [0, 0, 3];
export const EYE_HEIGHT = 1.25;
export const SHOT_HEIGHT = 1.13;

export const STATIONS = [
  { title: 'Lower field', mode: 'Straight shots', targets: [
    { id: 0, x: -1.6, z: -3.5 }, { id: 1, x: 0, z: -3.5 }, { id: 2, x: 1.6, z: -3.5 }
  ] },
  { title: 'Bumper nest', mode: 'Rail banks', targets: [
    { id: 3, x: -1.25, z: -4.5, rail: -1 }, { id: 5, x: 1.25, z: -4.5, rail: 1 }
  ] },
  { title: 'Top lanes', mode: 'Timed bumper', targets: [
    { id: 'bumper', x: 0, z: -4.65 }
  ] }
];

export const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
export const worldZ = (area, z) => z - area * 11;
export const openFor = time => Math.max(0, BUMPER_OPEN - time % BUMPER_CYCLE);
export const shotSpeed = charge => 10 + 17 * charge;
export const scoreFor = area => area * 500;
export const finalScore = (area, drains) => scoreFor(area) + Math.max(0, 600 - 100 * drains);
export const starsFor = drains => drains === 0 ? 3 : drains <= 3 ? 2 : 1;

export function decodeCheckpoint(raw) {
  try {
    const { v, area, drains, seconds } = JSON.parse(raw);
    if (v === 1 && Number.isInteger(area) && area >= 0 && area < STATIONS.length
      && Number.isSafeInteger(drains) && drains >= 0 && Number.isFinite(seconds) && seconds >= 0) {
      return { area, drains, seconds };
    }
  } catch {}
  return { area: 0, drains: 0, seconds: 0 };
}

export function resetArea(s, area = s.area) {
  Object.assign(s, {
    area, player: [...START], yaw: 0, pitch: -0.035, drops: new Set(), time: 0, credits: 3,
    charge: 0, shot: null, trail: null, capture: 0, phase: 'shoot', cooldown: 0
  });
}

export function newRange({ area = 0, drains = 0, seconds = 0 } = {}) {
  const s = { drains, seconds, fired: 0 };
  resetArea(s, area);
  return s;
}

export function move(s, dx, dz) {
  s.player[0] = clamp(s.player[0] + dx, -RAIL + 0.35, RAIL - 0.35);
  s.player[2] = clamp(s.player[2] + dz, s.phase === 'ring' ? -5.95 : 0.6, 3.45);
}

export function look(s, yaw, pitch) {
  s.yaw = clamp(s.yaw + yaw, -1.12, 1.12);
  s.pitch = clamp(s.pitch + pitch, -0.55, 0.45);
}

export function direction(yaw, pitch) {
  return [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
}

export function targetAim(s, target, bank = true) {
  const [x, , z] = s.player;
  const dx = (bank && target.rail ? 2 * target.rail * RAIL - target.x : target.x) - x;
  const dz = z - target.z;
  return {
    yaw: Math.atan2(dx, dz),
    pitch: Math.atan2((target.id === 'bumper' ? 0.85 : 0.95) - SHOT_HEIGHT, Math.hypot(dx, dz))
  };
}

export function planShot(s, charge) {
  const station = STATIONS[s.area];
  const [dx, dy, dz] = direction(s.yaw, s.pitch);
  let x = s.player[0], y = SHOT_HEIGHT, z = s.player[2], vx = dx, distance = 0, bank = 0;
  const points = [{ p: [x, y, z], distance: 0 }];
  const limit = 5.4 + 10.6 * charge;
  const speed = shotSpeed(charge);
  let result = 'drain';

  while (distance < limit - 1e-6) {
    const rail = Math.sign(vx);
    const wallDistance = rail ? (rail * RAIL - x) / vx : Infinity;
    const floorDistance = dy < 0 ? (0.11 - y) / dy : Infinity;
    const roofDistance = dy > 0 ? (2.95 - y) / dy : Infinity;
    const endDistance = z > -6.5 ? (-6.5 - z) / dz : 0;
    let length = Math.min(wallDistance, floorDistance, roofDistance, endDistance, limit - distance);
    let hit;
    for (const t of station.targets) {
      if (s.drops.has(t.id)) continue;
      const at = (t.z - z) / dz;
      if (at < 0 || at > length) continue;
      const h = y + dy * at;
      if (Math.abs(x + vx * at - t.x) <= (t.id === 'bumper' ? 0.65 : 0.49)
        && h >= 0.25 && h <= (t.id === 'bumper' ? 1.37 : 1.65)) {
        hit = t; length = at;
      }
    }
    x += vx * length; y += dy * length; z += dz * length; distance += length;
    const wall = !hit && length === wallDistance && distance < limit;
    points.push({ p: [x, y, z], distance, bounce: wall });
    if (hit) {
      result = hit.rail && hit.rail !== bank ? 'wrong-rail'
        : hit.id === 'bumper' && !openFor(s.time + distance / speed) ? 'hazard' : 'drop';
      return { points, result, hit, speed, distance };
    }
    if (!wall) break;
    if (!bank) bank = rail;
    vx *= -1;
  }
  return { points, result, speed, distance };
}

export function positionAt(plan, distance) {
  const points = plan.points;
  const ix = points.findIndex((point, i) => i > 0 && point.distance >= distance);
  if (ix < 0) return points.at(-1).p;
  const a = points[ix - 1], b = points[ix];
  const t = (distance - a.distance) / (b.distance - a.distance || 1);
  return a.p.map((v, i) => v + (b.p[i] - v) * t);
}

export function launch(s, charge) {
  if (s.phase !== 'shoot' || s.shot || s.cooldown) return false;
  s.shot = { ...planShot(s, clamp(charge, 0, 1)), travelled: 0 };
  s.fired++;
  return true;
}

export function tick(s, dt) {
  s.time += dt;
  s.seconds += dt;
  s.cooldown = Math.max(0, s.cooldown - dt);
  if (s.phase === 'ring') {
    s.capture = Math.hypot(s.player[0], s.player[2] - RING_Z) < 0.74 ? s.capture + dt : 0;
    return s.capture >= RING_HOLD ? 'checkpoint' : null;
  }
  const shot = s.shot;
  if (!shot) return null;
  const previous = shot.travelled;
  shot.travelled = Math.min(shot.distance, previous + shot.speed * dt);
  if (shot.travelled < shot.distance) {
    return shot.points.some(p => p.bounce && p.distance > previous && p.distance <= shot.travelled) ? 'bounce' : null;
  }
  s.trail = { ...shot, until: s.time + 0.6 };
  s.shot = null;
  s.cooldown = 0.24;
  if (shot.result === 'drop') {
    s.drops.add(shot.hit.id);
    if (s.drops.size === STATIONS[s.area].targets.length) s.phase = 'ring';
  } else {
    s.credits--;
    s.drains++;
    if (s.credits === 0) s.phase = 'loss';
  }
  return shot.result;
}
