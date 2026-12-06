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
const causticName = 'Jar caustic';
const contactName = 'Jar contact shadow';
const opaqueHoney = { transmission: 0, alphaMode: 'opaque', opacity: 1, roughness: 0.05, clearcoat: 0.55, clearcoatRoughness: 0.05 };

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

function honeyGradient(geometry) {
  const { positions } = geometry;
  const colors = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const height = Math.max(0, Math.min(1, positions[i + 1] + 0.5));
    const radius = Math.hypot(positions[i], positions[i + 2]);
    const rim = height ** 6 * Math.min(1, radius ** 5);
    colors.set([0.36 + 0.43 * height + 0.21 * rim, 0.21 + 0.43 * height + 0.32 * rim,
      0.15 + 0.35 * height + 0.32 * rim], i);
  }
  return { ...geometry, colors };
}

function trayDecal(name, matrix, alphaMode, opacity, stops) {
  const image = document.createElement('canvas');
  image.width = image.height = 64;
  const ctx = image.getContext('2d');
  const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 31);
  for (const [radius, color] of stops) gradient.addColorStop(radius, color);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 64, 64);
  return {
    name, castShadow: false,
    geometry: {
      positions: new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1]),
      normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
      uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
      indices: new Uint32Array([0, 2, 1, 0, 3, 2]),
    },
    matrix: new Float32Array(matrix),
    material: {
      name, tag: 'unlit', color: [1, 1, 1], metallic: 0, roughness: 1, alphaMode, opacity,
      map: { image, colorSpace: 'srgb', wrapS: 33071, wrapT: 33071, minFilter: 9987, magFilter: 9729 },
    },
  };
}

function trayLighting() {
  return [
    trayDecal(causticName, [0.36, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0.42, 0, 0.13, 0.025, -0.21, 1], 'add', 0.30, [
      [0, 'rgba(255, 220, 145, 0.42)'], [0.38, 'rgba(255, 220, 145, 0.33)'],
      [0.72, 'rgba(255, 220, 145, 0.12)'], [1, 'rgba(255, 220, 145, 0)'],
    ]),
    trayDecal(contactName, [0.43, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0.58, 0, 0, 0.018, 0, 1], 'blend', 0.36, [
      [0, 'rgba(63, 42, 23, 0.76)'], [0.48, 'rgba(63, 42, 23, 0.66)'],
      [0.75, 'rgba(63, 42, 23, 0.28)'], [1, 'rgba(63, 42, 23, 0)'],
    ]),
  ];
}

function glassBase(geometry) {
  const colors = new Float32Array(geometry.positions.length);
  for (let i = 0; i < colors.length; i += 3) {
    const base = Math.max(0, 1 - geometry.positions[i + 1] / 0.2);
    colors.set([1 - 0.50 * base, 1 - 0.40 * base, 1 - 0.30 * base], i);
  }
  return { ...geometry, colors };
}

function styleModel(model, part, node, economical) {
  const aligned = part === 'dipper' ? alignDipper(model, node) : model;
  const asset = { ...aligned, parts: aligned.parts.map(mesh => {
    const material = { ...mesh.material };
    if (part === 'jar' && !economical) {
      Object.assign(material, { color: [0.82, 0.85, 0.83], transmission: 0, alphaMode: 'blend',
        opacity: 0.21, doubleSided: false, roughness: 0.075, clearcoat: 1, clearcoatRoughness: 0.05,
        specular: 1.35, sheenColor: [0.60, 0.61, 0.58], sheenRoughness: 0.34 });
    } else if (part === 'bead') {
      Object.assign(material, { transmission: 1, thickness: 0.01, roughness: 0.05, ior: 1.5 });
    } else if (part === 'fill') {
      Object.assign(material, opaqueHoney, !economical && {
        color: [0.91, 0.46, 0.105], alphaMode: 'blend', opacity: 0.79,
        emissiveColor: [0.15, 0.028, 0.001], emission: 0.22,
      });
    }
    if (part === 'rim') Object.assign(material, { color: [0.74, 0.76, 0.73], metallic: 0.35,
      roughness: 0.21, alphaMode: 'blend', opacity: 0.48 });
    if (part === 'floor' || part === 'backdrop') Object.assign(material, {
      emissiveColor: [1, 0.77, 0.55], emission: part === 'backdrop' ? 0.14 : 0.09,
    });
    const castShadow = part === 'dipper' || (!smallParts.has(part) && !['jar', 'rim', 'fill'].includes(part) && mesh.castShadow);
    let { geometry } = mesh;
    if (part === 'jar' && !economical) geometry = glassBase(geometry);
    if (part === 'fill' && !economical) geometry = honeyGradient(geometry);
    return { ...mesh, geometry, material, castShadow };
  }) };
  if (part === 'tray' && !economical) asset.parts.push(...trayLighting());
  return economical ? economizeModel(asset, part) : asset;
}

function economizeModel(asset, part) {
  return { ...asset, parts: (part === 'tray' ? asset.parts.slice(0, 1) : asset.parts).map(mesh => {
    const material = { ...mesh.material, transmission: 0 };
    if (glassParts.has(part)) Object.assign(material, economicalGlass);
    if (part === 'jar') Object.assign(material, { clearcoat: 0, sheenColor: [0, 0, 0], specular: 1 });
    if (part === 'fill') Object.assign(material, opaqueHoney, {
      color: [0.88, 0.47, 0.065], emission: 0,
    });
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
