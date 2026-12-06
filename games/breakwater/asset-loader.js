import { createSharedTextures, loadGltf } from '../../assets/67js/gltf.js';
import { quat } from '../shared/scene-runtime.js';

const identity = [0, 0, 0, 1];
const unit = [1, 1, 1];
const yaw = angle => quat([0, 1, 0], angle);
const ringLightOffsets = [[1.15, 0], [-1.15, 0], [0, 1.15], [0, -1.15]];
const staticScenes = ['route', 'market-square', 'tram-bridge', 'tower-yard'];
const kit = {
  'capture-ring': { anchor: /^zone-\d$/, fields: { rotation: identity, scale: unit } },
  'first-person-hands': { mesh: /^(left|right)-glove$/, parent: 'weapon', translation: [0, -.52, 0] },
  'timber-adversary': { anchor: /^enemy-\d$/, children: true, rotation: yaw(Math.PI) },
  'armored-vehicle': { anchor: /^vehicle$/, children: true, rotation: yaw(Math.PI), scale: [2.5 / 2.9, 1, 1] },
  'flyover-aircraft': { anchor: /^aircraft$/, children: true, translation: [0, -.34, 0], rotation: yaw(-Math.PI / 2) },
  'tower-shell': { anchor: /^tower$/, translation: [0, -.5, 0], rotation: yaw(Math.PI), scale: [1/4, 1/12, 1/3] },
  'breakaway-panel': { anchor: /^tower-face-/, translation: [0, -.5, 0], rotation: yaw(Math.PI), scale: [1/.9, 1/.9, 1/.4] },
  'squad-trooper': {},
};
const entries = [...Object.keys(kit).map(name => ['kit', name]), ...staticScenes.map(name => ['scenes', name])];

function localAssetId(name) {
  const bytes = new TextEncoder().encode(name);
  let hash = 2166136261;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619);
  return ((hash >>> 0).toString(16).padStart(8, '0') +
    [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')).padEnd(64, '0').slice(0, 64);
}

function addLighting(recipe) {
  Object.assign(recipe.environment, { keyIntensity: 1.25, fillIntensity: .48, ambientIntensity: .6, fogDensity: .0045 });
  recipe.effects.exposure = 1.05;
  recipe.environment.pointLights.push(...recipe.nodes.filter(({ id }) => /^zone-\d$/.test(id))
    .flatMap(({ translation: [x, , z] }) => ringLightOffsets.map(([dx, dz]) => ({
      position: [x + dx, .18, z + dz], color: [1, .37, .10], intensity: 2.4, radius: .22, range: 2.4,
    }))));
}

function planModel(folder, name, model, nodes) {
  const assets = new Map([[localAssetId(folder + '/' + name) + ':0', model]]);
  const additions = [];
  const replacements = new Map();
  function mount(id, part, { parent = null, translation = [0, 0, 0], rotation = identity, scale = unit } = {}) {
    additions.push({ id, parent, translation, rotation, scale, asset: { id: localAssetId(part) } });
  }
  function strip(node, fields) {
    const { geometry, material, ...anchor } = node;
    if (geometry) replacements.set(node.id, { ...anchor, ...fields });
  }
  const part = folder + '/' + name;
  if (folder === 'scenes') {
    mount(name + '-model', part);
    if (name === 'route') for (const node of nodes) {
      if (/^(floor|(?:left|right|back|end)-wall|divider-|cover-|lamp-|house-|window-)/.test(node.id)) strip(node);
    }
  } else if (name === 'squad-trooper') {
    const hips = ['L', 'R'].map(side => model.nodes.find(node => node.label.endsWith('Leg.' + side))?.translation);
    const matchesHip = (item, hip) => hip.every((v, i) => Math.abs(v - item.matrix[12 + i]) < 1e-5);
    if (!hips.every(hip => hip && model.parts.some(item => matchesHip(item, hip)))) {
      throw Error('Breakwater trooper is missing its leg meshes.');
    }
    const body = 'trooper-body';
    assets.set(localAssetId(body) + ':0', { animations: [],
      parts: model.parts.filter(item => !hips.some(hip => matchesHip(item, hip))) });
    hips.forEach((hip, i) => {
      const parts = model.parts.filter(item => matchesHip(item, hip)).map(item => {
        const matrix = new Float32Array(item.matrix);
        hip.forEach((v, axis) => { matrix[12 + axis] -= v; });
        return { ...item, matrix };
      });
      assets.set(localAssetId('trooper-leg-' + i) + ':0', { parts, animations: [] });
    });
    for (const node of nodes) {
      if (/^squad-\d$/.test(node.id)) mount(node.id + '-kit', body, { parent: node.id });
      if (!/^squad-\d$/.test(node.parent || '')) continue;
      if (/^squad-\d-leg-[01]$/.test(node.id)) {
        const i = Number(node.id.at(-1));
        strip(node, { translation: hips[i], scale: unit });
        mount(node.id + '-kit', 'trooper-leg-' + i, { parent: node.id });
      } else strip(node);
    }
  } else {
    const { mesh, anchor, children, fields, ...pose } = kit[name];
    if (mesh) {
      for (const node of nodes) if (mesh.test(node.id)) strip(node);
      mount('weapon-hands', part, pose);
    } else {
      for (const node of nodes) {
        if (anchor.test(node.id)) {
          strip(node, fields);
          mount(node.id + '-kit', part, { ...pose, parent: node.id });
        } else if (children && anchor.test(node.parent || '')) strip(node);
      }
    }
  }
  return { assets, additions, replacements };
}

async function getModel(folder, name, sharedTextures) {
  const url = new URL(`./assets/${folder}/${name}.glb`, import.meta.url);
  const model = await loadGltf(url.href, {
    sharedTextures, maxTexturePixels: folder === 'scenes' ? 750_000 : 350_000,
  });
  if (!model.parts.length) {
    model.dispose();
    throw Error('Empty Breakwater model: ' + name);
  }
  return model;
}

export async function loadBreakwaterAssets(recipe) {
  addLighting(recipe);
  const assets = new Map();
  const sharedTextures = createSharedTextures();
  for (let i = 0; i < entries.length; i += 4) {
    await Promise.all(entries.slice(i, i + 4).map(async ([folder, name]) => {
      let model;
      try {
        model = await getModel(folder, name, sharedTextures);
        const plan = planModel(folder, name, model, recipe.nodes);
        for (const [id, asset] of plan.assets) assets.set(id, asset);
        recipe.nodes = recipe.nodes.map(node => plan.replacements.get(node.id) || node).concat(plan.additions);
      } catch (error) {
        model?.dispose();
        console.warn('Breakwater asset skipped:', name, error.message);
      }
    }));
  }
  return assets;
}
