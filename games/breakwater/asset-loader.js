import { createSharedTextures, loadGltf } from '../../assets/67js/gltf.js';
import { loadAgentSceneModules } from '../../assets/67js/agent-scene.js';
import { clamp, quat } from '../shared/scene-runtime.js';
import { POINTS, SMOKE_SECONDS } from './operation.js';

const identity = [0, 0, 0, 1];
const unit = [1, 1, 1];
const yaw = angle => quat([0, 1, 0], angle);
const ringLightOffsets = [[1.15, 0], [-1.15, 0], [0, 1.15], [0, -1.15]];
const staticScenes = ['route', 'market-square', 'tram-bridge', 'tower-yard'];
const effectModels = ['first-person-carbine', 'bridge-launcher', 'amber-projectile', 'pale-projectile', 'drifting-smoke'];
const projectileKinds = ['amber', 'pale'];
const smokeCards = [
  [ .40, .43, -27.54, .93, .57, -.16],
  [ .01, .63, -27.67, 1.08, .75, .23],
  [ .24, .88, -27.79, 1.14, .89, -.29],
  [-.22, 1.07, -27.87, .98, .94, .31],
  [ .13, 1.34, -27.70, .84, 1.02, -.12],
  [-.09, 1.60, -27.76, .72, .93, .22],
];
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
    .flatMap(({ id, translation: [x] }) => ringLightOffsets.map(([dx, dz]) => ({
      position: [x + dx, .18, POINTS[Number(id.at(-1))].ring + dz],
      color: [1, .37, .10], intensity: 2.4, radius: .22, range: 2.4,
    }))));
}

