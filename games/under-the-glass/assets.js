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
  const assets = new Map();
  if (!placements.length) return assets;

  const response = await fetch(new URL('manifest.json', models));
  if (!response.ok) throw new Error(`Under the glass model manifest: HTTP ${response.status}`);
  const manifest = await response.json();
  const names = [...new Set(placements.map(([, model]) => model))];
  for (const name of names) {
    if (!/^[0-9a-f]{64}$/.test(manifest[name])) throw new Error(`Missing model digest for ${name}`);
  }

  const loads = await Promise.allSettled(names.map(async name => {
    const decoded = await loadGltf(new URL(`${name}.glb`, models));
    assets.set(`${manifest[name]}:0`, decoded);
  }));
  const failure = loads.find(result => result.status === 'rejected');
  if (failure) {
    for (const asset of assets.values()) asset.dispose();
    throw failure.reason;
  }
  for (const [node, model] of placements) {
    delete node.geometry;
    delete node.material;
    node.asset = { id: manifest[model] };
  }
  if (names.includes('LauncherStatic')) {
    for (const node of recipe.nodes) if (launcherParts.has(node.id)) {
      delete node.geometry;
      delete node.material;
    }
  }
  return assets;
}
