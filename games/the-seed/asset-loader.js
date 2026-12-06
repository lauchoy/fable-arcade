import { loadGltf } from '../../assets/67js/gltf.js';
import '../../assets/67js/replace-textured-parts.js';

const models = new URL('./models/', import.meta.url);
const hidden = [0.0001, 0.0001, 0.0001];
const identity = [0, 0, 0, 1];
const empty = { id: '0'.repeat(64) };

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
          assets.set(`${id}:0`, await loadGltf(new URL(`${model}.glb`, models).href));
        }
      }));
      const failure = batch.find(result => result.status === 'rejected');
      if (failure) throw failure.reason;
    }
    const placements = Object.fromEntries(Object.entries(states).map(([state, nodes]) => [
      state, Object.fromEntries(Object.entries(nodes).map(([name, { model, ...transform }]) => [
        name, { ...transform, asset: { id: files[model] } }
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

export function stageSeedAssets(e, { chapter, choice }) {
  const { names, states } = e.assets.seedPlacements;
  const placements = states[`${chapter}:${choice ?? -1}`];
  for (const name of names) {
    const placement = placements[name];
    if (placement) e.set(name, placement);
    else if (e.nodes.get(name).asset) e.set(name, { asset: empty, scale: hidden });
  }
  return placements;
}
