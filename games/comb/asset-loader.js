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
const causticNode = 'caustic-pool';
const causticKey = assetId(causticNode) + ':0';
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

const threadAssetKey = assetId('thread') + ':0';

export function hasCombThread(env) {
  return env.assets.has(threadAssetKey);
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
  recipe.nodes.push({ id: causticNode, translation: [0, 0.0325, 0], scale: [0.15, 1, 0.15] });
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
    const height = positions[i + 1];
    const radius = Math.hypot(positions[i], positions[i + 2]);
    const light = Math.min(1, Math.max(0, (height - 0.38) / 0.12)) * (0.45 + 0.55 * Math.min(1, radius ** 6));
    colors.set([0.84 + 0.16 * light, 0.71 + 0.29 * light, 0.62 + 0.38 * light], i);
  }
  return { ...geometry, colors };
}

function honeyOpacityMap() {
  const image = document.createElement('canvas');
  image.width = 4;
  image.height = 128;
  const ctx = image.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, 0, image.height);
  // The Blender fill unwrap runs from the center of the meniscus to the base.
  for (const [v, opacity] of [[0, 0.80], [0.23, 0.76], [0.31, 0.48], [0.39, 0.94], [0.70, 0.97], [0.78, 0.88], [1, 0.74]]) {
    gradient.addColorStop(v, `rgba(255, 255, 255, ${opacity})`);
  }
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, image.width, image.height);
  return { image, colorSpace: 'linear', wrapS: 33071, wrapT: 33071, minFilter: 9987, magFilter: 9729 };
}

export function updateCombCaustic(env, fill) {
  if (!env.assets.has(causticKey)) return;
  const radius = 0.16 + 0.78 * Math.sqrt(fill);
  env.set(causticNode, { scale: [radius, 1, radius * 0.9] });
}

export function styleCombDraws(renderer) {
  const applyAlphaState = renderer.applyAlphaState;
  renderer.applyAlphaState = function (batch, colorPass) {
    applyAlphaState.call(this, batch, colorPass);
    if (colorPass && batch.parts[0].name === 'label/0') this.applyDepthRank(16);
  };
  const drawAlphaBatch = renderer.drawAlphaBatch;
  renderer.drawAlphaBatch = function (batch, colorPass, ...args) {
    const intensity = this.uniforms.environmentIntensity;
    const map = this.activeMap;
    if (!colorPass || !map || !intensity || batch.parts[0].name !== 'lip/0') {
      return drawAlphaBatch.call(this, batch, colorPass, ...args);
    }
    this.context.uniform1f(intensity, 1.5);
    try {
      return drawAlphaBatch.call(this, batch, colorPass, ...args);
    } finally {
      this.context.uniform1f(intensity, map.intensity);
    }
  };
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

function trayContact() {
  return trayDecal(contactName, [0.43, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0.58, 0, 0, 0.018, 0, 1], 'blend', 0.36, [
    [0, 'rgba(63, 42, 23, 0.76)'], [0.48, 'rgba(63, 42, 23, 0.66)'],
    [0.75, 'rgba(63, 42, 23, 0.28)'], [1, 'rgba(63, 42, 23, 0)'],
  ]);
}

function mountJarCaustic(env) {
  const pool = trayDecal(causticName, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], 'add', 0.75, [
    [0, 'rgba(255, 150, 35, 0.80)'], [0.34, 'rgba(255, 158, 42, 0.63)'],
    [0.72, 'rgba(255, 180, 67, 0.20)'], [1, 'rgba(255, 180, 67, 0)'],
  ]);
  try {
    mountModel(env, assetId(causticNode), { parts: [pool] }, [causticNode], causticNode);
  } catch (error) {
    console.warn('Comb: could not mount the jar caustic.', error);
  }
}

