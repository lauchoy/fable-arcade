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

export function peakScales(strength, position, spikes, dome, profile, lift) {
  const x = position % 3 - 1, y = Math.floor(position / 3) - 1;
  const mx = 0.55 * (x + y), mz = 0.55 * (y - x);
  const [dx, dy, dz] = dome.translation;
  const [rx, ry, rz] = dome.scale;
  let fieldScale = 1;
  const scales = spikes.map(({ translation: [px, py, pz] }) => {
    const distance = (px - mx) ** 2 + (pz - mz) ** 2;
    const scale = 0.11 + strength * 0.018 * Math.exp(-distance * 1.3);
    const center = Math.hypot((px - dx) / rx, (pz - dz) / rz);
    for (const [radius, height] of profile) {
      if (height <= 0) continue;
      const edge = center + radius / Math.min(rx, rz);
      const glass = dy + lift + ry * Math.sqrt(Math.max(0, 1 - edge ** 2));
      fieldScale = Math.min(fieldScale, (glass - py - 0.04) / (height * scale));
    }
    return scale;
  });
  return scales.map(scale => scale * Math.max(0, fieldScale));
}

export function readSetup(value, partCount) {
  const inRange = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
  return {
    finish: inRange(value?.finish, 0, FINISHES.length - 1) ? value.finish : 0,
    strength: inRange(value?.strength, 0, 100) ? value.strength : 15,
    position: inRange(value?.position, 0, POSITIONS.length - 1) ? value.position : 4,
    part: inRange(value?.part, 0, partCount - 1) ? value.part : null,
    compared: value?.compared === true,
    sound: value?.sound === true,
    volume: inRange(value?.volume, 0, 100) ? value.volume : 55,
  };
}
