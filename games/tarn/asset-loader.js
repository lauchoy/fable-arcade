import { loadGltf } from '../../assets/67js/gltf.js';
import { tarn as setupTarn } from './tarn.js';

const proceduralField = new WeakMap();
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

export function tarn(env) {
  const field = proceduralField.get(env.recipe);
  if (field) for (const [id, node] of field) {
    const base = env.base.get(id);
    base.geometry = node.geometry;
    if (id === 'dome-glass') {
      base.translation = node.translation;
      base.scale = node.scale;
    }
  }
  setupTarn(env);
}

export async function loadTarnAssets(recipe, { id, entry, params }) {
  if (id !== 'tarn') return null;
  const loaded = await Promise.allSettled(PARTS.map(name =>
    loadGltf(new URL(`./assets/${name}.glb`, import.meta.url).href)
  ));
  const failure = loaded.find(result => result.status === 'rejected');
  if (failure) {
    for (const result of loaded) if (result.status === 'fulfilled') result.value.dispose();
    throw failure.reason;
  }
  const assets = new Map(PARTS.map((name, i) => [`${assetId(name)}:0`, loaded[i].value]));
  const shell = assetId('body-shell');
  proceduralField.set(recipe, new Map(recipe.nodes
    .filter(node => node.id === 'dome-glass' || node.id.startsWith('spike-'))
    .map(node => [node.id, node])));
  recipe.nodes = recipe.nodes.map(node => {
    const { id, translation: [x, y, z] } = node;
    if (id === 'body-shell') {
      // Borrow the imported geometry, not its fixed material, so Tarn's
      // set-node operation can still switch the finish on the drawn shell.
      return { ...node, translation: ANCHORS[id], scale: [1, 1, 1], geometry: `asset:${shell.slice(0, 12)}:0:0` };
    }
    if (id === 'coil-0') return place(node, 'coil', [0, -0.022, 0]);
    if (id.startsWith('coil-')) {
      const { geometry, material, ...group } = node;
      return group;
    }
    if (id.startsWith('spike-')) return { ...place(node, 'spike'), scale: node.scale };
    if (id.startsWith('vent-')) {
      return place(node, 'vent', [x * VENT_SEAT_SCALE, y - 0.0225, z * VENT_SEAT_SCALE]);
    }
    if (id === 'dial') return place(node, id, ANCHORS[id], [0, 0, -Math.SQRT1_2, Math.SQRT1_2]);
    if (id === 'floor') return { ...place(node, id, ANCHORS[id]), scale: [5, 1, 4] };
    if (id === 'studio-backdrop') return { ...place(node, id, ANCHORS[id]), scale: [2, 1, 1] };
    return Object.hasOwn(ANCHORS, id) ? place(node, id, ANCHORS[id]) : node;
  });
  recipe.nodes.push({
    id: 'tarn-shell-source', parent: null, translation: [0, -20, 0],
    rotation: [0, 0, 0, 1], scale: [1, 1, 1], visible: false, asset: { id: shell },
  });
  return assets;
}
