import { boot } from '../shared/scene-runtime.js';
import { createEnvironmentMap } from '../../assets/67js/hdri.js';
import { economizeCombScene, offsetCombLabel, prepareCombAssets, streamCombAssets, useEconomicalCombRendering } from './asset-loader.js';
import { comb } from './comb.js';

function warmStudioMap() {
  const width = 64, height = 32;
  const data = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    const polar = (y + 0.5) * Math.PI / height;
    for (let x = 0; x < width; x++) {
      const azimuth = ((x + 0.5) / width - 0.5) * 2 * Math.PI;
      const up = Math.cos(polar);
      const side = Math.sin(polar) * Math.sin(azimuth);
      const front = -Math.sin(polar) * Math.cos(azimuth);
      const key = Math.max(0, -0.4 * side + 0.77 * up + 0.49 * front) ** 8;
      const rim = Math.max(0, 0.79 * side + 0.29 * up - 0.53 * front) ** 12;
      const value = 0.26 + 0.12 * Math.max(0, up) + 4.1 * key + 3.0 * rim;
      data.set([value, value * 0.98, value * 0.94], (y * width + x) * 3);
    }
  }
  return createEnvironmentMap({ width, height, data, intensity: 0.85 });
}

function prepareStudioLight(env) {
  if (!env.renderer.capabilities.hdr) return;
  try {
    const map = warmStudioMap();
    env.renderer.prepareEnvironment(map);
    env.light = { ...env.scene.environment, map };
  } catch (error) {
    console.warn('Comb: using studio lighting without an environment map.', error);
  }
}

boot('comb', env => {
  let economical = useEconomicalCombRendering();
  const isEconomical = () => economical;
  env.renderer.pixelRatio = economical ? Math.min(env.renderer.pixelRatio, 0.75) : 1.5;
  if (!economical) prepareStudioLight(env);
  offsetCombLabel(env.renderer);
  comb(env);
  if (env.frozen) return streamCombAssets(env, isEconomical);
  const update = env.update;
  let sampleStart, frames = 0, streaming = false;
  env.update = dt => {
    update(dt);
    if (!streaming) {
      streaming = true;
      queueMicrotask(() => streamCombAssets(env, isEconomical));
    }
    if (!economical) {
      const now = performance.now();
      if (sampleStart === undefined || !dt) {
        sampleStart = now;
        frames = 0;
      } else if (++frames >= 3 && now - sampleStart >= 1000) {
        if (frames * 1000 / (now - sampleStart) < 30) {
          env.update = update;
          economizeCombScene(env).then(() => { economical = true; env.light = undefined; })
            .catch(error => console.warn('Comb: could not lower rendering quality.', error));
        }
        sampleStart = now;
        frames = 0;
      }
    }
    if (economical) env.update = update;
  };
}, prepareCombAssets).then(() => {
  document.querySelector('#loading').hidden = true;
}).catch(error => {
  console.error(error);
  document.querySelector('#loading').textContent = 'The 3D scene could not start. This game needs WebGL2. Press Restart to try again.';
});
