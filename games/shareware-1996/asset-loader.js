import { parseGltf } from '../../assets/67js/gltf.js';
import { computer } from './computer.js';

const here = name => new URL('./assets/' + name, import.meta.url);
const replaced = new Set([
  'floor', 'wall', 'desk', 'monitor', 'screen', 'monitor-foot', 'tower',
  'keyboard', 'printer', 'paper', 'lamp-post', 'lamp-shade',
]);
const replacedDetail = /^(?:book|drive|key)-\d+$/;
const assetId = /^[a-f0-9]{64}$/;
const printPaths = new WeakMap();
const gridSize = 16;
const finiteFloat = value => Number.isFinite(value) && Number.isFinite(Math.fround(value));

async function loadFits() {
  const response = await fetch(here('overlay-depths.json'));
  if (!response.ok) throw new Error('Shareware overlay placements unavailable');
  const fits = await response.json();
  if (typeof fits?.room !== 'string' || !assetId.test(fits.room) ||
      typeof fits.head !== 'string' || !assetId.test(fits.head) || fits.room === fits.head) {
    throw new Error('Invalid Shareware asset IDs');
  }
  if (![fits.inkScale, fits.lamp].every(value =>
    Array.isArray(value) && value.length === 3 && value.every(finiteFloat)) ||
    !fits.inkScale.every(value => Math.fround(value) > 0) ||
    !fits.lamp.every(value => Math.abs(value) <= 1e6)) {
    throw new Error('Invalid Shareware export placement metadata');
  }
  return fits;
}

async function loadVerifiedGlb(name, digest) {
  const integrity = 'sha256-' + btoa(String.fromCharCode(...digest.match(/../g).map(byte => parseInt(byte, 16))));
  const response = await fetch(here(name), { integrity });
  if (!response.ok) throw new Error('Shareware model unavailable: ' + name);
  return parseGltf(await response.arrayBuffer());
}

function fit(node, values, scale = node.scale) {
  if (!Array.isArray(values) || values.length !== 7 || !values.every(finiteFloat) ||
      Math.hypot(...values.slice(3)) === 0 ||
      !scale.every(value => finiteFloat(value) && Math.fround(value) > 0)) {
    throw new Error('Invalid Shareware overlay placement: ' + node.id);
  }
  return { ...node, translation: values.slice(0, 3), rotation: values.slice(3), scale };
}

function carriagePath(nodes, head) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const { geometry: { positions }, matrix } of head.parts) {
    for (let i = 0; i < positions.length; i += 3) {
      for (let axis = 0; axis < 3; axis++) {
        const value = matrix[axis] * positions[i] + matrix[axis + 4] * positions[i + 1] +
          matrix[axis + 8] * positions[i + 2] + matrix[axis + 12];
        min[axis] = Math.min(min[axis], value);
        max[axis] = Math.max(max[axis], value);
      }
    }
  }
  if (![...min, ...max].every(finiteFloat)) throw new Error('Invalid Shareware carriage bounds');
  const centerX = (min[0] + max[0]) / 2;
  const centerZ = (min[2] + max[2]) / 2;
  const halfWidth = (max[0] - min[0]) / 2;
  const ink = new Map(nodes.map(node => [node.id, node.translation]));
  const rows = Array.from({ length: gridSize }, (_, row) => {
    const [leftX, leftY, leftZ] = ink.get('pixel-' + row * gridSize);
    const [rightX, rightY, rightZ] = ink.get('pixel-' + (row * gridSize + gridSize - 1));
    const left = leftX + halfWidth, right = rightX - halfWidth;
    const y = Math.max(leftY, rightY) + 0.01 - min[1];
    const z = (leftZ + rightZ) / 2 - centerZ;
    if (left > right || ![left, right, y, z].every(finiteFloat)) {
      throw new Error('Invalid Shareware carriage placement: row ' + row);
    }
    return { left, right, y, z };
  });
  return (row, x) => {
    const { left, right, y, z } = rows[row];
    return [Math.max(left, Math.min(right, x)) - centerX, y, z];
  };
}

function fittedNodes(nodes, fits) {
  if (!nodes.some(node => node.id === 'print-head')) throw new Error('Missing Shareware print head');

  return [
    ...nodes.filter(node => !replaced.has(node.id) && !replacedDetail.test(node.id)).map(node => {
      if (node.id === 'print-head') {
        const { geometry, material, ...carriage } = node;
        return { ...carriage, scale: [1, 1, 1], asset: { id: fits.head } };
      }
      if (node.id.startsWith('screen-pixel-')) return fit(node, fits.screen?.[node.id]);
      if (node.id.startsWith('pixel-')) {
        return fit(node, fits.print?.[node.id], node.scale.map((size, i) => size * fits.inkScale[i]));
      }
      return node;
    }),
    { id: 'postbox-room', translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], asset: { id: fits.room } },
  ];
}

export async function loadSharewareAssets(recipe) {
  let results = [];
  try {
    const fits = await loadFits();
    results = await Promise.allSettled([
      loadVerifiedGlb('room.glb', fits.room),
      loadVerifiedGlb('print-head.glb', fits.head),
    ]);
    const [room, head] = results.map(result => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
    const nodes = fittedNodes(recipe.nodes, fits);
    const path = carriagePath(nodes, head);
    const carriage = nodes.find(node => node.id === 'print-head');
    carriage.translation = path(0, carriage.translation[0]);
    const environment = {
      ...recipe.environment,
      lightDirection: [2, 5, 4],
      keyIntensity: 0.77,
      fillIntensity: 0.40,
      ambientIntensity: 0.36,
      pointLights: [{ ...recipe.environment.pointLights[0], position: fits.lamp, intensity: 12 }],
    };
    recipe.nodes = nodes;
    recipe.environment = environment;
    printPaths.set(recipe, path);
    return new Map([[fits.room + ':0', room], [fits.head + ':0', head]]);
  } catch (error) {
    for (const result of results) {
      if (result.status === 'fulfilled') result.value.dispose?.();
    }
    console.warn('Shareware is using its procedural room:', error);
    return null;
  }
}

export function setupShareware(env) {
  const path = printPaths.get(env.recipe);
  if (path) {
    const set = env.set;
    env.set = (id, fields) => set(id, id === 'print-head' && fields.translation
      ? { ...fields, translation: path(env.state.printRow, fields.translation[0]) }
      : fields);
  }
  return computer(env);
}
