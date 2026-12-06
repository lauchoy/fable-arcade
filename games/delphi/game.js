import { boot } from '../shared/scene-runtime.js';
import { loadGltf } from '../../assets/67js/gltf.js';
import { createEnvironmentMap, parseRadianceHdr } from '../../assets/67js/hdri.js';
import { delphi } from './delphi.js';

const ASSETS = {
  studio: '07db0bbf1426ff294dfe36aacd95fa42cb483fc73b24f97e6d1ba9266b75d704',
  marker: 'a879b7a5acd109a040829f8fde7365f9b7d2528dca622a0ac100d52facca8c75',
  scan: '1440419c0ba17bb6fc98ba24f206d8ca9f6bc115593d010cde524b805c755d02',
};
const studioMaps = new WeakMap();

async function loadStudioMap() {
  const response = await fetch(new URL('./assets/studio-small-09.json', import.meta.url));
  if (!response.ok) throw new Error(`Delphi studio map download failed: HTTP ${response.status}.`);
  const { rgbe } = await response.json();
  return createEnvironmentMap({
    ...parseRadianceHdr(Uint8Array.from(atob(rgbe), char => char.charCodeAt(0))),
    intensity: 0.95,
    rotation: -0.5,
  });
}

async function loadDelphiAssets(recipe) {
  const open = name => loadGltf(new URL(`./assets/${name}.glb`, import.meta.url));
  const assets = new Map();
  try {
    for (const [name, id] of Object.entries(ASSETS)) assets.set(`${id}:0`, await open(name));
    const map = await loadStudioMap();
    const dynamic = new Map([['scan', 'scan'], ...[0, 1, 2].map(i => [`mark-${i}`, 'marker'])]);
    const nodes = [];
    for (const { geometry, material, ...node } of recipe.nodes) {
      const name = dynamic.get(node.id);
      if (name && geometry) {
        nodes.push({ ...node, asset: { id: ASSETS[name] }, scale: [1, 1, 1] });
        dynamic.delete(node.id);
      } else if (!geometry) {
        nodes.push(material === undefined ? node : { ...node, material });
      }
    }
    if (dynamic.size) throw new Error(`Missing Delphi scene nodes: ${[...dynamic.keys()].join(', ')}`);
    nodes.push({
      id: 'studio-art', parent: null, translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
      asset: { id: ASSETS.studio },
    });
    recipe.nodes = nodes;
    recipe.environment = {
      ...recipe.environment,
      viewTransform: 'agx',
      lightDirection: [-3, 5, 5],
      keyColor: [1, 0.97, 0.92],
      keyIntensity: 0.6,
      fillIntensity: 0.38,
      ambientIntensity: 0.35,
      specularAntiAliasing: 0.65,
      pointLights: [
        { position: [-3, 4.6, 3.8], color: [1, 0.96, 0.9], intensity: 10, radius: 1.6 },
        { position: [3.4, 3.1, 2.8], color: [0.93, 0.96, 1], intensity: 6, radius: 1.8 },
      ],
    };
    recipe.effects = { ...recipe.effects, ambientOcclusion: 0.06, exposure: 1.0 };
    studioMaps.set(recipe, map);
    return assets;
  } catch (error) {
    for (const asset of assets.values()) asset.dispose();
    console.warn('Delphi models could not load; using the original scene.', error);
    return null;
  }
}

function setupDelphi(env) {
  const map = studioMaps.get(env.recipe);
  if (map) env.light = { ...env.scene.environment, map };
  return delphi(env);
}

boot('delphi', setupDelphi, loadDelphiAssets).then(() => {
  document.querySelector('#loading').hidden = true;
}).catch(error => {
  console.error(error);
  document.querySelector('#loading').textContent = 'The 3D scene could not start. This game needs WebGL2. Press Restart to try again.';
});
