import { loadGltf } from '../../assets/67js/gltf.js';

const models = new URL('./models/', import.meta.url);
const namedModels = new Map([
  ['floor', 'Playfield'],
  ['left-wall', 'CabinetWallLong'],
  ['right-wall', 'CabinetWallLong'],
  ['back-wall', 'CabinetWallEnd'],
  ['end-wall', 'CabinetWallEnd'],
  ['weapon', 'LauncherStatic'],
  ['hazard', 'HazardBall'],
  ['backglass', 'Backglass']
]);
const families = [
  ['divider-', 'LaneDivider'],
  ['zone-', 'CaptureRing'],
  ['target-body-', 'Plate'],
  ['target-mark-', 'Bullseye'],
  ['bumper-', 'BumperHousing'],
  ['rubber-', 'BumperRubber'],
  ['lamp-', 'LaneBulb'],
  ['spring-', 'LauncherSpringTurn'],
  ['rail-', 'RailLoop'],
  ['shot-', 'Pinball']
];
const launcherParts = new Set(['weapon-body', 'weapon-barrel']);

export async function loadAssets(recipe) {
  const placements = recipe.nodes.flatMap(node => {
    const model = namedModels.get(node.id) ?? families.find(([prefix]) => node.id.startsWith(prefix))?.[1];
    return model ? [[node, model]] : [];
  });
  if (!placements.length) return null;

  let manifest;
  try {
    const response = await fetch(new URL('manifest.json', models));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    manifest = await response.json();
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('Invalid model manifest');
  } catch (error) {
    console.warn('Under the glass: using primitives because the model manifest failed to load.', error);
    return null;
  }
  const names = [...new Set(placements.map(([, model]) => model))];
  const loads = await Promise.allSettled(names.map(async name => {
    const id = manifest[name];
    if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id)) throw new Error(`Missing model digest for ${name}`);
    const decoded = await loadGltf(new URL(`${name}.glb`, models));
    return { id, decoded };
  }));
  const assets = new Map();
  const loaded = new Map();
  for (const [index, result] of loads.entries()) {
    const name = names[index];
    if (result.status === 'fulfilled') {
      const { id, decoded } = result.value;
      assets.set(`${id}:0`, decoded);
      loaded.set(name, id);
    } else {
      console.warn(`Under the glass: using primitives for ${name}.`, result.reason);
    }
  }
  if (!assets.size) return null;

  for (const [node, model] of placements) {
    if (!loaded.has(model)) continue;
    delete node.geometry;
    delete node.material;
    node.asset = { id: loaded.get(model) };
  }
  if (loaded.has('LauncherStatic')) {
    for (const node of recipe.nodes) if (launcherParts.has(node.id)) {
      delete node.geometry;
      delete node.material;
    }
  }
  return assets;
}
