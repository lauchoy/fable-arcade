import { boot } from '../shared/scene-runtime.js';
import { fallback, tarn } from './tarn.js';
import { loadTarnAssets, streamTarnAssets } from './asset-loader.js';

boot('tarn', tarn, loadTarnAssets).catch(fallback).then(env => {
  document.querySelector('#workbench').inert = false;
  document.querySelector('#loading').hidden = true;
  document.querySelector('#start').focus({ preventScroll: true });
  if (env) env.assetsReady = streamTarnAssets(env);
});
