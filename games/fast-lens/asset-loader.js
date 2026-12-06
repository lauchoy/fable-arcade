import { loadGltf } from '../../assets/67js/gltf.js';

// Quarter turns about Z that point a GLB's +Y axis (the kit's optical / face axis) along -X or +X.
const FACE_FRONT = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
const FACE_REAR = [0, 0, -Math.SQRT1_2, Math.SQRT1_2];
const IDENTITY = [0, 0, 0, 1];

// Element types and facing follow the optics.js prescription: menisci convex to the front,
// a biconvex and a biconcave, and three rear menisci turned to face the sensor.
const ELEMENTS = [
  ['optical_element_meniscus', FACE_FRONT],
  ['optical_element_meniscus', FACE_FRONT],
  ['optical_element_biconvex', FACE_FRONT],
  ['optical_element_meniscus', FACE_REAR],
  ['optical_element_biconcave', FACE_FRONT],
  ['optical_element_meniscus', FACE_REAR],
  ['optical_element_meniscus', FACE_REAR],
];
const BRASS_RINGS = new Set([0, 4, 8]);
const GRIP_COVERED_RINGS = new Set([5, 6, 7]);
const GRIP_CENTER = 0.12;

const half = (bounds, axis) => (bounds.max[axis] - bounds.min[axis]) / 2;

function place(node, model, fields = {}) {
  delete node.geometry;
  delete node.material;
  node.asset = { id: model.id };
  Object.assign(node, fields);
}

/**
 * Loads The fast lens Blender kit (games/fast-lens/models/*.glb) and swaps the recipe's
 * primitive stand-ins for it. The node ids, parents and the transforms game.js drives stay
 * the same, so the game logic is unchanged.
 */
export async function loadFastLensAssets(recipe) {
  const base = new URL('./models/', import.meta.url);
  const models = await (await fetch(new URL('manifest.json', base))).json();
  const decoded = await Promise.all(Object.values(models).map(async model =>
    [model.id + ':0', await loadGltf(new URL(model.file, base).href)]));
  const assets = new Map(decoded);

  // The 48 knurl boxes become one knurled FocusGripRing between brass rings 4 and 8.
  recipe.nodes = recipe.nodes.filter(node => !node.id.startsWith('knurl-') &&
    !GRIP_COVERED_RINGS.has(Number(node.id.match(/^barrel-ring-(\d+)$/)?.[1] ?? -1)));

  for (const node of recipe.nodes) {
    const { id } = node;
    if (id === 'floor') {
      place(node, models.optical_bench_floor, { translation: [0, -0.004, 0], rotation: IDENTITY, scale: [1, 1, 1] });
    } else if (id === 'studio-backdrop') {
      place(node, models.studio_backdrop, { translation: [0, -0.012, -10.2], rotation: IDENTITY, scale: [1, 1, 1] });
    } else if (id === 'lens-name') {
      place(node, models.lens_nameplate, { translation: [0, 0, 1.55], rotation: IDENTITY, scale: [1, 1, 1] });
    } else if (id.startsWith('barrel-ring-')) {
      const ring = BRASS_RINGS.has(Number(id.slice(12))) ? models.barrel_ring_brass : models.barrel_ring_aluminum;
      place(node, ring, { rotation: IDENTITY, scale: [1, 1, 1] });
    } else if (id.startsWith('element-')) {
      // The stand-in is a unit sphere scaled to [half thickness, radius, radius].
      const [key, rotation] = ELEMENTS[Number(id.slice(8))];
      const model = models[key];
      const [thickness, radius] = node.scale;
      const r = radius / half(model.bounds, 0);
      place(node, model, { rotation, scale: [r, thickness / half(model.bounds, 1), r] });
    } else if (id.startsWith('blade-')) {
      // Scale local Y by 0.42 (min Y -0.252, max Y +0.084) so the inner edge tracks optics.js
      // apertureRadius (~0.19m at aperture=0.80, ~0.25m at 0.67) without crossing the center ray
      // or protruding past the barrel wall (outer edge <= 0.84m at aperture=0.10).
      place(node, models.iris_blade, { scale: [1, 0.42, 0.85] });
    } else if (id === 'detector') {
      const s = node.scale[1] / (2 * half(models.sensor_detector.bounds, 0));
      place(node, models.sensor_detector, { rotation: FACE_FRONT, scale: [s, s, s] });
    } else if (id.startsWith('ray-')) {
      place(node, models.optical_ray_segment);
    }
  }
  recipe.nodes.push({
    id: 'focus-grip', parent: 'barrel', translation: [0, GRIP_CENTER, 0], rotation: IDENTITY, scale: [1, 1, 1],
    asset: { id: models.focus_grip_ring.id },
  });
  return assets;
}
