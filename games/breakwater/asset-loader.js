import { createSharedTextures, loadGltf } from '../../assets/67js/gltf.js';
import { quat } from '../shared/scene-runtime.js';

const identity = [0, 0, 0, 1];
const unit = [1, 1, 1];
const yaw = angle => quat([0, 1, 0], angle);
const ringLightOffsets = [[1.15, 0], [-1.15, 0], [0, 1.15], [0, -1.15]];
const mountedKit = [
  'armored-vehicle', 'breakaway-panel', 'capture-ring', 'first-person-hands',
  'flyover-aircraft', 'squad-trooper', 'timber-adversary', 'tower-shell',
];
function localAssetId(name) {
  const bytes = new TextEncoder().encode(name);
  if (bytes.length > 31) throw Error('Breakwater local asset name is too long: ' + name);
  return [bytes.length, ...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('').padEnd(64, '0');
}

export async function loadBreakwaterAssets(recipe) {
  Object.assign(recipe.environment, { keyIntensity: 1.25, fillIntensity: .48, ambientIntensity: .6, fogDensity: .0045 });
  recipe.effects.exposure = 1.05;
  recipe.environment.pointLights.push(...recipe.nodes.filter(({ id }) => /^zone-\d$/.test(id))
    .flatMap(({ translation: [x, , z] }) => ringLightOffsets.map(([dx, dz]) => ({
      position: [x + dx, .18, z + dz], color: [1, .37, .10], intensity: 2.4, radius: .22, range: 2.4,
    }))));
  const url = path => new URL('./assets/' + path, import.meta.url).href;
  const manifest = await (await fetch(url('kit/manifest.json'))).json();
  const sharedTextures = createSharedTextures();
  const paths = [...mountedKit.map(id => 'kit/' + id),
    'scenes/route', 'scenes/market-square', 'scenes/tram-bridge', 'scenes/tower-yard'];
  const assets = new Map();
  const models = new Map();
  // Decode in batches to bound the peak memory of simultaneously decoded meshes.
  for (let i = 0; i < paths.length; i += 4) {
    const batch = paths.slice(i, i + 4);
    await Promise.all(batch.map(async path => {
      const maxTexturePixels = path.startsWith('scenes/') ? 750_000 : 350_000;
      const model = await loadGltf(url(path + '.glb'), { sharedTextures, maxTexturePixels });
      const part = path.split('/')[1];
      const id = manifest[part] || localAssetId(path);
      if (!model.parts.length) throw Error('Empty Breakwater model: ' + path);
      assets.set(id + ':0', model);
      models.set(part, { id, model });
    }));
  }

  function combine(part, parts) {
    const id = localAssetId(part);
    models.set(part, { id });
    assets.set(id + ':0', { parts, animations: [] });
  }
  const parts = name => models.get(name).model.parts;
  combine('court-dressing', [...parts('market-square'), ...parts('tram-bridge')]);
  const squadModel = models.get('squad-trooper').model;
  const hips = ['L', 'R'].map(side => squadModel.nodes.find(node => node.label.endsWith('Leg.' + side)).translation);
  const matchesHip = (part, hip) => hip.every((v, i) => Math.abs(v - part.matrix[12 + i]) < 1e-5);
  if (!hips.every(hip => squadModel.parts.some(part => matchesHip(part, hip)))) {
    throw Error('Breakwater trooper is missing its leg meshes.');
  }
  combine('trooper-body', squadModel.parts.filter(part => !hips.some(hip => matchesHip(part, hip))));
  hips.forEach((hip, i) => {
    combine('trooper-leg-' + i, squadModel.parts.filter(part => matchesHip(part, hip)).map(part => {
      const matrix = new Float32Array(part.matrix);
      hip.forEach((v, axis) => { matrix[12 + axis] -= v; });
      return { ...part, matrix };
    }));
  });

  const original = [...recipe.nodes];
  const strip = node => { delete node.geometry; delete node.material; };
  function mount(id, part, { parent = null, translation = [0, 0, 0], rotation = identity, scale = unit } = {}) {
    recipe.nodes.push({ id, parent, translation, rotation, scale, asset: { id: models.get(part).id } });
  }
  function replace(node, part, options) {
    strip(node);
    mount(node.id + '-kit', part, { parent: node.id, ...options });
  }
  for (const node of original) {
    const { id, parent } = node;
    if (/^(floor|(?:left|right|back|end)-wall|divider-|cover-|lamp-|house-|window-)/.test(id) ||
        id === 'left-glove' || id === 'right-glove' || parent === 'vehicle' || parent === 'aircraft' ||
        /^(squad|enemy)-\d+$/.test(parent || '')) strip(node);
    if (/^zone-\d$/.test(id)) {
      node.rotation = identity;
      node.scale = unit;
      replace(node, 'capture-ring');
    } else if (/^enemy-\d$/.test(id)) {
      replace(node, 'timber-adversary', { rotation: yaw(Math.PI) });
    } else if (/^squad-\d$/.test(id)) {
      replace(node, 'trooper-body');
    } else if (/^squad-\d-leg-[01]$/.test(id)) {
      const i = Number(id.at(-1));
      node.translation = hips[i];
      node.scale = unit;
      replace(node, 'trooper-leg-' + i);
    } else if (id === 'vehicle') {
      replace(node, 'armored-vehicle', { rotation: yaw(Math.PI), scale: [2.5 / 2.9, 1, 1] });
    } else if (id === 'aircraft') {
      replace(node, 'flyover-aircraft', { translation: [0, -.34, 0], rotation: yaw(-Math.PI / 2) });
    } else if (id === 'tower') {
      replace(node, 'tower-shell', { translation: [0, -.5, 0], rotation: yaw(Math.PI), scale: [1/4, 1/12, 1/3] });
    } else if (/^tower-face-/.test(id)) {
      // The original panel is a separately placed box; its animated center remains the parent anchor.
      replace(node, 'breakaway-panel', { translation: [0, -.5, 0], rotation: yaw(Math.PI), scale: [1/.9, 1/.9, 1/.4] });
    }
  }
  mount('route-model', 'route');
  mount('court-model', 'court-dressing');
  mount('tower-yard-model', 'tower-yard');
  mount('weapon-hands', 'first-person-hands', { parent: 'weapon', translation: [0, -.52, 0] });
  return assets;
}
