import { loadAgentSceneModules } from '../../assets/67js/agent-scene.js';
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
const glassParts = new Set(['jar', 'bead']);
const economicalGlass = { transmission: 0, alphaMode: 'blend', opacity: 0.12, roughness: 0.08 };
const economicalEffects = { ambientOcclusion: 0, bloom: { strength: 0 } };

export function useEconomicalCombRendering() {
  return matchMedia('(pointer: coarse)').matches;
}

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

export function prepareCombAssets(recipe) {
  Object.assign(recipe.materials.find(material => material.id === 'liquid'), {
    tag: 'surface', transmission: 0,
  });
  if (useEconomicalCombRendering()) {
    delete recipe.environment.areaLights;
    recipe.effects.ambientOcclusion = economicalEffects.ambientOcclusion;
    Object.assign(recipe.effects.bloom, economicalEffects.bloom);
    Object.assign(recipe.materials.find(material => material.id === 'glass'), economicalGlass, { tag: 'surface' });
    for (const node of recipe.nodes) if (node.geometry) node.castShadow = false;
  }
  return new Map();
}

function styleModel(model, part, node, economical) {
  const aligned = part === 'dipper' ? alignDipper(model, node) : model;
  const asset = { ...aligned, parts: aligned.parts.map(mesh => {
    const material = { ...mesh.material };
    if (glassParts.has(part)) {
      Object.assign(material, { transmission: 1, thickness: 0.01, roughness: 0.05, ior: 1.5 });
    } else if (part === 'fill') {
      Object.assign(material, {
        transmission: 0, alphaMode: 'opaque', roughness: 0.05,
        clearcoat: 0.55, clearcoatRoughness: 0.05,
      });
    }
    if (part === 'rim') Object.assign(material, { metallic: 1, roughness: 0.15 });
    const castShadow = !smallParts.has(part) && part !== 'jar' && part !== 'rim' && mesh.castShadow;
    return { ...mesh, material, castShadow };
  }) };
  return economical ? economizeModel(asset, part) : asset;
}

function economizeModel(asset, part) {
  return { ...asset, parts: asset.parts.map(mesh => {
    const material = { ...mesh.material, transmission: 0 };
    if (glassParts.has(part)) Object.assign(material, economicalGlass);
    delete material.normalMap;
    return { ...mesh, material, castShadow: false };
  }) };
}

export async function economizeCombScene(env) {
  await import('../../assets/67js/replace-textured-parts.js');
  const recipe = env.scene.exportRecipe();
  const glass = recipe.materials.find(material => material.id === 'glass');
  const ops = [
    { type: 'remove-material', id: 'glass' },
    { type: 'add-material', material: { ...glass, ...economicalGlass, tag: 'surface' } },
    { type: 'set-environment', environment: { areaLights: [] } },
    { type: 'set-effects', effects: economicalEffects },
  ];
  const originalAssets = new Map();
  const economicalAssets = new Map();
  const procedural = [];
  for (const node of recipe.nodes) {
    const part = partFor(node);
    const key = part && assetId(part) + ':0';
    if (env.assets.has(key) && !originalAssets.has(key)) {
      const asset = env.assets.get(key);
      originalAssets.set(key, asset);
      economicalAssets.set(key, economizeModel(asset, part));
    }
    if (node.geometry) {
      ops.push({ type: 'set-node', id: node.id, castShadow: false });
      procedural.push(env.nodes.get(node.id));
    }
  }
  const { scene, renderer } = env;
  const revision = scene.revision;
  const checkpoint = scene.checkpoint();
  const ratio = renderer.pixelRatio;
  try {
    for (const [key, asset] of economicalAssets) env.assets.set(key, asset);
    scene.apply(ops, { expectedRevision: revision });
    renderer.pixelRatio = Math.min(ratio, 0.5);
    renderer.resize();
    renderer.replaceParts(scene.parts);
  } catch (error) {
    for (const [key, asset] of originalAssets) env.assets.set(key, asset);
    if (scene.revision !== revision) {
      scene.restore(checkpoint, { expectedRevision: scene.revision });
      if (scene.parts.some(part => !renderer.partLocations.has(part))) renderer.replaceParts(scene.parts);
    }
    if (renderer.pixelRatio !== ratio) {
      renderer.pixelRatio = ratio;
      renderer.resize();
    }
    throw error;
  } finally {
    scene.releaseCheckpoint(checkpoint);
  }
  for (const node of procedural) node.castShadow = false;
}

function replaceNodes(env, nodes) {
  const ops = nodes.flatMap(node => [
    { type: 'remove-node', id: node.id },
    { type: 'add-node', node },
  ]);
  env.scene.apply(ops, { expectedRevision: env.scene.revision });
}

function mountModel(env, id, asset, placements, part) {
  const original = placements.map(nodeId => env.nodes.get(nodeId));
  const count = original.length;
  if (part === 'dipper') {
    for (const node of env.nodes.values()) if (/^dipper-ring-\d+$/.test(node.id)) original.push(node);
  }
  const replacements = original.map(({ geometry, material, castShadow, ...node }, index) =>
    index < count ? { ...node, asset: { id } } : node);
  const key = id + ':0';
  env.assets.set(key, asset);
  const revision = env.scene.revision;
  try {
    replaceNodes(env, replacements);
    env.renderer.replaceParts(env.scene.parts);
  } catch (error) {
    env.assets.delete(key);
    if (env.scene.revision !== revision) {
      replaceNodes(env, original);
      env.renderer.replaceParts(env.scene.parts);
    }
    throw error;
  }
}

export async function streamCombAssets(env, isEconomical) {
  const controller = new AbortController();
  const dispose = env.dispose;
  if (dispose) env.dispose = () => { controller.abort(); dispose(); };
  const stop = () => controller.abort();
  window.addEventListener('pagehide', stop, { once: true });
  const { signal } = controller;
  const placements = new Map();
  for (const node of env.nodes.values()) {
    const part = partFor(node);
    if (!part) continue;
    if (!placements.has(part)) placements.set(part, []);
    placements.get(part).push(node.id);
  }
  try {
    await Promise.all([
      loadAgentSceneModules({ nodes: [{ asset: {} }] }),
      import('../../assets/67js/replace-textured-parts.js'),
    ]);
    await Promise.all([...placements].map(async ([part, nodes]) => {
      let model;
      try {
        model = await loadGltf(new URL(`./assets/${part}.glb`, import.meta.url), {
          signal, maxBytes: 1024 * 1024,
          ...(isEconomical() && { maxTexturePixels: 2 * 256 * 256 }),
        });
        if (signal.aborted) { model.dispose(); return; }
        const asset = styleModel(model, part, env.base.get(nodes[0]), isEconomical());
        if (!asset.parts.length) throw new Error('The model has no drawable meshes.');
        mountModel(env, assetId(part), asset, nodes, part);
      } catch (error) {
        model?.dispose();
        if (!signal.aborted) console.warn(`Comb: using procedural ${part}.`, error);
      }
    }));
  } catch (error) {
    if (!signal.aborted) console.warn('Comb: using procedural models.', error);
  } finally {
    window.removeEventListener('pagehide', stop);
  }
}