function styleModel(model, part, node, economical) {
  const aligned = part === 'dipper' ? alignDipper(model, node) : model;
  const asset = { ...aligned, parts: aligned.parts.map(mesh => {
    const material = { ...mesh.material };
    if (part === 'jar' && !economical) {
      Object.assign(material, { color: [0.13, 0.13, 0.13], transmission: 0, alphaMode: 'blend',
        opacity: 0.085, doubleSided: false, roughness: 0.045, clearcoat: 1, clearcoatRoughness: 0.035,
        specular: 1.6, specularColor: [1, 0.99, 0.97], sheenColor: [0.30, 0.30, 0.30], sheenRoughness: 0.24 });
    } else if (part === 'bead') {
      Object.assign(material, { transmission: 1, thickness: 0.01, roughness: 0.05, ior: 1.5 });
    } else if (part === 'fill') {
      Object.assign(material, opaqueHoney, !economical && {
        color: [0.48, 0.145, 0.009], alphaMode: 'blend', opacity: 0.92, map: honeyOpacityMap(),
        emissiveColor: [0.16, 0.053, 0.006], emission: 0.12,
      });
    } else if (part === 'thread' && !economical) {
      Object.assign(material, { color: [0.56, 0.21, 0.018], transmission: 0, alphaMode: 'blend',
        opacity: 0.84, roughness: 0.05, clearcoat: 0.55, clearcoatRoughness: 0.05 });
    }
    if (part === 'rim') Object.assign(material, { color: [0.73, 0.73, 0.73], metallic: 1,
      roughness: 0.2, alphaMode: 'blend', opacity: 0.92 });
    if (part === 'floor' || part === 'backdrop') Object.assign(material, {
      emissiveColor: [1, 0.77, 0.55], emission: part === 'backdrop' ? 0.14 : 0.09,
    });
    const castShadow = part === 'dipper' || (!smallParts.has(part) && !['jar', 'rim', 'fill', 'label'].includes(part) && mesh.castShadow);
    let { geometry } = mesh;
    if (part === 'fill' && !economical) geometry = honeyGradient(geometry);
    return { ...mesh, geometry, material, castShadow };
  }) };
  if (part === 'tray' && !economical) asset.parts.push(trayContact());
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
    if (part === 'fill') delete material.map;
    if (part === 'thread') Object.assign(material, { alphaMode: 'opaque', opacity: 1, clearcoat: 0 });
    delete material.normalMap;
    return { ...mesh, material, castShadow: false };
  }) };
}

function rebindRegisteredParts(renderer, parts) {
  const registered = new Map([...renderer.partLocations].map(([part, location]) => [part.name, [part, location]]));
  // A failed replacement leaves the old GPU buffers intact. Reuse them for the equivalent restored parts.
  for (const part of parts) {
    if (renderer.partLocations.has(part)) continue;
    const [previous, location] = registered.get(part.name);
    location.batch.parts[location.index] = part;
    location.geometry = part.geometry;
    renderer.partLocations.delete(previous);
    renderer.partLocations.set(part, location);
  }
  renderer.fitParts = parts;
}

function recoverCombModels(env, recipe, checkpoint) {
  const { assets, scene, renderer } = env;
  const groups = new Map();
  for (const node of recipe.nodes) {
    if (!node.asset) continue;
    const { id } = node.asset;
    if (!groups.has(id)) groups.set(id, { asset: assets.get(id + ':0'), nodes: [] });
    groups.get(id).nodes.push(node.id);
  }
  try {
    replaceNodes(env, [...groups.values()].flatMap(({ nodes }) => nodes.map(id => env.nodes.get(id))));
    renderer.replaceParts(scene.parts);
  } catch (error) {
    scene.restore(checkpoint, { expectedRevision: scene.revision });
    rebindRegisteredParts(renderer, scene.parts);
    console.warn('Comb: kept the last registered models after allocation failed.', error);
    return;
  }
  for (const [id, { asset, nodes }] of groups) {
    const key = id + ':0';
    assets.delete(key);
    try {
      mountModel(env, id, asset, nodes, partFor(env.nodes.get(nodes[0])));
    } catch (error) {
      asset.dispose?.();
      console.warn(`Comb: using procedural ${nodes[0]} after downgrade rollback.`, error);
    }
  }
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
  if (env.assets.has(causticKey)) {
    ops.push({ type: 'remove-node', id: causticNode },
      { type: 'add-node', node: env.nodes.get(causticNode) });
  }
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
      try {
        renderer.replaceParts(scene.parts);
      } catch {
        recoverCombModels(env, recipe, checkpoint);
      }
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
  env.assets.delete(causticKey);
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
      rebindRegisteredParts(env.renderer, env.scene.parts);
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
        if (part === 'tray' && !isEconomical()) mountJarCaustic(env);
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
