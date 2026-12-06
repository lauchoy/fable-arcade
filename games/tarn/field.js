export const POSITIONS = [
  'Top left', 'Top', 'Top right', 'Left', 'Center', 'Right', 'Bottom left', 'Bottom', 'Bottom right',
];
export const FINISHES = [
  { name: 'Graphite', material: 'ink' },
  { name: 'Silver', material: 'silver' },
  { name: 'Brass', material: 'gold' },
];
export const TARGETS = [
  { strength: 30 },
  { strength: 60 },
  { strength: 85, position: 2 },
  { strength: 45, position: 7 },
];
export const HOLD_SECONDS = 1;
export const BAND_RADIUS = 2;

export function movePosition(position, dx, dy) {
  const bound = n => Math.min(2, Math.max(0, n));
  return bound(Math.floor(position / 3) + dy) * 3 + bound(position % 3 + dx);
}

export function matchField(strength, position, target) {
  const offset = strength - target.strength;
  return {
    strength: offset < -BAND_RADIUS ? 'low' : offset > BAND_RADIUS ? 'high' : 'match',
    position: target.position === undefined || position === target.position,
  };
}

export function holdField(elapsed, dt, match) {
  return match.strength === 'match' && match.position ? Math.min(HOLD_SECONDS, elapsed + dt) : 0;
}

const rawPeakScale = (strength, falloff) => 0.11 + strength * 0.018 * falloff;

export function createPeakField(spikes, dome, profile) {
  const falloffs = POSITIONS.map((_, position) => {
    const x = position % 3 - 1, y = Math.floor(position / 3) - 1;
    const mx = 0.55 * (x + y), mz = 0.55 * (y - x);
    return spikes.map(({ translation: [px, , pz] }) => Math.exp(-1.3 * ((px - mx) ** 2 + (pz - mz) ** 2)));
  });
  const [dx, dy, dz] = dome.translation;
  const [rx, ry, rz] = dome.scale;
  let closedScale = 1;
  for (const [i, { translation: [px, py, pz] }] of spikes.entries()) {
    const maxScale = rawPeakScale(100, Math.max(...falloffs.map(row => row[i])));
    const center = Math.hypot((px - dx) / rx, (pz - dz) / rz);
    for (const [radius, height] of profile) {
      if (height <= 0) continue;
      const edge = center + radius / Math.min(rx, rz);
      const glass = dy + ry * Math.sqrt(Math.max(0, 1 - edge ** 2));
      closedScale = Math.min(closedScale, (glass - py - 0.04) / (height * maxScale));
    }
  }
  return (strength, position, open) => {
    const scale = open ? 1 : Math.max(0, closedScale);
    return falloffs[position].map(falloff => scale * rawPeakScale(strength, falloff));
  };
}

export function readSetup(value, partCount) {
  const inRange = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
  const part = inRange(value?.part, 0, partCount - 1) ? value.part : null;
  const comparedParts = Array.isArray(value?.comparedParts)
    ? [...new Set(value.comparedParts.filter(index => inRange(index, 0, partCount - 1)))]
    : value?.compared === true && part !== null ? [part] : [];
  return {
    finish: inRange(value?.finish, 0, FINISHES.length - 1) ? value.finish : 0,
    strength: inRange(value?.strength, 0, 100) ? value.strength : 15,
    position: inRange(value?.position, 0, POSITIONS.length - 1) ? value.position : 4,
    part,
    comparedParts,
    sound: value?.sound === true,
    volume: inRange(value?.volume, 0, 100) ? value.volume : 55,
  };
}
