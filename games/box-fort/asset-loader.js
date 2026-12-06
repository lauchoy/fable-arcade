import { createSharedTextures, loadGltf } from '../../assets/67js/gltf.js';

const parts = [
  'fort-set', 'gate', 'open-marker', 'lane-tape', 'capture-ring', 'box-bot',
  'gate-crate', 'tunnel-crate', 'tower-crate', 'stack-carton', 'rim-carton',
  'windup-beacon', 'tin-body', 'tin-lid', 'biscuit', 'paper-ball',
];
const shadowless = new Set(['lane-tape', 'capture-ring', 'paper-ball']);
const catalog = new Map(parts.map(part => [
  Array.from(`${part}/box-fort`, char => char.charCodeAt(0).toString(16)).join('').padEnd(64, '0'),
  part,
]));

export async function loadAssets(recipe) {
  const ids = [...new Set(recipe.nodes.flatMap(node => node.asset ? [node.asset.id] : []))];
  const sharedTextures = createSharedTextures();
  const assets = new Map();
  try {
    for (const id of ids) {
      const part = catalog.get(id);
      if (!part) throw new Error(`Unknown Box Fort asset: ${id}`);
      const model = await loadGltf(new URL(`./assets/${part}.glb`, import.meta.url), {
        sharedTextures, maxBytes: (part === 'fort-set' ? 8 : 4) * 1024 * 1024,
      });
      model.parts = model.parts.map(mesh => shadowless.has(part) ||
        (part === 'fort-set' && mesh.name.startsWith('Decor_')) ? { ...mesh, castShadow: false } : mesh);
      assets.set(`${id}:0`, model);
    }
  } catch (error) {
    for (const model of assets.values()) model.dispose();
    throw error;
  }
  return assets;
}
