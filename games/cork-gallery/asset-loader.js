import { loadAgentSceneModules } from '../../assets/67js/agent-scene.js';
import { parseGltf } from '../../assets/67js/gltf.js';
import '../../assets/67js/replace-textured-parts.js';
import { gallery } from './gallery.js';

const here = file => new URL('./assets/' + file, import.meta.url);
const digestPattern = /^[a-f0-9]{64}$/;
const staticFallbacks = ['floor', 'backboard', 'counter', 'shelf-0', 'shelf-1', 'shelf-2',
  'stall', 'studio-backdrop', ...Array.from({ length: 28 }, (_, i) => 'bulb-' + i)];
const models = {
  'gallery-set': [null, staticFallbacks],
  'launcher_barrel': [null, ['gun-barrel']],
  'launcher_stock': [null, ['gun-stock']],
  'plate_brass': ['plate', []],
  'bullseye': ['bull', []],
  'hinge': ['hinge', []],
  'target-shadow': ['shadow', []],
};
const sized = (scale, visible, height = 1) => scale.map((value, i) =>
  value * (visible ? (i === 1 ? height : 1) : .0001));
const visible = node => Math.max(...node.scale) >= .01;
const vector = (v, length) => Array.isArray(v) && v.length === length &&
  v.every(value => Number.isFinite(Math.fround(value)));

async function fetchAsset(file, signal, digest) {
  const options = { signal };
  if (digest) {
    const bytes = digest.match(/../g).map(byte => parseInt(byte, 16));
    options.integrity = 'sha256-' + btoa(String.fromCharCode(...bytes));
  }
  const response = await fetch(here(file), options);
  if (!response.ok) throw new Error('Cork Gallery asset unavailable: ' + file);
  return response;
}

function placementsFor(env, nodes, file, digest) {
  const [kind, staticIds] = models[file];
  const selected = nodes.filter(node => node?.model === file);
  const ids = new Set(), indices = new Set();
  if (selected.length !== (kind ? 15 : 1)) throw new Error('Incorrect placement count');
  return selected.map(({ id, parent, translation, rotation, scale, slot, index }) => {
    const target = 'target-' + index;
    const expectedParent = kind && kind !== 'shadow' ? target : file.startsWith('launcher_') ? 'gun' : null;
    if (typeof id !== 'string' || !/^(?:kit-\d+|gallery-set)$/.test(id) ||
        ids.has(id) || env.nodes.has(id) || parent !== expectedParent ||
        !vector(translation, 3) || !vector(rotation, 4) || !Math.hypot(...rotation) ||
        !vector(scale, 3) || !scale.every(value => Math.fround(value) > 0) ||
        (kind ? slot !== kind || !Number.isInteger(index) || index < 0 || index >= 15 || indices.has(index) : slot != null)) {
      throw new Error('Invalid placement: ' + id);
    }
    ids.add(id);
    indices.add(index);
    const fallback = kind && kind !== 'shadow' ? [kind + '-' + index] : staticIds;
    return { slot, index, fallback, node: { id, parent, translation, rotation, scale, asset: { id: digest } } };
  });
}

function shadowFields(env, shadow, index) {
  const target = env.nodes.get('target-' + index);
  const upright = Math.max(.08, 1 - 2 * target.rotation[0] ** 2);
  return {
    translation: [target.translation[0] + shadow.translation[0],
      target.translation[1] + shadow.translation[1] * upright, shadow.translation[2]],
    scale: sized(shadow.scale, visible(env.nodes.get('plate-' + index)), upright),
  };
}

