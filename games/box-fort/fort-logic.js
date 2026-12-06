export const MAX_STARS = 3;
export const MAGAZINE = 5;
export const EYE_HEIGHT = 1.25;
export const ROOMS = [
  { name: 'Gate Hall', tag: 'Read the wind-up', spawn: 3, line: 1, exit: [0, -6.7],
    briefing: 'The lookout flashes before it throws. Step aside when it lines up a shot.',
    bots: [{ id: 0, x: 0, y: 0, z: -4.3, hp: 1, delay: 1.4, windupTime: 1, recovery: 1.5 }] },
  { name: 'Tunnel', tag: 'Go around the crate', spawn: -8.4, line: -10, exit: [0, -17.7],
    briefing: 'The tall crate blocks paper balls and rubber bands. Circle to either side for a clean shot.',
    bots: [{ id: 2, x: 0, y: 0, z: -15, hp: 2, delay: 0.8, windupTime: 1.15, recovery: 2.1 }] },
  { name: 'Tower Room', tag: 'Split the crossfire', spawn: -19.4, line: -20.75, exit: [0, -30.1],
    briefing: 'Use the crate to face one bot at a time. The lookout on the stack needs a higher shot.',
    bots: [{ id: 4, x: -2.8, y: 1.38, z: -26.5, hp: 2, delay: 2.3, windupTime: 1.45, recovery: 3.4 },
      { id: 5, x: 2.8, y: 0, z: -25.3, hp: 2, delay: 0.85, windupTime: 1.2, recovery: 2.7 }] },
];

export const clamp = (n, low, high) => Math.max(low, Math.min(n, high));
const length = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
const add = (a, b, t) => a.map((v, i) => v + b[i] * t);
const direction = (a, b) => {
  const d = length(a, b) || 1;
  return b.map((v, i) => (v - a[i]) / d);
};
export const view = (yaw, pitch) => [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
export const eye = s => [s.player[0], EYE_HEIGHT, s.player[2]];
export const botCenter = b => [b.x, b.y + 0.78, b.z];
export const roomDoor = i => 'gate-' + i;

function intersect(a, b, box) {
  let enter = 0, leave = 1;
  for (let i = 0; i < 3; i++) {
    const d = b[i] - a[i];
    if (Math.abs(d) < 1e-8) {
      if (a[i] < box.min[i] || a[i] > box.max[i]) return null;
      continue;
    }
    const near = (box.min[i] - a[i]) / d, far = (box.max[i] - a[i]) / d;
    enter = Math.max(enter, Math.min(near, far));
    leave = Math.min(leave, Math.max(near, far));
    if (leave < enter) return null;
  }
  return enter;
}

export function bounds(id, center, size) {
  return { id, min: add(center, size, -0.5), max: add(center, size, 0.5) };
}

function firstWall(a, b, walls) {
  let t = 1;
  for (const wall of walls) t = Math.min(t, intersect(a, b, wall) ?? 1);
  return t;
}

function move(s, forward, side, dt, walls) {
  const speed = 3.55 * dt / Math.max(1, Math.hypot(forward, side));
  const dx = (Math.sin(s.yaw) * forward + Math.cos(s.yaw) * side) * speed;
  const dz = (-Math.cos(s.yaw) * forward + Math.sin(s.yaw) * side) * speed;
  const blocked = (x, z) => walls.some(wall => {
    if (wall.min[1] >= EYE_HEIGHT) return false;
    return Math.hypot(x - clamp(x, wall.min[0], wall.max[0]), z - clamp(z, wall.min[2], wall.max[2])) < 0.28;
  });
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.14));
  for (let i = 0; i < steps; i++) {
    const [x, , z] = s.player;
    if (!blocked(x + dx / steps, z)) s.player[0] += dx / steps;
    if (!blocked(s.player[0], z + dz / steps)) s.player[2] += dz / steps;
  }
}

export function enterRoom(s, area, phase = 'ready') {
  Object.assign(s, {
    area, phase, player: [0, 0, ROOMS[area].spawn], yaw: 0, pitch: 0,
    armed: false, health: MAX_STARS, ammo: MAGAZINE, reload: 0, cooldown: 0, immunity: 0,
    bolts: [], trace: null, cue: null, cueTime: 0,
    enemies: ROOMS[area].bots.map(bot => ({ ...bot, wait: bot.delay, windup: 0, locked: null })),
    fired: 0, hits: 0,
  });
}

export function begin(s) {
  if (s.phase === 'ready') enterRoom(s, s.area, 'playing');
}

export function retry(s) {
  if (s.phase === 'defeat') enterRoom(s, s.area, 'playing');
}

