import { loadGltf } from '../../assets/67js/gltf.js';
import '../../assets/67js/replace-textured-parts.js';
import { estimateFrameBytes } from '../../assets/67js/67.module.js';
import { primitive, stagePrimitives } from './primitive-stage.js';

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

function seedStart(params) {
  const playerId = params.has('t') || params.get('auto') === '1' ? null : Arcade.player().id;
  const bookmarkKey = playerId === null ? null : 'fable-arcade.the-seed.bookmark.v1.' + playerId;
  let stored = null;
  if (bookmarkKey !== null) try {
    const page = JSON.parse(localStorage.getItem(bookmarkKey));
    if (Number.isInteger(page?.chapter) && page.chapter >= 0 && page.chapter < 5
      && [null, 0, 1].includes(page.choice) && typeof page.cleared === 'boolean'
      && (!page.cleared || page.chapter === 4 && page.choice !== null)) stored = page;
  } catch {}
  const preview = Math.floor((Number(params.get('t')) || 0) / 12);
  return { playerId, bookmarkKey, stored,
    page: stored ?? { chapter: params.has('t') ? (preview % 5 + 5) % 5 : 0, choice: null, cleared: false } };
}

const stateKey = ({ chapter, choice }) => `${chapter}:${choice ?? -1}`;
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const vector = (value, length) => Array.isArray(value) && value.length === length && value.every(Number.isFinite);
const chapters = [0, 1, 2, 3, 4];
const choices = [-1, 0, 1];

function validateManifest(manifest) {
  if (!record(manifest?.files) || !record(manifest.states)) throw Error('Invalid Seed model manifest');
  const { files, states } = manifest;
  if (Object.entries(files).some(([key, hash]) => !/^[a-z0-9-]+$/.test(key)
    || typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash) || hash === empty.id)) {
    throw Error('Invalid Seed model files');
  }
  for (const chapter of chapters) for (const choice of choices) {
    const nodes = states[stateKey({ chapter, choice })];
    if (!record(nodes) || !['island', 'sea', 'grass', 'gardener'].every(id => Object.hasOwn(nodes, id))) {
      throw Error('Missing Seed model state');
    }
    for (const [id, n] of Object.entries(nodes)) {
      if (!/^[a-z][a-z0-9-]*$/.test(id) || id === 'scene-player' || id.startsWith('primitive-')
        || !record(n) || typeof n.model !== 'string' || !Object.hasOwn(files, n.model)
        || !vector(n.translation, 3) || !vector(n.rotation, 4) || Math.abs(Math.hypot(...n.rotation) - 1) > 0.001
        || !vector(n.scale, 3) || n.scale.some(axis => axis <= 0)) throw Error('Invalid Seed model placement');
    }
  }
  return { files, states };
}

async function read(url) {
  const response = await fetch(url);
  if (!response.ok) throw Error(`The Seed asset request returned ${response.status}: ${url.pathname}`);
  return response.json();
}

export async function loadSeedAssets(recipe, { params }) {
  const start = seedStart(params);
  const assets = new Map();
  const data = assets.seedPlacements = { names: [], states: {}, failed: new Set(), start, prefetch: null };
  recipe.nodes = recipe.nodes.map(node => node.id === 'scene-player' ? node : {
    ...node, id: primitive(node.id), parent: node.parent ? primitive(node.parent) : null
  });
  let manifest;
  try { manifest = validateManifest(await read(new URL('manifest.json', models))); }
  catch (error) {
    console.warn('Using The Seed’s procedural scene:', error.message);
    return assets;
  }
  const { files, states } = manifest;
  const look = await read(new URL('./look.json', import.meta.url)).catch(() => null);
  if (look && record(look.environment) && record(look.effects)) {
    Object.assign(recipe.environment, look.environment);
    Object.assign(recipe.effects, look.effects);
  }
  const controller = new AbortController();
  assets.set(`${empty.id}:0`, { parts: [], animations: [], dispose: () => controller.abort() });
  const attempted = new Set();
  async function loadChapter(chapter) {
    const entries = [...new Set(choices.flatMap(choice =>
      Object.values(states[stateKey({ chapter, choice })]).map(node => node.model)))];
    for (let i = 0; i < entries.length && !controller.signal.aborted; i += 4) {
      await Promise.all(entries.slice(i, i + 4).map(async model => {
        const key = `${files[model]}:0`;
        if (attempted.has(key)) return;
        attempted.add(key);
        try {
          const asset = await loadGltf(new URL(`${model}.glb`, models).href, { signal: controller.signal });
          if (controller.signal.aborted) { asset.dispose?.(); return; }
          if (isSnowflake(model)) for (const part of asset.parts) {
            part.material = {
              name: part.material.name, tag: 'unlit', color: [1, 1, 1],
              metallic: 0, roughness: 1, doubleSided: true
            };
            part.castShadow = false;
          }
          assets.set(key, asset);
        } catch (error) {
          if (!controller.signal.aborted) console.warn(`Using a procedural fallback for ${model}:`, error.message);
        }
      }));
    }
  }

  data.states = Object.fromEntries(chapters.flatMap(chapter => choices.map(choice => {
    const key = stateKey({ chapter, choice });
    return [key, Object.fromEntries(Object.entries(states[key]).map(([name, { model, translation, rotation, scale }]) => {
      const transform = { translation, rotation, scale };
      return [name, { ...(isSnowflake(model) ? snowflakeTransform(transform) : transform), asset: { id: files[model] } }];
    }))];
  })));
  data.names = [...new Set(Object.values(data.states).flatMap(Object.keys))];
  await loadChapter(start.page.chapter);
  recipe.nodes.push(...data.names.map(id => ({
    id, parent: null, translation: [0, 0, 0], rotation: identity, scale: hidden, asset: empty
  })));
  data.prefetch = async currentChapter => {
    const remaining = chapters.filter(chapter => chapter !== start.page.chapter);
    while (remaining.length && !controller.signal.aborted) {
      const index = remaining.indexOf(currentChapter());
      await loadChapter(remaining.splice(Math.max(index, 0), 1)[0]);
    }
  };
  return assets;
}