function planModel(folder, name, model, nodes, staticParts) {
  const assets = new Map([[localAssetId(folder + '/' + name) + ':0', model]]);
  const additions = [];
  const replacements = new Map();
  function mount(id, part, { parent = null, translation = [0, 0, 0], rotation = identity, scale = unit, hidden = false } = {}) {
    additions.push({ id, parent, translation, rotation, scale, asset: { id: localAssetId(part) }, ...(hidden ? { hidden } : {}) });
  }
  function strip(node, fields) {
    const { geometry, material, ...anchor } = node;
    if (geometry) replacements.set(node.id, { ...anchor, ...fields });
  }
  const part = folder + '/' + name;
  if (folder === 'scenes') {
    const dressing = 'static-dressing';
    assets.set(localAssetId(dressing) + ':0', { parts: [...staticParts, ...model.parts], animations: [] });
    mount(dressing, dressing);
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
  } else if (effectModels.includes(name)) {
    if (name === 'first-person-carbine' || name === 'bridge-launcher') {
      mount(name === 'first-person-carbine' ? 'carbine' : 'launcher', part,
        { parent: 'weapon', translation: [0, name === 'bridge-launcher' ? -.24 : -.52, 0], hidden: true });
    } else if (name === 'drifting-smoke') {
      smokeCards.forEach((_, i) => {
        const id = 'smoke-card-' + i;
        additions.push({ id, translation: [0, 0, 0], rotation: identity, scale: unit, hidden: true });
        mount(id + '-sprite', part, { parent: id, translation: [0, -1, 0] });
      });
      additions.push({ id: 'smoke-emitter', translation: [.74, .105, -27.35], rotation: identity,
        scale: [.21, .21, .21], geometry: 'cylinder', material: 'ink', hidden: true });
      additions.push({ id: 'smoke-emitter-band', parent: 'smoke-emitter', translation: [0, -.08, 0],
        rotation: identity, scale: [1.04, .2, 1.04], geometry: 'cylinder', material: 'glow' });
    } else {
      const kind = name.split('-')[0];
      for (const { id } of nodes) if (/^shot-\d+$/.test(id)) {
        const pose = `${id}-${kind}-pose`;
        additions.push({ id: pose, translation: [0, 0, 0], rotation: identity, scale: unit, hidden: true });
        mount(`${id}-${kind}`, part, { parent: pose, translation: [0, -.045, 0] });
      }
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

async function getModel(folder, name, sharedTextures, signal) {
  const url = new URL(`./assets/${folder}/${name}.glb`, import.meta.url);
  const model = await loadGltf(url.href, {
    sharedTextures, signal, maxTexturePixels: folder === 'scenes' ? 750_000 : 350_000,
  });
  if (!model.parts.length) {
    model.dispose();
    throw Error('Empty Breakwater model: ' + name);
  }
  return model;
}

export function loadBreakwaterAssets(recipe) {
  addLighting(recipe);
  const assets = new Map();
  const weaponMeshes = recipe.nodes.filter(node => node.parent === 'weapon' && node.geometry && !/^(left|right)-glove$/.test(node.id)).map(node => node.id);
  const shotIds = recipe.nodes.filter(({ id }) => /^shot-\d+$/.test(id)).map(({ id }) => id);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  assets.beforeRender = env => {
    const { equipped, tracers, smoke } = env.state;
    const weapon = equipped ? 'launcher' : 'carbine';
    const hasWeapon = env.nodes.has(weapon);
    for (const id of weaponMeshes) {
      if (id === 'weapon-barrel') {
        if (hasWeapon) env.scale(id, .0001);
      } else env.hide(id, hasWeapon);
    }
    for (const id of ['carbine', 'launcher']) if (env.nodes.has(id)) env.hide(id, id !== weapon);

    shotIds.forEach((id, i) => {
      const shot = tracers[i];
      const kind = shot?.enemy ? 'pale' : 'amber';
      const pose = `${id}-${kind}-pose`;
      for (const variant of projectileKinds) {
        const node = `${id}-${variant}-pose`;
        if (env.nodes.has(node)) env.hide(node, !shot || variant !== kind);
      }
      if (!shot || !env.nodes.has(pose)) return;
      const [dx, dy, dz] = shot.b.map((value, axis) => value - shot.a[axis]);
      const heading = Math.atan2(-dx, -dz) / 2;
      const pitch = Math.atan2(dy, Math.hypot(dx, dz)) / 2;
      const sy = Math.sin(heading), cy = Math.cos(heading), sx = Math.sin(pitch), cx = Math.cos(pitch);
      env.set(pose, { translation: env.point(id), rotation: [cy * sx, sy * cx, -sy * sx, cy * cx] });
      env.hide(id);
    });

    if (!env.nodes.has('smoke-emitter')) return;
    env.hide('smoke');
    env.hide('smoke-emitter', !smoke);
    const age = SMOKE_SECONDS - smoke;
    const fade = smoke ? Math.max(.0001, clamp(age * 4, 0, 1) * clamp(smoke, 0, 1)) : .0001;
    smokeCards.forEach(([x, y, z, width, height, roll], i) => {
      const rise = smoke && !reducedMotion.matches ? .10 * Math.sin(age * 1.5 + i) : 0;
      const angle = Math.atan2(env.camera.eye[0] - x, env.camera.eye[2] - z) / 2;
      const sy = Math.sin(angle), cy = Math.cos(angle), sz = Math.sin(roll / 2), cz = Math.cos(roll / 2);
      env.set('smoke-card-' + i, { translation: [x, y + rise, z], scale: [fade * width, fade * height, fade],
        rotation: [sy * sz, sy * cz, cy * sz, cy * cz] });
    });
  };
  return assets;
}

function install(env, { assets, additions, replacements }) {
  const previousAssets = new Map([...assets.keys()].map(id => [id, env.assets.get(id)]));
  const revision = env.scene.revision;
  const ops = [];
  for (const [id, node] of replacements) {
    if (/^zone-\d$/.test(id)) {
      const current = env.nodes.get(id).scale;
      node.scale = current.map((value, axis) => value / env.base.get(id).scale[axis]);
    }
    ops.push({ type: 'remove-node', id }, { type: 'add-node', node });
  }
  for (const { hidden, ...node } of additions) {
    if (hidden) node.scale = node.scale.map(value => value * .0001);
    if (env.nodes.has(node.id)) ops.push({ type: 'set-node', id: node.id, asset: node.asset });
    else ops.push({ type: 'add-node', node });
  }
  for (const [id, asset] of assets) env.assets.set(id, asset);
  try {
    const batchSize = 2 * Math.floor(env.scene.limits.maxOperations / 2);
    for (let i = 0; i < ops.length; i += batchSize) {
      env.scene.apply(ops.slice(i, i + batchSize), { expectedRevision: env.scene.revision });
    }
    env.renderer.replaceParts(env.scene.parts);
  } catch (error) {
    for (const [id, asset] of previousAssets) {
      if (asset) env.assets.set(id, asset);
      else env.assets.delete(id);
    }
    if (env.scene.revision !== revision) {
      env.scene.restoreRevision(revision, { expectedRevision: env.scene.revision });
      env.renderer.replaceParts(env.scene.parts);
    }
    throw error;
  }
  for (const { hidden, ...node } of [...replacements.values(), ...additions]) {
    env.nodes.set(node.id, structuredClone(hidden ? { ...node, scale: node.scale.map(value => value * .0001) } : node));
    const base = structuredClone(node);
    if (/^zone-\d$/.test(node.id)) base.scale = unit;
    env.base.set(node.id, base);
  }
}

export function streamBreakwaterAssets(env) {
  if (env.frozen) return;
  const controller = new AbortController();
  env.assets.set('breakwater-stream', { dispose: () => controller.abort() });
  requestAnimationFrame(() => {
    if (!controller.signal.aborted) void streamModels(env, controller.signal);
  });
}

async function streamModels(env, signal) {
  const sharedTextures = createSharedTextures();
  const firstScene = staticScenes[env.state.area + 1];
  const priorities = [['kit', 'capture-ring'], ['scenes', 'route'], ['scenes', firstScene],
    ...Object.keys(kit).filter(name => name !== 'capture-ring').map(name => ['kit', name]),
    ...effectModels.map(name => ['kit', name]),
    ...staticScenes.slice(1).filter(name => name !== firstScene).map(name => ['scenes', name])];
  let staticParts = [];
  try {
    await Promise.all([
      loadAgentSceneModules({ nodes: [{ asset: {} }] }),
      import('../../assets/67js/replace-textured-parts.js'),
    ]);
  } catch (error) {
    console.warn('Breakwater models unavailable:', error.message);
    return;
  }
  async function worker() {
    while (priorities.length && !signal.aborted) {
      const [folder, name] = priorities.shift();
      const modelTextures = createSharedTextures();
      for (const [key, texture] of sharedTextures) modelTextures.set(key, texture);
      for (const [texture, descriptors] of sharedTextures.descriptors) {
        modelTextures.descriptors.set(texture, new Map(descriptors));
      }
      let model;
      try {
        model = await getModel(folder, name, modelTextures, signal);
        if (signal.aborted) {
          model.dispose();
          return;
        }
        const plan = planModel(folder, name, model, env.nodes.values(), staticParts);
        install(env, plan);
        for (const [key, texture] of modelTextures) {
          if (!sharedTextures.has(key)) sharedTextures.set(key, texture);
          if (sharedTextures.get(key) === texture) {
            const descriptors = modelTextures.descriptors.get(texture);
            if (descriptors) {
              const shared = sharedTextures.descriptors.get(texture) ?? new Map();
              for (const [kind, descriptor] of descriptors) if (!shared.has(kind)) shared.set(kind, descriptor);
              sharedTextures.descriptors.set(texture, shared);
            }
          }
        }
        if (folder === 'scenes') staticParts = [...staticParts, ...model.parts];
      } catch (error) {
        model?.dispose();
        if (!signal.aborted) console.warn('Breakwater asset skipped:', name, error.message);
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
}
