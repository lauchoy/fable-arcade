import { boot } from '../shared/scene-runtime.js';
import { loadSharewareAssets, setupShareware } from './asset-loader.js';

boot('shareware-1996', setupShareware, loadSharewareAssets).then(() => {
  document.querySelector('#loading').hidden = true;
}).catch(error => {
  console.error(error);
  const loading = document.querySelector('#loading');
  loading.hidden = true;
  const fallback = document.querySelector('#start-error');
  fallback.hidden = false;
  for (const other of document.body.children) if (other !== fallback) other.inert = true;
  fallback.querySelector('h2').focus();
  fallback.querySelector('[data-retry]').onclick = () => location.reload();
  fallback.querySelector('[data-leave]').onclick = () => Arcade.exit();
});
