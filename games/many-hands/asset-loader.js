import { createSharedTextures, loadGltf } from '../../assets/67js/gltf.js';

const props = {
  floor: ['workshop-floor', [18, .25, 18]],
  board: ['job-board', [7, 3.8, .2]],
  'music-box': ['music-box', [2.4, .8, 1.6]],
  spindle: ['winding-spindle', [.05, 1.2, .05]],
  'music-ring': ['winding-ring', [.7, .7, .7]],
  'lamp-post': ['lamp-post', [.06, 5, .06]],
  shade: ['lamp-shade', [.75, .5, .75]],
};

function placement(node) {
  if (Object.hasOwn(props, node.id)) return props[node.id];
  if (/^helper-[0-7]$/.test(node.id)) return ['helper', [1, 1, 1]];
  const arm = /^helper-[0-7]-arm-([01])$/.exec(node.id);
  if (arm) return [`helper-arm-${arm[1]}`, [.19, .37, .22]];
  if (/^note-[0-7]$/.test(node.id)) return ['job-note', [.95, .8, .025]];
  if (/^workbench-[0-7]$/.test(node.id)) return ['workbench', [1.1, .8, .8]];
  if (/^part-[0-7]$/.test(node.id)) {
    return [node.material === 'gold' ? 'brass-ball' : 'blue-ball', [.175, .175, .175]];
  }
  return null;
}

async function assetId(slug) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`many-hands/${slug}`));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function loadManyHandsAssets(recipe) {
  const placements = recipe.nodes.map(node => [node, placement(node)]);
  const slugs = new Set(placements.flatMap(([, part]) => part ? [part[0]] : []));
  const sharedTextures = createSharedTextures();
  const ids = new Map(await Promise.all([...slugs].map(async slug => [slug, await assetId(slug)])));
  const assets = new Map();
  // Decode one file at a time to keep the embedded texture decode memory bounded on mobile.
  for (const slug of slugs) {
    const url = new URL(`./assets/${slug}.glb`, import.meta.url);
    assets.set(`${ids.get(slug)}:0`, await loadGltf(url, { sharedTextures }));
  }

  for (const [node, part] of placements) {
    if (!part && !/^helper-[0-7]-(?:body|(?:eye|leg)-[01])$/.test(node.id)) continue;
    delete node.geometry;
    delete node.material;
    if (!part) continue;
    const [slug, nominal] = part;
    node.asset = { id: ids.get(slug) };
    node.scale = node.scale.map((v, i) => v / nominal[i]);
  }
  return assets;
}
