export const PARTS = [
  {
    title: 'Voice coil', label: 'COIL', copy: 'A current runs through the coil. As the current changes, the coil moves back and forth in a magnetic field.',
    signals: ['Slow current', 'Fast current'], cycles: [2, 5], tones: [160, 400],
    comparison: 'The fast signal packs more waves into the same time. That makes a higher note.',
    spread: [1.3, 1.7, 0.35], strength: 35,
  },
  {
    title: 'Ferrofluid', label: 'FLUID', copy: 'Tiny magnetic particles float in an oil. A stronger field pulls the fluid into taller peaks. The peaks show the field; they do not make the sound.',
    signals: ['Low drive', 'High drive'], cycles: [3, 3], amplitude: [0.26, 0.87], tones: [230, 230], gains: [0.03, 0.09],
    comparison: 'The pitch stays the same. The taller wave shows a stronger signal, which can drive a louder note.',
    spread: [2.1, 0.28, 0.65], strength: 22,
  },
  {
    title: 'Speaker case', label: 'CASE', copy: 'The case holds the driver steady. It also separates the waves from the front and back, so they do not cancel each other.',
    signals: ['Some waves cancel', 'Waves stay apart'], cycles: [3, 3], amplitude: [0.12, 0.73], tones: [200, 200], gains: [0.02, 0.08],
    comparison: 'Less cancellation gives a larger wave. This pair models the effect; it is not a recording of the speaker.',
    spread: [1.4, 0.8, 1.15], strength: 55,
  },
];

export function wave(cycles, amplitude = 0.63) {
  return Array.from({ length: 101 }, (_, x) => {
    const y = 16 + Math.sin(x / 100 * cycles * 2 * Math.PI) * 15 * amplitude;
    return (x ? 'L' : 'M') + x + ' ' + y.toFixed(1);
  }).join('');
}
