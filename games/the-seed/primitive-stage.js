import { quat } from '../shared/scene-runtime.js';

export const primitive = id => `primitive-${id}`;

export function stagePrimitives(e, { chapter, choice }, modeled) {
  const tended = choice !== null;
  const winter = chapter === 3;
  const replanted = chapter === 4 && choice === 1;
  const hidden = 0.0001;
  const set = (id, fields) => e.set(primitive(id), fields);
  const base = id => e.base.get(primitive(id));
  const scale = (id, factor) => set(id, {
    scale: base(id).scale.map((axis, i) => axis * (Array.isArray(factor) ? factor[i] : factor))
  });
  scale('sea', modeled.has('sea') ? hidden : 1);
  scale('island', modeled.has('island') ? hidden : 1);
  scale('grass', modeled.has('grass') ? hidden : 1);
  set('grass', { material: winter ? 'cream' : chapter === 1 && !tended ? 'gold' : 'green' });
  scale('tree', modeled.has('tree') || chapter === 0 && !tended
    ? hidden : [0.27, 0.52, 0.71, 0.89, 1][chapter]);
  scale('gardener', modeled.has('gardener') ? hidden : 1);
  set('gardener', { translation: tended ? [-0.55, 0, 0.75] : [-1.5, 0, 0.5] });
  scale('can', modeled.has('can') || chapter !== 1 ? hidden : 1);
  set('can', {
    translation: tended && choice === 0 ? [0, 0.43, 0.75] : [-1.15, 0.3, 0.75],
    rotation: quat([0, 0, 1], tended && choice === 0 ? -0.95 : 0)
  });
  const seed = chapter === 0 && !tended ? 'seed'
    : chapter === 4 && !replanted ? tended ? 'seed-in-hands' : 'fallen-seed' : null;
  scale('seed', seed && !modeled.has(seed) ? 1.8 : hidden);
  if (seed) set('seed', { translation: seed === 'seed-in-hands' ? [-0.18, 0.72, 1.02] : [-0.7, 0.16, 0.9] });

  for (let i = 0; i < 9; i++) {
    const leaf = 'leaf-' + i;
    const [x, y, z] = base(leaf).translation;
    const droop = (chapter === 1 || winter) && !tended;
    set(leaf, {
      material: winter ? tended ? 'soil' : 'cream' : chapter === 2 ? 'gold' : 'leaves',
      translation: [x, y - (droop ? 0.42 : 0), z]
    });
    scale(leaf, winter ? tended ? [0.62, 0.14, 0.46] : 0.66 : droop ? 0.74 : 1);
  }

  const family = ['planting-leaf-', 'water-', 'fallen-leaf-', tended ? 'settled-snow-' : 'snow-', 'second-sprout'][chapter];
  const modelParticles = [...modeled].some(id => id.startsWith(family));
  const effects = {};
  for (let i = 0; i < 20; i++) {
    const id = 'snow-' + i;
    const angle = i * 2.4;
    if (modelParticles) scale(id, hidden);
    else if (replanted) {
      set(id, { material: 'leaves', translation: [-0.7 + (i - 1) * 0.09, i === 1 ? 0.28 : 0.2, 0.9] });
      scale(id, i < 3 ? [2.5, 3.1, 1.8] : hidden);
    } else if (winter || chapter === 2 || tended && (chapter === 0 && choice === 1 || chapter === 1)) {
      const settled = winter && tended || chapter === 2 || chapter === 0;
      const radius = chapter === 2 ? tended ? 0.75 : 1.65 : chapter === 0 ? 0.38 : 0.9;
      const center = winter ? choice === 0 ? 0.1 : 1.65 : chapter === 1 && choice === 0 ? 0.35 : base('tree').translation[0];
      const translation = winter && !tended
        ? [Math.sin(i * 6) * 3, 0.15 + (i * 0.23 % 4), Math.cos(i * 2) * 2.3]
        : [center + Math.cos(angle) * radius, 0.12, Math.sin(angle) * radius + 0.3];
      set(id, { material: winter ? 'cream' : chapter === 1 ? 'blue' : chapter === 2 && tended && choice === 1 ? 'leaves' : 'gold', translation });
      scale(id, settled ? [5, winter ? 2.8 : 1, 3.4] : 2);
      if (!settled) effects[primitive(id)] = { translation };
    } else scale(id, hidden);
  }
  return effects;
}
