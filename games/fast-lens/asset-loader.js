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

// First-view models visible immediately on the assembled optical bench + optical train;
// section-only models (iris blades, ray segments) stream in the background unless the URL
// requests a frozen or section view.
const FIRST_VIEW_KEYS = [
  'barrel_ring_aluminum',
  'barrel_ring_brass',
  'focus_grip_ring',
  'optical_element_meniscus',
  'optical_element_biconvex',
  'optical_element_biconcave',
  'iris_blade',
  'optical_ray_segment',
  'sensor_detector',
  'lens_nameplate',
  'optical_bench_floor',
  'studio_backdrop',
];
const BACKGROUND_KEYS = [];

const half = (bounds, axis) => (bounds.max[axis] - bounds.min[axis]) / 2;

function place(node, model, fields = {}) {
  delete node.geometry;
  delete node.material;
  node.asset = { id: model.id };
  Object.assign(node, fields);
}

function applyStudioLighting(recipe) {
  // Neutral studio lighting + AgX tone mapping matching the Blender Cycles renders,
  // eliminating the dark crushed bench and teal-green metallic cast from the stand-in recipe.
  recipe.environment = {
    ...recipe.environment,
    setup: 'studio',
    viewTransform: 'agx',
    environmentIntensity: 1.75,
    environmentRotation: 2.2,
    daylight: 0,
    lightDirection: [-3.5, 5.8, 5.2],
    keyColor: [1.0, 0.96, 0.92],
    keyIntensity: 2.1,
    fillIntensity: 0.92,
    ambientIntensity: 1.05,
    skyTop: [0.64, 0.62, 0.60],
    skyBottom: [0.46, 0.45, 0.44],
    fogColor: [0.42, 0.42, 0.42],
    fogDensity: null,
    areaLights: [
      { position: [-3.8, 5.6, 5.2], direction: [0.45, -0.55, -0.68], width: 5.0, height: 3.8, color: [1.0, 0.97, 0.93], intensity: 18 },
      { position: [0.0, 5.4, -2.2], direction: [0.0, -0.92, 0.38], width: 7.5, height: 2.4, color: [0.99, 0.98, 0.96], intensity: 14 },
      { position: [4.8, 3.0, 4.6], direction: [-0.62, -0.35, -0.70], width: 4.5, height: 3.2, color: [1.0, 0.97, 0.94], intensity: 12 },
    ],
  };
  recipe.effects = {
    ...recipe.effects,
    exposure: 1.65,
    vignette: 0.05,
    ambientOcclusion: 0.14,
    bloom: { strength: 0.04, threshold: 1.5, radius: 0.5 },
  };
  // Replace the stand-in liquid glass material with neutral clear blend glass so any procedural
  // fallback element never triggers the cyan liquid-shader refraction pass.
  const glassMat = recipe.materials?.find(m => m.id === 'glass');
  if (glassMat) {
    Object.assign(glassMat, {
      tag: 'surface',
      color: [0.96, 0.98, 1.0],
      roughness: 0.04,
      metallic: 0,
      opacity: 0.10,
      alphaMode: 'blend',
      doubleSided: true,
    });
  }
}

async function decodeModels(base, models, keys, assets) {
  const loaded = new Set();
  await Promise.all(keys.map(async key => {
    const model = models?.[key];
    if (!model?.file || !model?.id) return;
    try {
      const gltf = await loadGltf(new URL(model.file, base).href);
      assets.set(model.id + ':0', gltf);
      loaded.add(key);
    } catch (err) {
      console.warn(`fast-lens: falling back to procedural geometry for ${key}:`, err);
    }
  }));
  return loaded;
}

function swapNodeFields(node, models, loaded) {
  const { id } = node;
  if (id === 'floor' && loaded.has('optical_bench_floor')) {
    return { model: models.optical_bench_floor, fields: { translation: [0, -0.004, 0], rotation: IDENTITY, scale: [1.9, 1, 1.5] } };
  }
  if (id === 'studio-backdrop' && loaded.has('studio_backdrop')) {
    return { model: models.studio_backdrop, fields: { translation: [0, -0.012, -5.8], rotation: IDENTITY, scale: [2.2, 1.5, 1.5] } };
  }
  if (id === 'lens-name' && loaded.has('lens_nameplate')) {
    return { model: models.lens_nameplate, fields: { translation: [0, 0, 1.55], rotation: IDENTITY, scale: [1, 1, 1] } };
  }
  if (id.startsWith('barrel-ring-')) {
    const key = BRASS_RINGS.has(Number(id.slice(12))) ? 'barrel_ring_brass' : 'barrel_ring_aluminum';
    if (loaded.has(key)) return { model: models[key], fields: { rotation: IDENTITY, scale: [1, 1, 1] } };
  }
  if (id.startsWith('element-')) {
    const [key, rotation] = ELEMENTS[Number(id.slice(8))] || [];
    if (key && loaded.has(key)) {
      const model = models[key];
      const [thickness, radius] = node.scale;
      const r = radius / half(model.bounds, 0);
      return { model, fields: { rotation, scale: [r, thickness / half(model.bounds, 1), r] } };
    }
  }
  if (id.startsWith('blade-') && loaded.has('iris_blade')) {
    return { model: models.iris_blade, fields: { scale: [1, 0.42, 0.85] } };
  }
  if (id === 'detector' && loaded.has('sensor_detector')) {
    const s = node.scale[1] / (2 * half(models.sensor_detector.bounds, 0));
    return { model: models.sensor_detector, fields: { rotation: FACE_FRONT, scale: [s, s, s] } };
  }
  if (id.startsWith('ray-') && loaded.has('optical_ray_segment')) {
    return { model: models.optical_ray_segment, fields: {} };
  }
  return null;
}

