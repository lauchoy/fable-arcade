import { loadGltf } from '../../assets/67js/gltf.js';

const partsByNode = new Map(Object.entries({
  floor: 'floor',
  'studio-backdrop': 'backdrop',
  vessel: 'jar',
  fill: 'fill',
  lip: 'rim',
  lid: 'tray',
  label: 'label',
  brand: 'wordmark',
  dipper: 'dipper',
}));
const smallParts = new Set(['bead', 'thread', 'spill']);

function partFor(node) {
  if (/^bead-\d+$/.test(node.id)) return 'bead';
  const thread = /^thread-(\d+)$/.exec(node.id);
  if (thread) return Number(thread[1]) < 16 ? 'thread' : 'spill';
  return partsByNode.get(node.id);
}

function assetId(part) {
  return Array.from(part, letter => letter.charCodeAt(0).toString(16)).join('').padEnd(64, '0');
}

function alignDipper(model, node) {
  // The tip was baked at (0.2, 3.66); draw() starts the stream at (0, 3.7).
  const angle = 2 * Math.atan2(node.rotation[2], node.rotation[3]);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const x = (-0.2 * cos + 0.04 * sin) / node.scale[0];
  const y = (0.2 * sin + 0.04 * cos) / node.scale[1];
  return { ...model, parts: model.parts.map(mesh => {
    const matrix = mesh.matrix.slice();
    matrix[12] += x;
    matrix[13] += y;
    return { ...mesh, matrix };
  }) };
}

export async function loadCombAssets(recipe) {
  const placements = recipe.nodes.map(node => [node, partFor(node)]).filter(([, part]) => part);
  const parts = [...new Set(placements.map(([, part]) => part))];
  const results = await Promise.allSettled(parts.map(async part => {
    const model = await loadGltf(new URL(`./assets/${part}.glb`, import.meta.url), { maxBytes: 1024 * 1024 });
    let asset = model;
    if (part === 'dipper') asset = alignDipper(model, placements.find(([, name]) => name === part)[0]);
    else if (smallParts.has(part)) {
      asset = { ...model, parts: model.parts.map(mesh => ({ ...mesh, castShadow: false })) };
    }
    return [`${assetId(part)}:0`, asset];
  }));
  const assets = new Map(results.filter(result => result.status === 'fulfilled').map(result => result.value));
  const failure = results.find(result => result.status === 'rejected');
  if (failure) {
    for (const model of assets.values()) model.dispose();
    throw failure.reason;
  }
  for (const [node, part] of placements) {
    delete node.geometry;
    delete node.material;
    node.asset = { id: assetId(part) };
  }
  for (const node of recipe.nodes) {
    if (!/^dipper-ring-\d+$/.test(node.id)) continue;
    delete node.geometry;
    delete node.material;
  }
  return assets;
}
