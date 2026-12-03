import { boot } from '../shared/scene-runtime.js';
import { manyHands } from '../shared/films.js';
import { loadManyHandsAssets } from './asset-loader.js';

boot('many-hands', manyHands, { loadAssets: loadManyHandsAssets }).then(() => {
  document.querySelector('#loading').hidden = true;
}).catch(error => {
  console.error(error);
  document.querySelector('#loading').textContent = 'The 3D scene could not start. This game needs WebGL2. Press Restart to try again.';
});
