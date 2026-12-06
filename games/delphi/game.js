import { boot } from '../shared/scene-runtime.js';
import { loadGltf } from '../../assets/67js/gltf.js';
import { delphi } from './delphi.js';

const ASSETS = {
  studio: '07db0bbf1426ff294dfe36aacd95fa42cb483fc73b24f97e6d1ba9266b75d704',
  marker: 'a879b7a5acd109a040829f8fde7365f9b7d2528dca622a0ac100d52facca8c75',
  scan: '1440419c0ba17bb6fc98ba24f206d8ca9f6bc115593d010cde524b805c755d02',
};

async function loadDelphiAssets(recipe) {
  const open = name => loadGltf(new URL(`./assets/${name}.glb`, import.meta.url));
  const assets = new Map();
  try {
    for (const [name, id] of Object.entries(ASSETS)) assets.set(`${id}:0`, await open(name));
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
    return assets;
  } catch (error) {
    for (const asset of assets.values()) asset.dispose();
    console.warn('Delphi models could not load; using the original scene.', error);
    return null;
  }
}

boot('delphi', delphi, loadDelphiAssets).then(() => {
  document.querySelector('#loading').hidden = true;
}).catch(error => {
  console.error(error);
  document.querySelector('#loading').textContent = 'The 3D scene could not start. This game needs WebGL2. Press Restart to try again.';
});
