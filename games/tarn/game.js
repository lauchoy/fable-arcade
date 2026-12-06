import { boot } from '../shared/scene-runtime.js';
import { fallback } from './tarn.js';
import { tarn, loadTarnAssets } from './asset-loader.js';

boot('tarn', tarn, loadTarnAssets).catch(fallback).then(() => {
  document.querySelector('#workbench').inert = false;
  document.querySelector('#loading').hidden = true;
  document.querySelector('#start').focus({ preventScroll: true });
});
