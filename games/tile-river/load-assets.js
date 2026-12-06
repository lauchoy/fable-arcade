import { loadGltf } from '../../assets/67js/gltf.js';
import { channels, INLET, normalizeSeed, OUTLET, SIZE, startBoard, traceRiver } from './board.js';

const EVENT = 'tileriver:board';
const MODELS = [
  'frame', 'boat', 'index', 'channel-link', 'straight', 'bend', 'bridge', 'lock',
  'two-face-flat', 'two-face-turn', 'wet-line', 'wet-curve', 'bridge-water', 'vortex-kit', 'lock-open',
  'lock-approach',
];
const CATALOG = new Map(MODELS.map((name, i) => [name, (i + 1).toString(16).padStart(12, '0').padEnd(64, '0')]));
const PITCH = 1.16;
const AXES = [[1, 0], [0, -1], [-1, 0], [0, 1]];
const UNIT = [1, 1, 1];
const HIDDEN = [.0001, .0001, .0001];
const turn = rotation => [0, 0, -Math.sin(rotation * Math.PI / 4), Math.cos(rotation * Math.PI / 4)];
const position = index => [(index % SIZE - 2) * PITCH, (2 - Math.floor(index / SIZE)) * PITCH, 0];
const slot = (index, lane) => index * 2 + lane;
const assetRef = model => ({ id: CATALOG.get(model) });
const TILE_CAPACITY = {
  straight: SIZE ** 2, bend: SIZE ** 2, bridge: 1, lock: 1, 'lock-open': 1,
  'two-face-flat': 1, 'two-face-turn': 1, 'vortex-kit': 1,
};
const WATER_CAPACITY = { 'wet-line': SIZE ** 2, 'wet-curve': SIZE ** 2, 'bridge-water': 1, 'lock-approach': 1 };
const tileModel = ({ type, face }, high) => {
  if (type === 'two-face') return face ? 'two-face-turn' : 'two-face-flat';
  if (type === 'whirlpool') return 'vortex-kit';
  return type === 'lock' && high ? 'lock-open' : type;
};

function paint(board) {
  const { tiles } = board;
  const trace = traceRiver(board);
  const wet = board.wet ?? trace.wet;
  const blockedLock = trace.stop?.reason === 'lock' ? trace.stop : null;
  const lanes = new Map(wet.map(entry => [slot(entry.index, entry.lane), entry]));
  const placements = new Map();
  const place = (id, model, translation, rotation, scale = UNIT) => {
    placements.set(id, { id, parent: null, asset: assetRef(model), translation, rotation: turn(rotation), scale });
  };
  const counts = {};
  const pool = (model, origin, rotation) => {
    const slot = counts[model] ?? 0;
    counts[model] = slot + 1;
    place('river-' + model + '-' + slot, model, origin, rotation);
  };
  tiles.forEach((tile, index) => {
    const origin = position(index);
    const lockApproach = blockedLock?.index === index ? (blockedLock.incoming + 2) % 4 : null;
    pool(tileModel(tile, board.high), origin, lockApproach ?? tile.rotation);
    if (lockApproach !== null) pool('lock-approach', origin, lockApproach);
    for (let lane = 0; lane < 2; lane++) {
      const key = slot(index, lane), flow = lanes.get(key);
      const ports = channels(tile)[lane];
      const bend = ports && (ports[0] + 2) % 4 !== ports[1];
      const upper = tile.type === 'bridge' && lane === 1;
      const model = upper ? 'bridge-water' : bend ? 'wet-curve' : 'wet-line';
      if (flow && tile.type !== 'whirlpool') pool(model, origin, tile.rotation);
      const direction = flow?.outgoing ?? 0;
      const [dx, dy] = AXES[direction];
      const atPort = index === OUTLET && direction === 0;
      const next = wet.find(entry => entry.index === index + dx - SIZE * dy && entry.incoming === (direction+2)%4);
      const nextUpper = next && tiles[next.index].type === 'bridge' && next.lane === 1;
      const x = index % SIZE + dx, y = Math.floor(index / SIZE) - dy;
      const interior = x >= 0 && x < SIZE && y >= 0 && y < SIZE;
      const intoLock = blockedLock?.index === index + dx - SIZE * dy;
      place('river-link-' + key, 'channel-link', [origin[0] + dx * PITCH / 2, origin[1] + dy * PITCH / 2, 0],
        direction, flow && (atPort || (interior && (next || intoLock) && !upper && !nextUpper)) ? UNIT : HIDDEN);
    }
  });
  for (const [model, capacity] of Object.entries({ ...TILE_CAPACITY, ...WATER_CAPACITY })) {
    for (let slot = counts[model] ?? 0; slot < capacity; slot++) {
      place('river-' + model + '-' + slot, model, [0, 0, -10], 0, HIDDEN);
    }
  }
  const start = lanes.has(slot(INLET, 0)) || lanes.has(slot(INLET, 1));
  place('river-source-link', 'channel-link', [-2.9, 0, 0], 0, start ? UNIT : HIDDEN);
  const first = wet[0];
  const curvedStart = first && first.outgoing % 2;
  place('river-moored-boat', 'boat',
    first ? (curvedStart ? [-2.61, AXES[first.outgoing][1] * .068, .151] : [-2.40, 0, .151]) : [-3.15, 0, .151],
    0, [1.3, 1.3, 1.3]);
  return placements;
}

