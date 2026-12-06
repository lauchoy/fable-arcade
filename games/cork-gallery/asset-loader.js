import { parseGltf } from '../../assets/67js/gltf.js';
import { gallery } from './gallery.js';

const here = file => new URL('./assets/' + file, import.meta.url);
const fittings = new WeakMap();
const digestPattern = /^[a-f0-9]{64}$/;

async function fetchAsset(file, digest) {
  const bytes = digest?.match(/../g)?.map(byte => parseInt(byte, 16));
  const options = bytes && { integrity: 'sha256-' + btoa(String.fromCharCode(...bytes)) };
  const response = await fetch(here(file), options);
  if (!response.ok) throw new Error('Cork Gallery asset unavailable: ' + file);
  return response;
}

export async function loadCorkGalleryAssets(recipe) {
  let results = [];
  try {
    const { assets, nodes } = await (await fetchAsset('placements.json')).json();
    const entries = Object.entries(assets);
    if (!entries.every(([name, digest]) => /^[a-z0-9_-]+$/.test(name) && digestPattern.test(digest))) {
      throw new Error('Invalid Cork Gallery asset IDs');
    }
    const dynamic = new Map(), shadows = new Map();
    const visuals = nodes.map(({ id, model, parent, translation, rotation, scale, slot, index }) => {
      if (!Object.hasOwn(assets, model) || ![...translation, ...rotation, ...scale].every(Number.isFinite)) {
        throw new Error('Invalid Cork Gallery placement: ' + id);
      }
      const visual = { id, parent, translation, rotation, scale, asset: { id: assets[model] } };
      if (slot === 'shadow') shadows.set(index, visual);
      else if (slot) dynamic.set(slot + '-' + index, { visual, index, slot });
      return visual;
    });
    results = await Promise.allSettled(entries.map(async ([file, digest]) => [
      digest + ':0', await parseGltf(await (await fetchAsset(file + '.glb', digest)).arrayBuffer()),
    ]));
    const models = new Map(results.map(result => {
      if (result.status === 'rejected') throw result.reason;
      return result.value;
    }));
    const original = recipe.nodes.map(({ geometry, material, ...node }) => node);
    recipe.nodes = [...original, ...visuals];
    fittings.set(recipe, { dynamic, shadows });
    return models;
  } catch (error) {
    for (const result of results) {
      if (result.status === 'fulfilled') result.value[1].dispose?.();
    }
    console.warn('Cork Gallery is using its procedural set:', error);
    return null;
  }
}

export function setupCorkGallery(env) {
  const fit = fittings.get(env.recipe);
  if (!fit) return gallery(env);
  const { dynamic, shadows } = fit;
  const visibility = new Set();
  const poses = new Map();
  const set = env.set;
  const sized = (scale, visible, height = 1) => scale.map((value, i) =>
    value * (visible ? (i === 1 ? height : 1) : .0001));
  const updateShadow = index => {
    const shadow = shadows.get(index);
    const { translation, rotation } = poses.get(index) || env.base.get('target-' + index);
    const upright = Math.max(.08, 1 - 2 * rotation[0] ** 2);
    set(shadow.id, {
      translation: [translation[0] + shadow.translation[0], translation[1] + shadow.translation[1] * upright,
        shadow.translation[2]],
      scale: sized(shadow.scale, visibility.has(index), upright),
    });
  };
  env.set = (id, fields) => {
    set(id, fields);
    const item = dynamic.get(id);
    if (item && fields.scale) {
      const visible = Math.max(...fields.scale) >= .01;
      set(item.visual.id, { scale: sized(item.visual.scale, visible) });
      if (item.slot === 'plate') {
        if (visible) visibility.add(item.index);
        else visibility.delete(item.index);
        updateShadow(item.index);
      }
    } else if (id.startsWith('target-') && fields.translation && fields.rotation) {
      const index = Number(id.slice(7));
      poses.set(index, fields);
      updateShadow(index);
    }
  };
  return gallery(env);
}
