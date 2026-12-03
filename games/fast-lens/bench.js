import { optics, FILM_Z } from '../shared/optics.js';

export const MEDALS = ['', 'Bronze', 'Silver', 'Gold'];
export const BLOCKED_MIN = 3;
export const SETTLE_SECONDS = 0.55;
export const START = { aperture: 0.1, focus: 0.18 };

export const SPECIMENS = [
  {
    label: 'Far · Line chart', distance: 80, detailDistance: 45,
    brief: 'Keep the chart bright and resolve the closer guide mark.',
    target: { live: 7, offset: 35, spot: 5, depth: 5 },
    silver: { live: 9, offset: 22, spot: 3, depth: 3.5 },
    gold: { live: 9, offset: 12, spot: 1.5, depth: 2.25 },
    demo: { aperture: 0.67, focus: 0.59 },
  },
  {
    label: 'Near · Engraved plate', distance: 24, detailDistance: 37,
    brief: 'Refocus on the plate. Close the iris enough to sharpen its recessed detail.',
    target: { live: 5, offset: 35, spot: 5, depth: 6 },
    silver: { live: 5, offset: 22, spot: 3, depth: 4 },
    gold: { live: 7, offset: 12, spot: 1.5, depth: 3 },
    demo: { aperture: 0.8, focus: 0.89 },
  },
];

export function measure(specimen, aperture, focus) {
  const primary = optics(focus, aperture, specimen.distance);
  const detail = optics(focus, aperture, specimen.detailDistance);
  const offset = (primary.zmean - FILM_Z) * 1000;
  const spot = primary.blur * 1000;
  const depth = detail.blur * 1000;
  const { live, blocked } = primary;
  const passes = goal => live >= goal.live && blocked >= BLOCKED_MIN &&
    Math.abs(offset) <= goal.offset && spot <= goal.spot && depth <= goal.depth;
  const grade = passes(specimen.gold) ? 3 : passes(specimen.silver) ? 2 : passes(specimen.target) ? 1 : 0;
  return { ...primary, offset, spot, depth, grade };
}

export function certificate(captures) {
  return {
    grade: Math.min(...captures.map(capture => capture.grade)),
    score: captures.reduce((sum, capture) => sum + 100 * capture.grade, 0),
  };
}
