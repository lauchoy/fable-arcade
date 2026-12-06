import { boot } from '../shared/scene-runtime.js';
import { economizeCombScene, prepareCombAssets, streamCombAssets, useEconomicalCombRendering } from './asset-loader.js';
import { comb } from './comb.js';

boot('comb', env => {
  let economical = useEconomicalCombRendering();
  const isEconomical = () => economical;
  if (economical) env.renderer.pixelRatio = Math.min(env.renderer.pixelRatio, 0.75);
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
          economizeCombScene(env).then(() => { economical = true; })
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
