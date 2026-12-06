import { boot } from '../shared/scene-runtime.js';
import { tarn, fallback } from './tarn.js';

boot('tarn', tarn).catch(fallback).then(() => {
  document.querySelector('#workbench').inert = false;
  document.querySelector('#loading').hidden = true;
  document.querySelector('#start').focus({ preventScroll: true });
});
