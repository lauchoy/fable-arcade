import { loadAgentSceneModules } from '../../assets/67js/agent-scene.js';
import { proceduralParts } from './procedural-parts.js';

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

export function createAssetLoader() {
  const placements = new Map();
  const assets = new Map();

  function prepare(recipe) {
    const fallbacks = [];
    for (const node of recipe.nodes) {
      const { id, asset } = node;
      delete node.asset;
      if (!Object.hasOwn(proceduralParts, id)) continue;
      const meshes = proceduralParts[id].map(([parent, geometry, material, rotation]) => ({
        id: `${parent}-fallback`, parent, geometry, material,
        ...(rotation && { rotation, scale: [1, 1, 0.13], translation: [0, 0.007, 0] }),
      }));
      if (id === 'fort-set') meshes.push({
        id: 'ceiling-fallback', parent: id, geometry: 'flat', material: 'card',
        translation: [0, 3.75, -13.55], scale: [10.12, 0.08, 36.7], castShadow: false,
      });
      fallbacks.push(...meshes);
      if (catalog.has(asset?.id) && Object.keys(asset).length === 1) {
        if (!placements.has(asset.id)) placements.set(asset.id, []);
        placements.get(asset.id).push({ id, meshes });
      }
    }
    recipe.nodes.push(...fallbacks);
    return assets;
  }

  async function stream({ scene, renderer }, signal) {
    if (!placements.size || signal.aborted) return;
    const [{ createSharedTextures, loadGltf }] = await Promise.all([
      import('../../assets/67js/gltf.js'),
      import('../../assets/67js/replace-textured-parts.js'),
      loadAgentSceneModules({ nodes: [{ asset: {} }] }),
    ]);
    const sharedTextures = createSharedTextures();
    await Promise.all([...placements].map(async ([id, nodes]) => {
      const part = catalog.get(id);
      const key = `${id}:0`;
      let model;
      try {
        model = await loadGltf(new URL(`./assets/${part}.glb`, import.meta.url), {
          sharedTextures, signal, maxBytes: (part === 'fort-set' ? 8 : 4) * 1024 * 1024,
        });
        if (signal.aborted) return model.dispose();
        if (!model.parts.length) throw Error('No meshes in model');
        model.parts = model.parts.map(mesh => shadowless.has(part) ||
          (part === 'fort-set' && mesh.name.startsWith('Decor_')) ? { ...mesh, castShadow: false } : mesh);
        const ops = nodes.flatMap(({ id: nodeId, meshes }) => [
          ...meshes.map(mesh => ({ type: 'remove-node', id: mesh.id })),
          { type: 'set-node', id: nodeId, asset: { id } },
        ]);
        const revision = scene.revision;
        assets.set(key, model);
        scene.apply(ops, { expectedRevision: revision });
        try {
          renderer.replaceParts(scene.parts);
        } catch (error) {
          scene.restoreRevision(revision, { expectedRevision: scene.revision });
          renderer.replaceParts(scene.parts);
          throw error;
        }
      } catch (error) {
        assets.delete(key);
        model?.dispose();
        if (!signal.aborted) console.warn(`Box Fort: using procedural ${part}`, error);
      }
    }));
  }

  return { prepare, stream };
}