let pendingBackground = null;

/**
 * Loads The fast lens Blender kit (games/fast-lens/models/*.glb) and swaps the recipe's
 * primitive stand-ins for it. Each model falls back independently to its procedural shape
 * if its GLB or manifest is unavailable. First-view models load before frame 1; section-only
 * models stream in the background unless the URL requests a frozen or section view.
 */
export async function loadFastLensAssets(recipe, { params } = {}) {
  pendingBackground = null;
  const base = new URL('./models/', import.meta.url);
  let models;
  try {
    const res = await fetch(new URL('manifest.json', base));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    models = await res.json();
    if (!models || typeof models !== 'object') throw new Error('Invalid manifest');
  } catch (err) {
    console.warn('fast-lens: manifest unavailable, keeping procedural scene:', err);
    return null;
  }

  const assets = new Map();
  const loadAllUpfront = Boolean(params?.has('t') || params?.get('view') === '3');
  const upfrontKeys = loadAllUpfront ? [...FIRST_VIEW_KEYS, ...BACKGROUND_KEYS] : FIRST_VIEW_KEYS;
  const loaded = await decodeModels(base, models, upfrontKeys, assets);

  if (loaded.size > 0) applyStudioLighting(recipe);

  // Only replace the 48 procedural knurl boxes and covered middle rings if FocusGripRing loaded.
  if (loaded.has('focus_grip_ring')) {
    recipe.nodes = recipe.nodes.filter(node => !node.id.startsWith('knurl-') &&
      !GRIP_COVERED_RINGS.has(Number(node.id.match(/^barrel-ring-(\d+)$/)?.[1] ?? -1)));
  }

  for (const node of recipe.nodes) {
    const swap = swapNodeFields(node, models, loaded);
    if (swap) place(node, swap.model, swap.fields);
  }

  if (loaded.has('focus_grip_ring')) {
    recipe.nodes.push({
      id: 'focus-grip', parent: 'barrel', translation: [0, GRIP_CENTER, 0], rotation: IDENTITY, scale: [1, 1, 1],
      asset: { id: models.focus_grip_ring.id },
    });
  }

  if (!loadAllUpfront) {
    pendingBackground = { base, models, assets };
  }
  return assets.size ? assets : null;
}

/**
 * Streams section-only GLBs in the background after boot() unlocks the UI and first frame.
 * Safe no-op if all assets loaded upfront or if any model fails to load.
 */
export async function streamFastLensAssets(env) {
  const job = pendingBackground;
  pendingBackground = null;
  if (!job || !env?.scene || !env?.renderer) return;
  const { base, models, assets } = job;
  const loaded = await decodeModels(base, models, BACKGROUND_KEYS, assets);
  if (!loaded.size) return;

  const ops = [];
  for (const node of env.nodes.values()) {
    const baseNode = env.base.get(node.id) || node;
    const swap = swapNodeFields(baseNode, models, loaded);
    if (!swap) continue;
    const nextNode = {
      id: node.id,
      ...(node.parent ? { parent: node.parent } : {}),
      translation: [...(swap.fields.translation ?? node.translation)],
      rotation: [...(swap.fields.rotation ?? node.rotation)],
      scale: [...(swap.fields.scale ?? node.scale)],
      asset: { id: swap.model.id },
    };
    ops.push({ type: 'remove-node', id: node.id }, { type: 'add-node', node: nextNode });
    Object.assign(node, { asset: nextNode.asset, ...swap.fields });
  }
  if (!ops.length) return;
  try {
    for (let i = 0; i < ops.length; i += 256) {
      env.scene.apply(ops.slice(i, i + 256), { expectedRevision: env.scene.revision });
    }
    env.renderer.replaceParts(env.scene.parts);
    env.renderer.shadowsDirty = true;
  } catch (err) {
    console.warn('fast-lens: background GLB swap skipped, keeping procedural fallback:', err);
  }
}
