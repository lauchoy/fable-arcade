import { loadGltf } from '../../assets/67js/gltf.js';
import '../../assets/67js/replace-textured-parts.js';
import { estimateFrameBytes } from '../../assets/67js/67.module.js';

const models = new URL('./models/', import.meta.url);
const hidden = [0.0001, 0.0001, 0.0001];
const identity = [0, 0, 0, 1];
const empty = { id: '0'.repeat(64) };
const isSnowflake = model => model.startsWith('20-snowflake-');
const snowTilt = Math.PI / 7;

function snowflakeTransform({ rotation: [x, y, z, w], scale, ...transform }) {
  const s = Math.sin(snowTilt), c = Math.cos(snowTilt);
  return {
    ...transform,
    rotation: [c * x + s * w, c * y - s * z, c * z + s * y, c * w - s * x],
    scale: scale.map(axis => axis * 1.55)
  };
}

export async function loadSeedAssets(recipe) {
  const read = async url => {
    const response = await fetch(url);
    if (!response.ok) throw Error(`The seed asset request returned ${response.status}: ${url.pathname}`);
    return response.json();
  };
  const [{ files, states }, look] = await Promise.all([
    read(new URL('manifest.json', models)), read(new URL('./look.json', import.meta.url))
  ]);
  Object.assign(recipe.environment, look.environment);
  Object.assign(recipe.effects, look.effects);
  const assets = new Map();
  try {
    const entries = Object.entries(files);
    for (let i = 0; i < entries.length; i += 4) {
      const batch = await Promise.allSettled(entries.slice(i, i + 4).map(async ([model, id]) => {
        if (!assets.has(`${id}:0`)) {
          const asset = await loadGltf(new URL(`${model}.glb`, models).href);
          assets.set(`${id}:0`, asset);
          if (isSnowflake(model)) for (const part of asset.parts) {
            part.material = {
              name: part.material.name, tag: 'unlit', color: [1, 1, 1],
              metallic: 0, roughness: 1, doubleSided: true
            };
            part.castShadow = false;
          }
        }
      }));
      const failure = batch.find(result => result.status === 'rejected');
      if (failure) throw failure.reason;
    }
    const placements = Object.fromEntries(Object.entries(states).map(([state, nodes]) => [
      state, Object.fromEntries(Object.entries(nodes).map(([name, { model, ...transform }]) => [
        name, { ...(isSnowflake(model) ? snowflakeTransform(transform) : transform), asset: { id: files[model] } }
      ]))
    ]));
    const names = [...new Set(Object.values(states).flatMap(Object.keys))];
    assets.set(`${empty.id}:0`, { parts: [], animations: [] });
    const existing = new Map(recipe.nodes.map(node => [node.id, node]));
    recipe.nodes = [existing.get('scene-player'), ...names.map(id => ({
      id, parent: null, translation: [0, 0, 0], rotation: identity, scale: hidden,
      ...placements['0:-1'][id]
    }))];
    assets.seedPlacements = { names, states: placements };
    return assets;
  } catch (error) {
    for (const asset of assets.values()) asset.dispose?.();
    throw error;
  }
}

function reserveSwapMemory({ renderer, assets, nodes }, placements) {
  const newGeometry = new Set();
  let instances = 0;
  for (const [name, { asset }] of Object.entries(placements)) {
    if (nodes.get(name).asset?.id === asset.id) continue;
    for (const { geometry } of assets.get(`${asset.id}:0`).parts) {
      newGeometry.add(geometry);
      instances++;
    }
  }
  if (!instances) return;
  const geometryBytes = [...newGeometry].reduce((bytes, geometry) => bytes +
    geometry.positions.byteLength + geometry.normals.byteLength + geometry.indices.byteLength +
    (geometry.uvs?.byteLength ?? 0) + (geometry.lightUvs?.byteLength ?? 0) * 2 +
    (geometry.colors?.byteLength ?? 0) + ((geometry.surfaceMasks ?? geometry.skyVisibility)?.length ?? 0) * 16, 0);
  const reserve = 2 * geometryBytes + instances * 256 + 2 ** 21;
  const budget = renderer.memoryBudgetMiB;
  const frame = estimateFrameBytes(renderer.canvas.width, renderer.canvas.height, renderer.samples, 2048,
    { hdr: renderer.hdr, depth: renderer.depth, bloom: !renderer.benchmark });
  if (frame + renderer.geometryBytes + renderer.textureBytes + reserve <= budget * 2 ** 20) return;
  // A model swap allocates its new buffers before releasing the old ones.
  renderer.memoryBudgetMiB = budget - reserve / 2 ** 20;
  try { renderer.resize(); }
  finally { renderer.memoryBudgetMiB = budget; }
}

export function stageSeedAssets(e, { chapter, choice }) {
  const { names, states } = e.assets.seedPlacements;
  const placements = states[`${chapter}:${choice ?? -1}`];
  reserveSwapMemory(e, placements);
  for (const name of names) {
    const placement = placements[name];
    if (placement) e.set(name, placement);
    else if (e.nodes.get(name).asset) e.set(name, { asset: empty, scale: hidden });
  }
  return placements;
}