function notify(s, events, message, type) {
  s.cue = { message, type };
  s.cueTime = 1.4;
  events.push(type);
}

function fire(s, walls, events) {
  const a = eye(s), b = add(a, view(s.yaw, s.pitch), 38);
  let t = firstWall(a, b, walls), target;
  if (s.armed) for (const bot of s.enemies) {
    if (!bot.hp) continue;
    const hit = intersect(a, b, bounds('', botCenter(bot), [1.03, 1.26, 0.62]));
    if (hit !== null && hit < t) { t = hit; target = bot; }
  }
  s.trace = { a, b: add(a, direction(a, b), t * 38), time: 0.12, hit: !!target };
  s.ammo--; s.fired++; s.cooldown = 0.28;
  if (target) {
    s.hits++;
    target.hp--;
    target.windup = 0;
    target.locked = null;
    target.wait = Math.max(target.wait, 0.8);
    notify(s, events, target.hp ? 'Hit!' : 'Box bot folded!', 'hit');
    if (s.enemies.every(bot => !bot.hp)) {
      s.phase = 'clear'; s.bolts = []; s.reload = 0;
      events.push('clear');
    }
  } else notify(s, events, s.armed ? 'Miss' : 'Practice shot — cross the stripe to engage', 'miss');
}

function attack(s, dt, walls, events) {
  const player = eye(s);
  for (const bot of s.enemies) {
    if (!bot.hp) continue;
    const source = botCenter(bot);
    if (bot.windup > 0) {
      bot.windup -= dt;
      if (bot.windup <= 0) {
        s.bolts.push({ p: source, velocity: direction(source, bot.locked), age: 0 });
        bot.locked = null; bot.wait = bot.recovery;
        events.push('throw');
      }
    } else {
      bot.wait -= dt;
      if (bot.wait <= 0 && firstWall(source, player, walls) === 1) {
        bot.windup = bot.windupTime; bot.locked = player;
        events.push('windup');
      }
    }
  }
  const body = bounds('', [player[0], 0.85, player[2]], [0.78, 1.46, 0.78]);
  for (const bolt of s.bolts) {
    const to = add(bolt.p, bolt.velocity, dt * 8);
    const wall = firstWall(bolt.p, to, walls);
    const hit = intersect(bolt.p, to, body);
    bolt.age += dt;
    if (hit !== null && hit <= wall) {
      bolt.age = 5;
      if (s.immunity === 0) {
        s.health--; s.immunity = 0.85;
        notify(s, events, s.health ? 'Paper hit — one sticker lost' : 'Last sticker lost', 'hurt');
        if (!s.health) {
          s.phase = 'defeat'; s.bolts = [];
          events.push('defeat');
          return;
        }
      }
    } else if (wall < 1) bolt.age = 5;
    bolt.p = to;
  }
  s.bolts = s.bolts.filter(bolt => bolt.age < 3.5);
}

export function step(s, input, dt, solids) {
  const events = [];
  if (s.phase === 'defeat' || s.phase === 'won' || dt === 0) return events;
  const room = ROOMS[s.area];
  const walls = solids.filter(w => s.phase !== 'clear' || w.id !== roomDoor(s.area));
  move(s, input.forward || 0, input.side || 0, dt, walls);
  if (s.phase === 'ready') s.player[2] = Math.max(room.line + 0.2, s.player[2]);
  s.cueTime = Math.max(0, s.cueTime - dt);
  if (s.trace && (s.trace.time -= dt) <= 0) s.trace = null;
  if (s.phase === 'clear') {
    if (Math.hypot(s.player[0] - room.exit[0], s.player[2] - room.exit[1]) < 0.92) events.push('exit');
    return events;
  }
  if (s.phase !== 'playing') return events;
  if (!s.armed && s.player[2] < room.line) { s.armed = true; events.push('armed'); }
  s.cooldown = Math.max(0, s.cooldown - dt);
  s.immunity = Math.max(0, s.immunity - dt);
  if (s.reload > 0 && (s.reload = Math.max(0, s.reload - dt)) === 0) {
    s.ammo = MAGAZINE; notify(s, events, 'Bands ready', 'loaded');
  }
  if (!s.reload && s.ammo < MAGAZINE && (input.reload || (input.fire && !s.ammo))) {
    s.reload = 0.75; notify(s, events, 'Rewrapping bands…', 'reload');
  }
  if (input.fire && s.ammo && !s.reload && !s.cooldown) fire(s, walls, events);
  if (s.armed && s.phase === 'playing') attack(s, dt, walls, events);
  return events;
}
