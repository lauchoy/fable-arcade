import { boot } from '../shared/scene-runtime.js';
import { loadGltf } from '../../assets/67js/gltf.js';
import { loadAgentSceneModules } from '../../assets/67js/agent-scene.js';
import '../../assets/67js/replace-textured-parts.js';
import { createEnvironmentMap, parseRadianceHdr } from '../../assets/67js/hdri.js';
import { delphi } from './delphi.js';

const ASSETS = {
  studio: '07db0bbf1426ff294dfe36aacd95fa42cb483fc73b24f97e6d1ba9266b75d704',
  marker: 'a879b7a5acd109a040829f8fde7365f9b7d2528dca622a0ac100d52facca8c75',
  scan: '1440419c0ba17bb6fc98ba24f206d8ca9f6bc115593d010cde524b805c755d02',
};
const MARKERS = ['mark-0', 'mark-1', 'mark-2'];

async function loadStudioMap() {
  const { default: { rgbe } } = await import('./assets/studio-small-09.json', { with: { type: 'json' } });
  return createEnvironmentMap({
    ...parseRadianceHdr(Uint8Array.from(atob(rgbe), char => char.charCodeAt(0))),
    intensity: 0.71,
    rotation: 0.3665,
  });
}

function mountModel(env, name, asset) {
  const model = { id: ASSETS[name] };
  const key = `${model.id}:0`;
  const ids = name === 'studio' ? env.recipe.nodes.filter(node =>
    node.geometry && node.id !== 'scan' && !MARKERS.includes(node.id)).map(node => node.id)
    : name === 'scan' ? ['scan'] : MARKERS;
  const nodes = name === 'studio' ? [{ id: 'studio-art', asset: model }] : ids.map(id => {
    const { geometry, material, ...node } = env.nodes.get(id);
    return { ...node, asset: model, scale: node.scale.map((v, i) => v / env.base.get(id).scale[i]) };
  });
  const ops = [
    ...ids.map(id => ({ type: 'remove-node', id })),
    ...nodes.map(node => ({ type: 'add-node', node })),
  ];
  env.assets.set(key, asset);
  try {
    env.scene.apply(ops, { expectedRevision: env.scene.revision });
  } catch (error) {
    env.assets.delete(key);
    throw error;
  }
  try {
    env.renderer.replaceParts(env.scene.parts);
  } catch (error) {
    env.scene.apply([
      ...nodes.map(({ id }) => ({ type: 'remove-node', id })),
      ...ids.map(id => ({ type: 'add-node', node: env.nodes.get(id) })),
    ], { expectedRevision: env.scene.revision });
    env.assets.delete(key);
    throw error;
  }
  for (const id of ids) { env.nodes.delete(id); env.base.delete(id); }
  for (const node of nodes) {
    env.nodes.set(node.id, node);
    env.base.set(node.id, { ...node, scale: [1, 1, 1] });
  }
  env.renderer.shadowsDirty = true;
}

function streamDelphiAssets(env) {
  const controller = new AbortController();
  const dispose = env.dispose;
  const abort = () => controller.abort();
  env.dispose = () => {
    window.removeEventListener('pagehide', abort);
    abort();
    dispose();
  };
  window.addEventListener('pagehide', abort, { once: true });
  const environment = {
    viewTransform: 'agx',
    keyColor: [1, 1, 1],
    keyIntensity: .18,
    fillIntensity: .5,
    ambientIntensity: 1.45,
    areaLights: [{
      position: [-2.46, 5.08, 4.10],
      direction: [3, -4, -5],
      width: 3.6,
      height: 3.6,
      color: [1, .965, .91],
      intensity: 54,
    }],
  };
  const modules = loadAgentSceneModules({
    nodes: [{ asset: { id: ASSETS.studio } }],
    environment,
  });
  for (const name of Object.keys(ASSETS)) {
    let asset;
    loadGltf(new URL(`./assets/${name}.glb`, import.meta.url), { signal: controller.signal })
      .then(async decoded => {
        asset = decoded;
        await modules;
        if (controller.signal.aborted) { asset.dispose(); return; }
        mountModel(env, name, asset);
      }).catch(error => {
        if (asset && !env.assets.has(`${ASSETS[name]}:0`)) asset.dispose();
        if (!controller.signal.aborted) console.warn(`Delphi ${name} model unavailable; keeping its original geometry.`, error);
      });
  }
  modules.then(async () => {
    if (controller.signal.aborted) return;
    env.scene.apply([{ type: 'set-effects', effects: { ambientOcclusion: .07, vignette: 0 } }],
      { expectedRevision: env.scene.revision });
    env.light = { ...env.scene.environment, ...environment };
    if (!env.renderer.hdr) return;
    const map = await loadStudioMap();
    if (!controller.signal.aborted) env.light = { ...env.light, map };
  }).catch(error => {
    if (!controller.signal.aborted) console.warn('Delphi studio lighting unavailable.', error);
  });
}

boot('delphi', delphi, { loadAssets: () => new Map() }).then(env => {
  document.querySelector('#loading').hidden = true;
  streamDelphiAssets(env);
}).catch(error => {
  console.error(error);
  document.querySelector('#loading').textContent = 'The 3D scene could not start. This game needs WebGL2. Press Restart to try again.';
});
