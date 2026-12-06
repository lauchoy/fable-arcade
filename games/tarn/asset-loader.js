import { loadAgentSceneModules } from '../../assets/67js/agent-scene.js';
import { loadGltf } from '../../assets/67js/gltf.js';
import '../../assets/67js/replace-textured-parts.js';

const VENT_SEAT_SCALE = 1.75 / 1.74;

const PARTS = [
  'body-shell', 'rim', 'pool', 'dome-glass', 'coil', 'spike', 'vent',
  'dial', 'floor', 'studio-backdrop',
];

const ANCHORS = {
  'body-shell': [0, 0, 0],
  rim: [0, 0.797, 0],
  pool: [0, 0.80, 0],
  'dome-glass': [0, 0.80, 0],
  dial: [1.60, 0.40, 0.45],
  floor: [0, -0.25, 0],
  'studio-backdrop': [0, -2, -10],
};

function assetId(name) {
  return PARTS.indexOf(name).toString(16).padStart(2, '0') +
    Array.from('tarn-' + name, c => c.charCodeAt(0).toString(16)).join('').padEnd(62, '0');
}

function place(node, name, translation = node.translation, rotation = [0, 0, 0, 1]) {
  const { geometry, material, ...group } = node;
  return { ...group, translation, rotation, scale: [1, 1, 1], asset: { id: assetId(name) } };
}

export function loadTarnAssets() {
  return new Map();
}

function replacement(node, part) {
  const { id, translation: [x, y, z] } = node;
  if (part === 'body-shell') {
    return { ...node, translation: ANCHORS[id], scale: [1, 1, 1],
      geometry: `asset:${assetId(part).slice(0, 12)}:0:0` };
  }
  if (part === 'coil') {
    if (id === 'coil-0') return place(node, 'coil', [0, -0.022, 0]);
    const { geometry, material, ...group } = node;
    return group;
  }
  if (part === 'spike') return { ...place(node, part), scale: node.scale };
  if (part === 'vent') return place(node, part, [x * VENT_SEAT_SCALE, y - 0.0225, z * VENT_SEAT_SCALE]);
  if (id === 'dial') return place(node, id, ANCHORS[id], [0, 0, -Math.SQRT1_2, Math.SQRT1_2]);
  if (id === 'floor') return { ...place(node, id, ANCHORS[id]), scale: [5, 1, 4] };
  if (id === 'studio-backdrop') return { ...place(node, id, ANCHORS[id]), scale: [2, 1, 1] };
  return place(node, part, ANCHORS[id]);
}

function swapPart(env, part, model) {
  const { scene, nodes, base, assets } = env;
  const placements = [...base.values()]
    .filter(({ id }) => ['coil', 'spike', 'vent'].includes(part) ? id.startsWith(part + '-') : id === part)
    .map(original => {
      const current = nodes.get(original.id);
      const placed = replacement({ ...current, translation: original.translation }, part);
      const translation = placed.translation.map((v, i) => v + current.translation[i] - original.translation[i]);
      return { original, placed, node: { ...placed, translation } };
    });
  const ops = placements.flatMap(({ node }) => [
    { type: 'remove-node', id: node.id },
    { type: 'add-node', node },
  ]);
  const id = assetId(part), key = `${id}:0`;
  if (part === 'body-shell') ops.unshift({
    type: 'add-node', node: { id: 'tarn-shell-source', visible: false, asset: { id } },
  });
  // Scene transactions resolve asset placements against the original live Map.
  const revision = scene.revision;
  assets.set(key, model);
  try {
    scene.apply(ops, { expectedRevision: revision });
    env.renderer.replaceParts(scene.parts);
  } catch (error) {
    assets.delete(key);
    if (scene.revision !== revision) {
      scene.restoreRevision(revision, { expectedRevision: scene.revision });
      env.renderer.replaceParts(scene.parts);
    }
    throw error;
  }
  for (const { original, placed, node } of placements) {
    original.translation = placed.translation;
    nodes.set(node.id, node);
  }
}

export function streamTarnAssets(env) {
  const abort = new AbortController();
  const dispose = env.dispose;
  env.dispose = () => {
    abort.abort();
    window.removeEventListener('pagehide', env.dispose);
    dispose();
  };
  window.addEventListener('pagehide', env.dispose, { once: true });

  return new Promise(resolve => requestAnimationFrame(resolve)).then(() => {
    if (abort.signal.aborted) return;
    const modules = loadAgentSceneModules({ nodes: [{ asset: {} }] }).then(() => true, () => false);
    return Promise.all(PARTS.map(async part => {
      let model;
      try {
        model = await loadGltf(new URL(`./assets/${part}.glb`, import.meta.url).href, { signal: abort.signal });
        if (await modules && !abort.signal.aborted && model.parts.length) swapPart(env, part, model);
      } finally {
        if (env.assets.get(`${assetId(part)}:0`) !== model) model?.dispose();
      }
    }).map(request => request.catch(() => {})));
  });
}