function reserveSwapMemory({ renderer, assets }, changes) {
  const newGeometry = new Set();
  let instances = 0;
  for (const [, { asset }] of changes) {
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
  // A model swap allocates its new buffers before releasing the old ones.
  fitSwapFrame(renderer, 2 * geometryBytes + instances * 256 + 2 ** 21);
}

function fitSwapFrame(renderer, reserve) {
  const budget = renderer.memoryBudgetMiB;
  const frame = estimateFrameBytes(renderer.canvas.width, renderer.canvas.height, renderer.samples, 2048,
    { hdr: renderer.hdr, depth: renderer.depth, bloom: !renderer.benchmark });
  if (frame + renderer.geometryBytes + renderer.textureBytes + reserve <= budget * 2 ** 20) return;
  renderer.memoryBudgetMiB = budget - reserve / 2 ** 20;
  try { renderer.resize(); }
  finally { renderer.memoryBudgetMiB = budget; }
}

const unmounted = { asset: empty, scale: hidden };

function swapModels(e, changes) {
  if (!changes.length) return;
  const { scene, renderer, nodes } = e;
  const { failed } = e.assets.seedPlacements;
  changes = changes.map(([id, next]) => [id, failed.has(next.asset.id) ? unmounted : next])
    .filter(([id, next]) => nodes.get(id).asset.id !== next.asset.id);
  if (!changes.length) return;
  const previous = changes.map(([id]) => {
    const { asset, translation, rotation, scale } = nodes.get(id);
    return [id, { asset, translation, rotation, scale }];
  });
  const apply = updates => {
    const topology = scene.topologyRevision;
    scene.apply(updates.map(([id, fields]) => ({ type: 'set-node', id, ...fields })), { expectedRevision: scene.revision });
    if (scene.topologyRevision !== topology) renderer.replaceParts(scene.parts);
  };
  const revision = scene.revision;
  try {
    reserveSwapMemory(e, changes);
    apply(changes);
  } catch (error) {
    // Restore the renderer to the rolled-back scene's part identities before continuing.
    if (scene.revision !== revision) {
      reserveSwapMemory(e, previous);
      apply(previous);
    }
    const groups = new Map();
    for (const change of changes) {
      const { id } = change[1].asset;
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(change);
    }
    if (groups.size > 1) {
      const batches = [...groups.values()];
      const middle = Math.floor(batches.length / 2);
      swapModels(e, batches.slice(0, middle).flat());
      swapModels(e, batches.slice(middle).flat());
    } else {
      const [[id, { asset }]] = changes;
      if (asset.id === empty.id) throw error;
      failed.add(asset.id);
      console.warn(`Using a procedural fallback for ${id}:`, error.message);
      swapModels(e, e.assets.seedPlacements.names.filter(name => nodes.get(name).asset.id === asset.id
        || changes.some(([changed]) => changed === name)).map(name => [name, unmounted]));
    }
    return;
  }
  for (const [id, fields] of changes) Object.assign(nodes.get(id), fields);
}

export function stageSeedAssets(e, { chapter, choice }) {
  const { names } = e.assets.seedPlacements;
  const page = { chapter, choice };
  const wanted = readyPlacements(e.assets, page);
  swapModels(e, names.map(id => [id, wanted[id] ?? unmounted]));
  // The queued primitive materials can regroup parts, using the textures just mounted above.
  fitSwapFrame(e.renderer, e.renderer.geometryBytes);
  const placements = readyPlacements(e.assets, page);
  for (const [id, placement] of Object.entries(placements)) e.set(id, placement);
  return { ...placements, ...stagePrimitives(e, { chapter, choice }, new Set(Object.keys(placements))) };
}

function readyPlacements(assets, page) {
  const placements = assets.seedPlacements.states[stateKey(page)] ?? {};
  const { failed } = assets.seedPlacements;
  return Object.fromEntries(Object.entries(placements).filter(([, { asset }]) =>
    !failed.has(asset.id) && assets.has(`${asset.id}:0`)));
}

export function seedAssetCount(assets, page) {
  return Object.keys(readyPlacements(assets, page)).length;
}
