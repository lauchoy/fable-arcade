import { loadGltf } from '../../assets/67js/gltf.js';

const here = name => new URL('./assets/' + name, import.meta.url);
const replaced = new Set([
  'floor', 'wall', 'desk', 'monitor', 'screen', 'monitor-foot', 'tower',
  'keyboard', 'printer', 'paper', 'lamp-post', 'lamp-shade',
]);
const replacedDetail = /^(?:book|drive|key)-\d+$/;
const assetId = /^[a-f0-9]{64}$/;

async function loadFits() {
  const response = await fetch(here('overlay-depths.json'));
  if (!response.ok) throw new Error('Shareware overlay placements unavailable');
  return response.json();
}

function fit(node, values, scale = node.scale) {
  if (!Array.isArray(values) || values.length !== 7 || !values.every(Number.isFinite)) {
    throw new Error('Missing Shareware overlay placement: ' + node.id);
  }
  return { ...node, translation: values.slice(0, 3), rotation: values.slice(3), scale };
}

function fittedNodes(nodes, fits) {
  if (!assetId.test(fits.room) || !assetId.test(fits.head) || fits.room === fits.head) {
    throw new Error('Invalid Shareware asset IDs');
  }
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
  const results = await Promise.allSettled([
    loadGltf(here('room.glb')),
    loadGltf(here('print-head.glb')),
    loadFits(),
  ]);
  try {
    const [room, head, fits] = results.map(result => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    });
    if (![fits.inkScale, fits.lamp].every(value =>
      Array.isArray(value) && value.length === 3 && value.every(Number.isFinite))) {
      throw new Error('Invalid Shareware export placement metadata');
    }
    const nodes = fittedNodes(recipe.nodes, fits);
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
    return new Map([[fits.room + ':0', room], [fits.head + ':0', head]]);
  } catch (error) {
    for (const result of results.slice(0, 2)) {
      if (result.status === 'fulfilled') result.value.dispose?.();
    }
    console.warn('Shareware is using its procedural room:', error);
    return null;
  }
}
