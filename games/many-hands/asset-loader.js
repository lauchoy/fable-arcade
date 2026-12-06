import { createSharedTextures, loadGltf } from '../../assets/67js/gltf.js';

// 67.js catalog IDs are 64 hex digits. Precompute SHA-256 of "many-hands/<slug>".
const assetIds = {
  'blue-ball': '78711f6ba1ed8203fc85e4d719750f631446f785d4c09eff7f82edfcb6ffdded',
  'brass-ball': '9349d1feaefe123e6a0607c72747d0528b8dca1ca10f3ea97b2e52dd039f7e65',
  helper: '2f0bd19d84adad2f9276a327d04973381bb85d46ff8f7abb5841b73a1cf26b4a',
  'helper-arm-0': '0375c551eabd4725114a9d2524fae02580f3906cee3744e92a0b246b66a899fb',
  'helper-arm-1': 'c59a752e7b1aa2cb7ab96924e3eb6296872c5a7c209ae97f20b740baa685f3e5',
  'job-board': '272b0a85beb2f75c4ed74d878dbfb0c82939b97d1a66e3cba57acac2b62f9e08',
  'job-note': '9073dc8c86cb184764a4de2e92b721bb24c8e91643ae81948564d4919deb6590',
  'lamp-post': 'b1ff114f6e1660b9220f9aa1fea31ecf49b0e243df7fe37c4cd7ba73bb444b2d',
  'lamp-shade': 'a6377b7150102bf92a91ec4c956fd3b857932b52bfd21c33a827438b143cf2a1',
  'music-box': '75f47ac8e2d058f82fb3cfa59c0ebc3409b220a2df958e5a957b2f21486d7025',
  'winding-ring': 'cb3d0788fbd4928fb198860656851f97979f42da746ebf1f6c87bb3cc19212b2',
  'winding-spindle': '98d4a41057083282f47dde976bb9e29731535704decb9753031296205179c3f4',
  workbench: 'f22535558891d1a6e03a1506518e88aabac94c8509ef3c17e4e8999a2fca77b7',
  'workshop-floor': '7e9f90e8417a7c5a60ecc9e17bedcae74072533dd0b2be202467fa62a85278eb',
};

const props = {
  floor: ['workshop-floor', [18, .25, 18]],
  board: ['job-board', [7, 3.8, .2]],
  'music-box': ['music-box', [2.4, .8, 1.6]],
  spindle: ['winding-spindle', [.05, 1.2, .05]],
  'music-ring': ['winding-ring', [.7, .7, .7]],
  'lamp-post': ['lamp-post', [.06, 5, .06]],
  shade: ['lamp-shade', [.75, .5, .75]],
};

function placement(node) {
  if (Object.hasOwn(props, node.id)) return props[node.id];
  if (/^helper-[0-7]$/.test(node.id)) return ['helper', [1, 1, 1]];
  const arm = /^helper-[0-7]-arm-([01])$/.exec(node.id);
  if (arm) return [`helper-arm-${arm[1]}`, [.19, .37, .22]];
  if (/^note-[0-7]$/.test(node.id)) return ['job-note', [.95, .8, .025]];
  if (/^workbench-[0-7]$/.test(node.id)) return ['workbench', [1.1, .8, .8]];
  if (/^part-[0-7]$/.test(node.id)) {
    return [node.material === 'gold' ? 'brass-ball' : 'blue-ball', [.175, .175, .175]];
  }
  return null;
}

function usesSoftwareRendering() {
  const gl = document.createElement('canvas').getContext('webgl2', { antialias: false });
  if (!gl) return false;
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /swiftshader|llvmpipe|softpipe|software rasterizer|microsoft basic render driver/i.test(renderer);
}

export async function loadManyHandsAssets(recipe) {
  if (usesSoftwareRendering()) return null;

  const placements = recipe.nodes.map(node => [node, placement(node)]);
  const slugs = [...new Set(placements.flatMap(([, part]) => part ? [part[0]] : []))];
  const sharedTextures = createSharedTextures();
  const assets = new Map();
  const loaded = new Set();
  const warn = (slug, error) => console.warn(`Many hands: using procedural ${slug} after model load failed.`, error);
  // Fetch in bounded batches; decode one model at a time to cap memory use.
  for (let i = 0; i < slugs.length; i += 4) {
    const batch = slugs.slice(i, i + 4);
    const files = await Promise.all(batch.map(async slug => {
      try {
        const response = await fetch(new URL(`./assets/${slug}.glb`, import.meta.url));
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.blob();
      } catch (error) {
        warn(slug, error);
        return null;
      }
    }));
    for (const [index, slug] of batch.entries()) {
      if (!files[index]) continue;
      try {
        assets.set(`${assetIds[slug]}:0`, await loadGltf(files[index], { sharedTextures }));
        loaded.add(slug);
      } catch (error) {
        warn(slug, error);
      }
    }
  }

  for (const [node, part] of placements) {
    if (!part) {
      if (loaded.has('helper') && /^helper-[0-7]-(?:body|(?:eye|leg)-[01])$/.test(node.id)) {
        delete node.geometry;
        delete node.material;
      }
      continue;
    }
    const [slug, nominal] = part;
    if (!loaded.has(slug)) continue;
    delete node.geometry;
    delete node.material;
    if (slug === 'workbench') {
      // The controller uses the bench's authored depth to place the helper.
      recipe.nodes.push({
        id: `${node.id}-model`,
        parent: node.id,
        asset: { id: assetIds[slug] },
        scale: nominal.map(v => 1 / v),
      });
      continue;
    }
    node.asset = { id: assetIds[slug] };
    node.scale = node.scale.map((v, i) => v / nominal[i]);
  }
  return assets.size ? assets : null;
}