function boardFromHook(snapshot) {
  if (snapshot?.size !== SIZE || !Array.isArray(snapshot.cells) || snapshot.cells.length !== SIZE ** 2
      || !snapshot.cells.every(tile =>
    tile && MODELS.includes(tileModel(tile)) && Number.isInteger(tile.rotation)
      && tile.rotation >= 0 && tile.rotation < 4
      && (!('face' in tile) || tile.face === 0 || tile.face === 1))) return null;
  const board = { tiles: snapshot.cells, high: snapshot.high };
  board.wet = traceRiver(board).wet.filter(({ index, lane }) => snapshot.cells[index].wetLanes.includes(lane));
  return board;
}

export async function loadTileRiverAssets(recipe, { id, params }) {
  if (id !== 'tile-river') return null;
  const results = await Promise.allSettled(MODELS.map(async model => [
    CATALOG.get(model) + ':0', await loadGltf(new URL('./assets/' + model + '.glb', import.meta.url).href),
  ]));
  const assets = new Map(results.filter(result => result.status === 'fulfilled').map(result => result.value));
  if (assets.size !== MODELS.length) {
    for (const asset of assets.values()) asset.dispose?.();
    console.warn('Tile River models unavailable; using the original scene.', results.find(result => result.status === 'rejected').reason);
    return null;
  }

  const board = startBoard(0, normalizeSeed(Number(params.get('seed') || 2026)));
  const nodes = paint(board);
  const fixed = recipe.nodes.filter(node => ['boat', 'scene-player'].includes(node.id) || /^(straight|bend)-\d+$/.test(node.id));
  const oldBoat = fixed.find(node => node.id === 'boat');
  oldBoat.asset = assetRef('boat');
  for (const node of fixed) {
    if (node === oldBoat || node.id === 'scene-player') continue;
    // Existing gameplay calls hide() for these IDs during setup.
    delete node.geometry;
    delete node.material;
    node.parent = null;
  }
  fixed.push({ id: 'river-frame', asset: assetRef('frame'), translation: [0, 0, 0], rotation: turn(0), scale: UNIT });
  for (let index = 0; index < SIZE ** 2; index++) {
    const [x, y] = position(index);
    fixed.push({ id: 'river-index-' + index, asset: assetRef('index'), translation: [x-.416, y+.416, .186],
      rotation: turn(0), scale: UNIT });
  }
  recipe.nodes = [...fixed, ...nodes.values()];
  Object.assign(recipe.environment, {
    lightDirection: [-2.9, 2.2, 5.5], keyColor: [1.09, 1.06, 1.02],
    keyIntensity: 1.72, fillIntensity: 0, ambientIntensity: .26, environmentIntensity: .23,
  });
  recipe.shadow.target = [0, 0, 0];
  Object.assign(recipe.effects, { exposure: .87, contrast: 1.09, vignette: 0, ambientOcclusion: .27 });

  let latest, request = 0, mounted = false;
  const abort = new AbortController();
  function scheduleBoard(snapshot) {
    latest = snapshot;
    if (request) return;
    request = requestAnimationFrame(function sync() {
      request = 0;
      const api = window.tileRiver;
      const env = window.__arcadeEnv;
      if (env?.assets !== assets) return;
      const next = boardFromHook(latest ?? api?.getBoard?.());
      if (!next) return;
      for (const [nodeId, { translation, rotation, scale }] of paint(next)) {
        env.set(nodeId, { translation, rotation, scale });
      }
      if (!mounted) {
        api.setCanvasBoard(true);
        mounted = true;
        const update = env.update;
        const boatOverlay = document.getElementById('boat');
        env.update = dt => {
          update?.(dt);
          const boat = env.nodes.get('boat');
          env.set('river-moored-boat', { scale: boat.scale[0] > .01 ? HIDDEN : [1.3, 1.3, 1.3] });
          const canvasBoard = env.canvas.parentElement?.hasAttribute('data-canvas-board');
          boatOverlay.style.visibility = canvasBoard ? 'hidden' : '';
          if (canvasBoard) {
            const { eye: [, , distance], fov } = env.camera;
            const baseDistance = env.camera.eye[1] === 0 ? distance : distance - .17;
            env.camera = { ...env.camera, fov, eye: [0, -.65, baseDistance + .17], target: [0, 0, .17] };
          }
        };
      }
    });
  }
  window.addEventListener(EVENT, event => scheduleBoard(event.detail), { signal: abort.signal });
  const frameAsset = assets.get(CATALOG.get('frame') + ':0');
  const dispose = frameAsset.dispose.bind(frameAsset);
  // The runtime owns the lifetime of decoded assets and disposes them when boot fails or the page exits.
  frameAsset.dispose = () => {
    abort.abort();
    cancelAnimationFrame(request);
    dispose();
  };
  return assets;
}
