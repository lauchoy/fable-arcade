import { boot } from '../shared/scene-runtime.js';
import { loadCombAssets } from './asset-loader.js';
import { comb } from './comb.js';

boot('comb', comb, loadCombAssets).then(() => {
  document.querySelector('#loading').hidden = true;
}).catch(error => {
  console.error(error);
  document.querySelector('#loading').textContent = 'The 3D scene could not start. This game needs WebGL2. Press Restart to try again.';
});
