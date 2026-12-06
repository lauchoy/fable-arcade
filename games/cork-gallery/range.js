export const ROUNDS = [
  { name: 'Still plates', supply: 9, tip: 'Line up the ring with a plate. Watch where the cork lands.' },
  { name: 'Moving rail', supply: 9, tip: 'Aim a little ahead of a moving plate.' },
  { name: 'Near & far', supply: 8, tip: 'Aim higher for plates on the back shelf.' },
];
export const PLATE_RADIUS = 0.5;

const speed = 26;
const gravity = 9;
const backboard = -3.3;

export function createRange() {
  return {
    phase: 'practice', round: 0, targets: [], shot: null, impact: null,
    corks: Infinity, fired: 0, hits: 0, combo: 0, bestStreak: 0, score: 0,
    roundScores: [], retries: 0, roundTime: 0,
  };
}

export function startRound(s, round, targets) {
  if (s.phase === 'lost') {
    s.retries++;
    Object.assign(s, s.roundStart, { combo: 0 });
  } else {
    s.roundStart = { fired: s.fired, hits: s.hits, bestStreak: s.bestStreak };
  }
  s.phase = 'round';
  s.round = round;
  s.targets = targets;
  s.corks = ROUNDS[round].supply;
  s.shot = null;
  s.impact = null;
  s.score = s.roundScores.reduce((sum, points) => sum + points, 0);
  s.roundTime = 0;
}

export function targetAt(target, time) {
  const [x, y, z] = target.center;
  return [x + (target.travel || 0) * Math.sin(time * 2.8 + target.id * 1.6), y, z];
}

function flightTime(origin, z) { return (origin[2] - z) / speed; }

export function trajectory(shot, age) {
  const [x, y, z] = shot.origin;
  return [x + shot.dx * age, y + shot.dy * age - gravity * age * age / 2, z - speed * age];
}

export function aimFor(origin, target, time) {
  const age = flightTime(origin, target.center[2]);
  const [x, y, z] = targetAt(target, time + age);
  return [x, y + gravity * age * age / 2, z];
}

export function launch(s, origin, aim) {
  if (s.shot || !['practice', 'round'].includes(s.phase) || s.corks === 0) return false;
  const age = flightTime(origin, aim[2]);
  if (!(age > 0)) return false;
  s.shot = { origin, dx: (aim[0] - origin[0]) / age, dy: (aim[1] - origin[1]) / age, age: 0 };
  s.impact = null;
  if (s.phase === 'round') {
    s.fired++;
    s.corks--;
  }
  return true;
}

export function advanceRange(s, dt) {
  const time = s.roundTime;
  s.roundTime += dt;
  const shot = s.shot;
  if (!shot) return null;
  const end = shot.age + dt;
  const stop = flightTime(shot.origin, backboard);
  let hit = null;
  let impactTime = stop;
  for (const target of s.targets) {
    if (target.hit) continue;
    const age = flightTime(shot.origin, target.center[2]);
    if (age < shot.age || age > end || age >= impactTime) continue;
    const point = trajectory(shot, age);
    const center = targetAt(target, time + age - shot.age);
    if (Math.hypot(point[0] - center[0], point[1] - center[1]) <= PLATE_RADIUS) {
      hit = target;
      impactTime = age;
    }
  }
  shot.age = end;
  if (!hit && end < stop) return null;
  s.shot = null;
  s.impact = { hit: Boolean(hit), point: trajectory(shot, impactTime), time: s.roundTime };
  if (hit) {
    hit.hit = true;
    hit.at = s.roundTime;
  }
  if (s.phase === 'practice') return s.impact;
  if (hit) {
    s.hits++;
    s.combo++;
    s.bestStreak = Math.max(s.combo, s.bestStreak);
    s.score += hit.points + s.combo * 10;
  } else {
    s.combo = 0;
  }
  if (s.targets.every(target => target.hit)) {
    s.roundScores.push(s.score - s.roundScores.reduce((sum, points) => sum + points, 0));
    s.phase = s.round === ROUNDS.length - 1 ? 'won' : 'break';
  } else if (!s.corks) {
    s.phase = 'lost';
  }
  return s.impact;
}

export function runStats(s) {
  return {
    accuracy: s.fired ? Math.round(s.hits / s.fired * 100) : 0,
    streak: s.bestStreak,
    score: s.score,
  };
}

export function prizeFor(stats, retries) {
  if (retries) return 0;
  if (stats.accuracy >= 90 && stats.streak >= 5) return 2;
  if (stats.accuracy >= 75 && stats.streak >= 3) return 1;
  return 0;
}
