import { createSharedTextures, loadGltf } from '../../assets/67js/gltf.js';

const parts = [
  'carpet-floor', 'side-wall', 'end-wall', 'doorway', 'gate', 'open-marker',
  'floor-stripe', 'lane-tape', 'crate', 'capture-ring', 'box-bot', 'windup-beacon',
  'tin-body', 'tin-lid', 'biscuit', 'paper-ball',
];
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
        sharedTextures, maxBytes: 4 * 1024 * 1024,
      });
      if (['floor-stripe', 'lane-tape', 'capture-ring', 'paper-ball'].includes(part)) {
        model.parts = model.parts.map(mesh => ({ ...mesh, castShadow: false }));
      }
      assets.set(`${id}:0`, model);
    }
  } catch (error) {
    for (const model of assets.values()) model.dispose();
    throw error;
  }
  return assets;
}
