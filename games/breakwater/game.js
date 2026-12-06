import { boot } from '../shared/scene-runtime.js';
import { loadBreakwaterAssets, streamBreakwaterAssets } from './asset-loader.js';
import { battle } from './battle.js';
import { CHECKPOINT_KEY, checkpoint, decodeCheckpoint, namedStart } from './operation.js';
import { hud, store } from './presentation.js';

const byId = id => document.getElementById(id);
byId('try-again').onclick = () => location.reload();
byId('leave').onclick = () => Arcade.exit();

boot('breakwater', e => {
  e.renderer.pixelRatio = Math.min(e.renderer.pixelRatio, 1);
  e.scene.apply([{ type: 'set-effects', effects: { ...e.scene.effects, ambientOcclusion: 0 } }], { expectedRevision: e.scene.revision });
  const practice = e.auto || e.frozen || e.params.has('state') || e.params.has('kit') || e.params.has('view');
  if (!practice && e.params.has('r')) {
    store(CHECKPOINT_KEY, null);
    history.replaceState(history.state, '', location.pathname + location.hash);
  }
  const restart = () => {
    if (!practice) store(CHECKPOINT_KEY, null);
    location.href = location.pathname + (practice ? '?state=a' : '');
  };
  const saved = practice ? null : decodeCheckpoint(store(CHECKPOINT_KEY));
  const start = saved ? { area: saved.area, resumed: true } : namedStart(e.params);
  if (saved) { e.score = saved.score; e.state.marks = saved.marks; e.elapsed = saved.seconds; }
  const presentation = hud(e, restart);
  byId('again').onclick = practice ? () => location.reload() : restart;
  battle(e, presentation, start, {
    save() {
      if (!practice) store(CHECKPOINT_KEY, checkpoint(e.state.area, e.score, e.state.marks, e.elapsed));
    },
    complete() {
      if (!practice) store(CHECKPOINT_KEY, null);
      e.finish();
      presentation.finish();
    },
  });
}, loadBreakwaterAssets).then(e => {
  byId('loading').hidden = true;
  if (!e.auto && !e.frozen) e.canvas.focus({ preventScroll: true });
  streamBreakwaterAssets(e);
}).catch(error => {
  console.error(error);
  byId('loading-message').textContent = 'The harbour could not open. Breakwater needs WebGL2. Enable hardware acceleration or try another browser, then try again.';
  byId('fallback').hidden = false;
  byId('try-again').focus();
});
