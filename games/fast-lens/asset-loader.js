import { loadGltf } from '../../assets/67js/gltf.js';
import { loadAgentSceneModules } from '../../assets/67js/agent-scene.js';
import '../../assets/67js/replace-textured-parts.js';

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

// All 12 kit models; streamFastLensAssets() decodes and mounts each one independently in the
// background so play starts immediately without waiting on downloads, and any decode or mount
// error rolls that model back to its procedural shape while keeping the frame loop alive.
const MODEL_KEYS = [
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

const half = (bounds, axis) => (bounds.max[axis] - bounds.min[axis]) / 2;

function place(node, model, fields = {}) {
  delete node.geometry;
  delete node.material;
  delete node.castShadow;
  delete node.receiveShadow;
  delete node.holdout;
  delete node.shadowCatcher;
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
    environmentIntensity: 0,
    environmentRotation: 1.8,
    specularAntiAliasing: 3.5,
    objectReflections: false,
    daylight: 0,
    lightDirection: [-3.8, 5.2, 4.8],
    keyColor: [1.0, 0.96, 0.90],
    keyIntensity: 4.4,
    fillIntensity: 0,
    ambientIntensity: 0,
    skyTop: [0.64, 0.62, 0.60],
    skyBottom: [0.46, 0.45, 0.44],
    fogColor: [0.42, 0.42, 0.42],
    fogDensity: null,
    areaLights: [
      { position: [-4.2, 5.4, 5.0], direction: [0.48, -0.54, -0.68], width: 5.5, height: 4.0, color: [1.0, 0.96, 0.90], intensity: 60 },
      { position: [0.0, 5.8, -1.5], direction: [0.0, -0.95, 0.30], width: 8.5, height: 3.6, color: [1.0, 0.98, 0.95], intensity: 38 },
      { position: [5.2, 3.2, 4.4], direction: [-0.65, -0.35, -0.68], width: 4.5, height: 3.5, color: [1.0, 0.96, 0.92], intensity: 18 },
      { position: [0.0, 2.2, 6.8], direction: [0.0, -0.15, -0.98], width: 6.5, height: 3.2, color: [1.0, 0.97, 0.93], intensity: 22 },
      { position: [0.0, 2.0, -6.0], direction: [0.0, -0.1, 0.99], width: 7.5, height: 3.5, color: [0.98, 0.97, 0.95], intensity: 16 },
    ],
  };
  recipe.effects = {
    ...recipe.effects,
    exposure: 1.82,
    temperature: 0.08,
    vignette: 0.10,
    ambientOcclusion: 0.22,
    bloom: { strength: 0.06, threshold: 0.95, radius: 0.50 },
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

function swapNodeFields(node, models, key) {
  const { id } = node;
  if (key === 'optical_bench_floor' && id === 'floor') {
    return { model: models.optical_bench_floor, fields: { translation: [0, -0.004, 0], rotation: IDENTITY, scale: [1.9, 1, 1.5] } };
  }
  if (key === 'studio_backdrop' && id === 'studio-backdrop') {
    return { model: models.studio_backdrop, fields: { translation: [0, -0.012, -12.5], rotation: IDENTITY, scale: [3.6, 2.2, 1.5] } };
  }
  if (key === 'lens_nameplate' && id === 'lens-name') {
    return { model: models.lens_nameplate, fields: { translation: [0, 0, 1.55], rotation: IDENTITY, scale: [1, 1, 1] } };
  }
  if (id.startsWith('barrel-ring-')) {
    const idx = Number(id.slice(12));
    const isBrass = BRASS_RINGS.has(idx);
    const wanted = isBrass ? 'barrel_ring_brass' : 'barrel_ring_aluminum';
    if (key === wanted) return { model: models[key], fields: { rotation: IDENTITY, scale: [1, isBrass ? 1.22 : 1.045, 1] } };
  }
  if (id.startsWith('element-')) {
    const [wanted, rotation] = ELEMENTS[Number(id.slice(8))] || [];
    if (wanted === key) {
      const model = models[key];
      const [thickness, radius] = node.scale;
      const r = radius / half(model.bounds, 0);
      return { model, fields: { rotation, scale: [r, thickness / half(model.bounds, 1), r] } };
    }
  }
  if (key === 'iris_blade' && id.startsWith('blade-')) {
    return { model: models.iris_blade, fields: { scale: [1, 0.42, 0.85] } };
  }
  if (key === 'sensor_detector' && id === 'detector') {
    const s = node.scale[1] / (2 * half(models.sensor_detector.bounds, 0));
    return { model: models.sensor_detector, fields: { rotation: FACE_FRONT, scale: [s, s, s] } };
  }
  if (key === 'optical_ray_segment' && id.startsWith('ray-')) {
    return { model: models.optical_ray_segment, fields: {} };
  }
  return null;
}

async function fetchManifest(base) {
  try {
    const res = await fetch(new URL('manifest.json', base));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const models = await res.json();
    if (!models || typeof models !== 'object') throw new Error('Invalid manifest');
    return models;
  } catch (err) {
    console.warn('fast-lens: manifest unavailable, keeping procedural scene:', err);
    return null;
  }
}

async function decodeModel(base, model, key) {
  if (!model?.file || !model?.id) return null;
  try {
    return await loadGltf(new URL(model.file, base).href);
  } catch (err) {
    console.warn(`fast-lens: falling back to procedural geometry for ${key}:`, err);
    return null;
  }
}

function applyOps(scene, ops) {
  for (let i = 0; i < ops.length; i += 256) {
    scene.apply(ops.slice(i, i + 256), { expectedRevision: scene.revision });
  }
}

function mountModelLive(env, models, key, gltf) {
  const model = models[key];
  const assetKey = model.id + ':0';
  const ops = [];
  const updatedNodes = [];
  const removedIds = [];
  let addedGrip = null;

  if (key === 'focus_grip_ring') {
    for (const [id] of env.nodes) {
      const ringMatch = id.match(/^barrel-ring-(\d+)$/);
      if (id.startsWith('knurl-') || (ringMatch && GRIP_COVERED_RINGS.has(Number(ringMatch[1])))) {
        removedIds.push(id);
        ops.push({ type: 'remove-node', id });
      }
    }
    const gripNode = {
      id: 'focus-grip', parent: 'barrel', translation: [0, GRIP_CENTER, 0], rotation: IDENTITY, scale: [1, 1, 1],
      asset: { id: model.id },
    };
    ops.push({ type: 'add-node', node: gripNode });
    addedGrip = gripNode;
  } else {
    for (const [id, node] of env.nodes) {
      const baseNode = env.base.get(id) || node;
      const swap = swapNodeFields(baseNode, models, key);
      if (!swap) continue;
      const next = structuredClone(node);
      place(next, swap.model, swap.fields);
      ops.push({ type: 'remove-node', id }, { type: 'add-node', node: next });
      updatedNodes.push([id, swap.model, swap.fields]);
    }
  }

  if (!ops.length) return false;

  const cp = env.scene.checkpoint();
  const prevRevision = env.scene.revision;
  env.assets.set(assetKey, gltf);
  try {
    applyOps(env.scene, ops);
    env.renderer.replaceParts(env.scene.parts);
    env.renderer.shadowsDirty = true;
  } catch (err) {
    console.warn(`fast-lens: mount failed for ${key}, rolling back to procedural geometry:`, err);
    env.assets.delete(assetKey);
    if (env.scene.revision !== prevRevision) {
      try {
        env.scene.restore(cp, { expectedRevision: env.scene.revision });
        env.renderer.replaceParts(env.scene.parts);
        env.renderer.shadowsDirty = true;
      } catch (rbErr) {
        console.warn(`fast-lens: rollback error for ${key}:`, rbErr);
      }
    }
    gltf?.dispose?.();
    return false;
  } finally {
    try { env.scene.releaseCheckpoint(cp); } catch {}
  }

  if (addedGrip) {
    for (const id of removedIds) {
      env.nodes.delete(id);
      env.base.delete(id);
    }
    env.nodes.set('focus-grip', structuredClone(addedGrip));
    env.base.set('focus-grip', structuredClone(addedGrip));
  } else {
    for (const [id, swapModel, fields] of updatedNodes) {
      const node = env.nodes.get(id);
      const baseNode = env.base.get(id);
      if (node) place(node, swapModel, fields);
      if (baseNode) place(baseNode, swapModel, fields);
    }
  }
  return true;
}

/**
 * Prepares the scene recipe for The fast lens without blocking play on GLB downloads.
 * Normal interactive boot returns an empty live Map immediately so controls and frame 1 start
 * right away; streamFastLensAssets(env) then decodes and mounts each GLB progressively with
 * per-model procedural rollback on 404, corrupt decode, or mount throw.
 * Frozen deterministic frames (?t=...) await models up front so repeated captures match.
 */
export async function loadFastLensAssets(recipe, context = {}) {
  applyStudioLighting(recipe);
  const frozen = Boolean(context?.params?.has?.('t'));
  if (!frozen) return new Map();

  const base = new URL('./models/', import.meta.url);
  const models = await fetchManifest(base);
  if (!models) return null;

  const assets = new Map();
  const loaded = new Set();
  await Promise.all(MODEL_KEYS.map(async key => {
    const gltf = await decodeModel(base, models[key], key);
    if (!gltf) return;
    assets.set(models[key].id + ':0', gltf);
    loaded.add(key);
  }));

  if (loaded.has('focus_grip_ring')) {
    recipe.nodes = recipe.nodes.filter(node => !node.id.startsWith('knurl-') &&
      !GRIP_COVERED_RINGS.has(Number(node.id.match(/^barrel-ring-(\d+)$/)?.[1] ?? -1)));
  }
  for (const node of recipe.nodes) {
    for (const key of loaded) {
      const swap = swapNodeFields(node, models, key);
      if (swap) { place(node, swap.model, swap.fields); break; }
    }
  }
  if (loaded.has('focus_grip_ring')) {
    recipe.nodes.push({
      id: 'focus-grip', parent: 'barrel', translation: [0, GRIP_CENTER, 0], rotation: IDENTITY, scale: [1, 1, 1],
      asset: { id: models.focus_grip_ring.id },
    });
  }
  return assets.size ? assets : null;
}

/**
 * Progressively decodes and mounts all 12 fast-lens GLBs in the background after boot().
 * Each model is mounted in its own try/catch transaction so any 404, decode error, or mount
 * throw leaves that model procedural and keeps the frame loop running.
 */
export function streamFastLensAssets(env) {
  if (!env || env.frozen || !(env.assets instanceof Map)) return Promise.resolve();
  const base = new URL('./models/', import.meta.url);
  const done = (async () => {
    const [models] = await Promise.all([
      fetchManifest(base),
      loadAgentSceneModules({ nodes: [{ asset: { id: '0'.repeat(64) } }] }),
    ]);
    if (!models) return;
    await Promise.all(MODEL_KEYS.map(async key => {
      const gltf = await decodeModel(base, models[key], key);
      if (!gltf) return;
      mountModelLive(env, models, key, gltf);
    }));
  })().catch(err => {
    console.warn('fast-lens: background asset streaming error:', err);
  });
  env.assetsReady = done;
  return done;
}
