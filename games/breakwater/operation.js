export const POINTS = [
  { letter: 'A', name: 'Market Square', start: 3, ring: -4.5, debrief: 'Cleared the market and held the first rally ring.' },
  { letter: 'B', name: 'Tram Bridge', start: -7.7, ring: -13.75, debrief: 'Disabled the armoured car and opened the bridge.' },
  { letter: 'C', name: 'Tower Yard', start: -19, ring: -26.5, debrief: 'Screened the crossing and brought the squad into the yard.' },
];
export const LOCKER = [-1.8, 0, -12];
export const VEHICLE = [0, 0, -18];
export const VEHICLE_WRECK = [5.2, 0, -15.8];
export const VEHICLE_LENGTH = 3.5;
export const RING_RADIUS = 1.5;
export const SQUAD_COLUMN_SPACING = 1.2;
export const SQUAD_HOME = Array.from({ length: 6 }, (_, i) => [
  -5.5 + (i % 3) * SQUAD_COLUMN_SPACING, 0, -24.1 + Math.floor(i / 3) * 0.65,
]);
export const SMOKE_SECONDS = 8;
export const HOLD_SECONDS = 1.5;
export const SQUAD_SECONDS = 2.2;
export const MAGAZINE = 12;
export const CHECKPOINT_KEY = 'fable-arcade.breakwater.checkpoint.v1';

export function checkpoint(area, score = 0, marks = [], seconds = 0) {
  return { version: 1, area, score, marks: [...marks], seconds };
}

export function decodeCheckpoint(raw) {
  try {
    const value = JSON.parse(raw);
    if (value?.version === 1 && [1, 2].includes(value.area)
      && Number.isSafeInteger(value.score) && value.score >= 0
      && Array.isArray(value.marks) && value.marks.every(mark => typeof mark === 'string')) {
      const seconds = Number.isFinite(value.seconds) && value.seconds >= 0 ? value.seconds : 0;
      return checkpoint(value.area, value.score, value.marks, seconds);
    }
  } catch { /* Ignore an unreadable local save. */ }
  return null;
}

export function namedStart(params) {
  const name = params.get('state');
  const area = ['area2', 'b', 'tunnel'].includes(name) ? 1
    : ['area3', 'c', 'tower'].includes(name) ? 2 : 0;
  return { area, low: params.get('kit') === 'low' };
}

export function enterPoint(s, area, low = false) {
  Object.assign(s, {
    area, captures: area, player: [0, 0, POINTS[area].start], yaw: 0, pitch: 0,
    health: low ? 18 : 100, ammo: low ? 1 : MAGAZINE, reload: 0, cooldown: 0, hurt: 0,
    capture: 0, vehicleHp: area < 2 ? 2 : 0, launcher: area === 2, equipped: false,
    smoke: 0, squad: 0, threats: 0, tracers: [], time: 0,
  });
  for (const enemy of s.enemies) {
    enemy.hp = enemy.area < area ? 0 : 2;
    enemy.fall = enemy.area < area ? 1 : 0;
    enemy.nextFire = 3.8 + (enemy.id % 2) * 1.15;
  }
}

export const flatDistance = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
export const ringOf = s => [0, 0, POINTS[s.area].ring];
export const insideRing = s => flatDistance(s.player, ringOf(s)) <= RING_RADIUS;
export const guardsLeft = s => s.enemies.filter(enemy => enemy.area === s.area && enemy.hp > 0).length;

export function launcherBlock(s) {
  if (s.area === 0) return 'Launcher unlocks at B after you hold the market ring.';
  if (s.area > 1 || !s.vehicleHp) return 'Launcher is only needed against the armoured car at B.';
  if (!s.launcher && flatDistance(s.player, LOCKER) > 2.3) return 'Approach the marked launcher crate beside the left-hand cover.';
  return '';
}

export function smokeBlock(s) {
  if (s.area < 2) return 'Smoke is reserved for C, where it screens the squad crossing.';
  if (s.smoke > 0) return 'Smoke is already screening the crossing.';
  if (guardsLeft(s)) return 'Clear the yard guards before screening the squad crossing.';
  if (flatDistance(s.player, ringOf(s)) > 5.3) return 'Move within 5 m of the yard ring to screen the crossing.';
  return '';
}

export function toggleLauncher(s) {
  const block = launcherBlock(s);
  if (block) return block;
  s.launcher = true;
  s.equipped = !s.equipped;
  return '';
}

export function deploySmoke(s) {
  const block = smokeBlock(s);
  if (block) return block;
  s.smoke = SMOKE_SECONDS;
  return '';
}

export function advanceCapture(s, dt) {
  const inRing = insideRing(s);
  if (s.smoke > 0) {
    s.smoke = Math.max(0, s.smoke - dt);
    if (s.smoke && inRing) s.squad = Math.min(SQUAD_SECONDS, s.squad + dt);
    if (!s.smoke) s.squad = 0;
  }
  const ready = !guardsLeft(s) && (s.area === 1 ? !s.vehicleHp : s.area !== 2 || s.squad >= SQUAD_SECONDS);
  s.capture = inRing && ready ? Math.min(HOLD_SECONDS, s.capture + dt) : 0;
  return s.capture >= HOLD_SECONDS;
}