function install(env, fits, decoded, placements, digest) {
  const key = digest + ':0';
  if (env.assets.has(key)) throw new Error('Duplicate asset digest');
  if (placements.some(({ node }) => env.nodes.has(node.id))) throw new Error('Duplicate placement ID');
  const fallbacks = new Set();
  const ops = placements.map(({ node, fallback, slot, index }) => {
    for (const id of fallback) if (env.nodes.has(id)) fallbacks.add(id);
    let fields;
    if (slot === 'shadow') fields = shadowFields(env, node, index);
    else if (slot) {
      const fallbackNode = env.nodes.get(fallback[0]);
      fields = { scale: sized(node.scale, visible(fallbackNode)) };
      if (slot === 'bull' && !fits.actors.has('plate-' + index)) {
        fields.translation = fallbackNode.translation;
      }
    }
    return { type: 'add-node', node: { ...node, ...fields } };
  });
  const restoredMarks = [];
  for (const { slot, index } of placements) {
    if (slot !== 'plate') continue;
    const bull = fits.actors.get('bull-' + index);
    if (bull) restoredMarks.push({ type: 'set-node', id: bull.id, translation: bull.translation });
  }
  ops.push(...restoredMarks);
  for (const id of fallbacks) ops.push({ type: 'set-node', id, visible: false });
  const revision = env.scene.revision;
  env.assets.set(key, decoded);
  try {
    env.scene.apply(ops, { expectedRevision: revision });
    env.renderer.replaceParts(env.scene.parts);
    env.renderer.resize();
  } catch (error) {
    if (env.scene.revision !== revision) {
      env.scene.restoreRevision(revision, { expectedRevision: env.scene.revision });
      env.renderer.replaceParts(env.scene.parts);
      env.renderer.resize();
    }
    env.assets.delete(key);
    throw error;
  }
  for (const [i, { node, slot, index, fallback }] of placements.entries()) {
    env.nodes.set(node.id, ops[i].node);
    if (slot === 'shadow') fits.shadows.set(index, node);
    else if (slot) fits.actors.set(fallback[0], node);
  }
  for (const { id, translation } of restoredMarks) env.nodes.get(id).translation = translation;
  env.renderer.shadowsDirty = true;
}

async function streamAssets(env, fits, signal) {
  const { assets, nodes } = await (await fetchAsset('placements.json', signal)).json();
  if (!assets || typeof assets !== 'object' || !Array.isArray(nodes)) throw new Error('Invalid Cork Gallery manifest');
  await loadAgentSceneModules({ nodes: [{ asset: {} }] });
  await Promise.all(Object.keys(models).map(async file => {
    let decoded;
    try {
      const digest = assets[file];
      if (typeof digest !== 'string' || !digestPattern.test(digest)) throw new Error('Invalid asset ID');
      const placements = placementsFor(env, nodes, file, digest);
      const bytes = await (await fetchAsset(file + '.glb', signal, digest)).arrayBuffer();
      decoded = await parseGltf(bytes);
      if (signal.aborted) {
        decoded.dispose();
        return;
      }
      if (file === 'gallery-set') {
        for (const part of decoded.parts) {
          if (!part.material.name?.includes('lettering')) continue;
          part.castShadow = false;
        }
      }
      install(env, fits, decoded, placements, digest);
    } catch (error) {
      decoded?.dispose();
      if (!signal.aborted) console.warn('Cork Gallery kept its procedural ' + file + ':', error);
    }
  }));
}

export function loadCorkGalleryAssets(recipe) {
  recipe.effects.exposure = 1.12;
  return new Map();
}

export function setupCorkGallery(env) {
  const fits = { actors: new Map(), shadows: new Map() };
  const set = env.set;
  const updateShadow = index => {
    const shadow = fits.shadows.get(index);
    if (shadow) set(shadow.id, shadowFields(env, shadow, index));
  };
  env.set = (id, fields) => {
    set(id, fields);
    if (fields.scale) {
      const actor = fits.actors.get(id);
      if (actor) set(actor.id, { scale: sized(actor.scale, visible(env.nodes.get(id))) });
      if (id.startsWith('plate-')) updateShadow(Number(id.slice(6)));
    }
    if (id.startsWith('target-') && (fields.translation || fields.rotation)) updateShadow(Number(id.slice(7)));
  };
  gallery(env);
  const abort = new AbortController();
  window.addEventListener('pagehide', () => abort.abort(), { once: true });
  streamAssets(env, fits, abort.signal).catch(error => {
    if (!abort.signal.aborted) console.warn('Cork Gallery is using its procedural set:', error);
  });
}
