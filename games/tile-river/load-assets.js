import { createAgentScene, loadAgentSceneModules } from '../../assets/67js/agent-scene.js';
import { parseGltf } from '../../assets/67js/gltf.js';
import '../../assets/67js/replace-textured-parts.js';
import { channels, INLET, normalizeSeed, OUTLET, SIZE, startBoard, traceRiver } from './board.js';

const EVENT = 'tileriver:board';
const MODELS = [
  'frame', 'boat', 'straight', 'bend', 'bridge', 'lock',
  'two-face-flat', 'two-face-turn', 'wet-line', 'wet-curve', 'bridge-water', 'vortex-kit', 'lock-open',
  'lock-approach', 'mouth-cap', 'sea-water',
];
const CORE = ['frame', 'straight', 'bend', 'wet-line', 'wet-curve'];
const assetUrl = name => new URL('./assets/' + name, import.meta.url);
const PITCH = 1.16;
const MARGIN = .7;
const TILE_TOP = .19;
const MOUTH = .555;
const AXES = [[1, 0], [0, -1], [-1, 0], [0, 1]];
const UNIT = [1, 1, 1];
const HIDDEN = [.0001, .0001, .0001];
const LINK_SCALE = [.05, .318, .022];
const VORTEX_WATER = 'Flowing Water · Vortex Core · web';
const turn = rotation => [0, 0, -Math.sin(rotation * Math.PI / 4), Math.cos(rotation * Math.PI / 4)];
const position = index => [(index % SIZE - 2) * PITCH, (2 - Math.floor(index / SIZE)) * PITCH, 0];
const slot = (index, lane) => index * 2 + lane;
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

function paint(board, available) {
  const { tiles } = board;
  const trace = traceRiver(board);
  const wet = board.wet ?? trace.wet;
  const vortexWet = wet.some(({ index }) => tiles[index].type === 'whirlpool');
  const blockedLock = trace.stop?.reason === 'lock' ? trace.stop : null;
  const last = wet.at(-1);
  const lanes = new Map(wet.map(entry => [slot(entry.index, entry.lane), entry]));
  const placements = new Map();
  const fallbackTiles = new Set();
  const place = (id, model, translation, rotation, scale = UNIT) => {
    placements.set(id, { id, parent: null, model, translation, rotation: turn(rotation), scale });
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
    const body = tileModel(tile, board.high);
    if (!available(body) || (lockApproach !== null && !available('lock-approach'))) fallbackTiles.add(index);
    pool(body, origin, lockApproach ?? tile.rotation);
    if (lockApproach !== null) pool('lock-approach', origin, lockApproach);
    const paths = channels(tile);
    for (const [port, [dx, dy]] of AXES.entries()) {
      const x = index % SIZE + dx, y = Math.floor(index / SIZE) - dy;
      if (x >= 0 && x < SIZE && y >= 0 && y < SIZE) continue;
      if ((index === INLET && port === 2) || (index === OUTLET && port === 0)) continue;
      const capped = tile.type !== 'whirlpool' && paths.some(path => path.includes(port));
      place('river-cap-' + index + '-' + port, 'mouth-cap',
        [origin[0] + dx * (MOUTH - .064), origin[1] + dy * (MOUTH - .064), .121],
        port, capped ? [1, 1, .46] : HIDDEN);
    }
    for (let lane = 0; lane < 2; lane++) {
      const key = slot(index, lane), flow = lanes.get(key);
      const ports = paths[lane];
      const bend = ports && (ports[0] + 2) % 4 !== ports[1];
      const upper = tile.type === 'bridge' && lane === 1;
      const model = upper ? 'bridge-water' : bend ? 'wet-curve' : 'wet-line';
      if (flow && tile.type !== 'whirlpool' && !available(model)) fallbackTiles.add(index);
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
  place('river-sea-water', 'sea-water', [0, 0, 0], 0, last?.index === OUTLET && last.outgoing === 0 ? UNIT : HIDDEN);
  const stopDirection = last?.outgoing ?? 0;
  const [dx, dy] = AXES[stopDirection];
  const [x, y] = position(last?.index ?? INLET);
  const upperStop = tiles[last?.index]?.type === 'bridge' && last.lane === 1;
  place('river-wet-stop', 'mouth-cap', [x + dx * (MOUTH - .039), y + dy * (MOUTH - .039), .127],
    stopDirection, last && trace.stop?.reason === 'gap' && !upperStop ? [1, 1, .63] : HIDDEN);
  const first = wet[0];
  const curvedStart = first && first.outgoing % 2;
  place('river-moored-boat', 'boat',
    first ? (curvedStart ? [-2.61, AXES[first.outgoing][1] * .068, .151] : [-2.40, 0, .151]) : [-3.15, 0, .151],
    0, [1.3, 1.3, 1.3]);
  return { placements, fallbackTiles, vortexWet };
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

function boardCamera(camera, canvas, inset) {
  if (!inset?.width || !inset.height) {
    return { ...camera, eye: [0, -.65, camera.eye[2] + .17], target: [0, 0, .17] };
  }
  const { width, height } = canvas.getBoundingClientRect();
  const gap = parseFloat(getComputedStyle(canvas.parentElement).columnGap) || 0;
  const pixelsPerUnit = (inset.width + gap) / (SIZE * PITCH);
  return {
    ...camera, projection: 'orthographic',
    orthographicHeight: width * canvas.height / (canvas.width * pixelsPerUnit),
    eye: [0, -.65, 12 + TILE_TOP], target: [0, 0, TILE_TOP],
    shift: [.5 - (inset.left + inset.width / 2) / width, (inset.top + inset.height / 2) / height - .5],
  };
}

async function streamModels(models, assets, signal) {
  const manifest = await fetch(assetUrl('manifest.json'), { signal });
  if (!manifest.ok) return;
  const data = await manifest.json();
  if (data?.version !== 1) return;
  await Promise.all(MODELS.map(async model => {
    const digest = data.models?.[model];
    if (typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) return;
    try {
      await loadAgentSceneModules({ nodes: [{ asset: { id: digest } }] });
      const integrity = 'sha256-' + btoa(String.fromCharCode(...digest.match(/../g).map(byte => parseInt(byte, 16))));
      const response = await fetch(assetUrl(model + '.glb'), { signal, integrity });
      if (!response.ok) return;
      const asset = await parseGltf(await response.arrayBuffer());
      if (signal.aborted) asset.dispose();
      else {
        models.set(model, digest);
        assets.set(digest + ':0', asset);
      }
    } catch {
      // This model keeps its SVG or procedural representation.
    }
  }));
}

function modelScene(recipe, models, assets, { placements, vortexWet }) {
  const nodes = recipe.nodes.filter(node => node.id === 'scene-player');
  const add = ({ model, ...node }) => {
    if (model === 'channel-link') nodes.push({ ...node, geometry: 'flat', material: 'blue',
      translation: [node.translation[0], node.translation[1], .145],
      scale: node.scale.map((value, axis) => value * LINK_SCALE[axis]) });
    else if (models.has(model)) nodes.push({ ...node, asset: { id: models.get(model) } });
  };
  add({ id: 'river-frame', model: 'frame', parent: null, translation: [0, 0, 0], rotation: turn(0), scale: UNIT });
  const dot = recipe.nodes.find(node => node.id === 'dot-0');
  for (let index = 0; index < SIZE ** 2; index++) {
    const [x, y] = position(index);
    const node = { id: 'river-index-' + index, parent: null, translation: [x-.416, y+.416, .186], rotation: turn(0) };
    nodes.push({ ...node, scale: dot.scale, geometry: dot.geometry, material: dot.material });
  }
  for (const placement of placements.values()) add(placement);
  const boat = recipe.nodes.find(node => node.id === 'boat');
  if (models.has('boat')) add({ ...boat, model: 'boat' });
  else {
    const children = recipe.nodes.filter(node => node.parent === 'boat');
    const { model, ...moored } = placements.get('river-moored-boat');
    nodes.push(boat, ...children, moored, ...children.map(node => ({
      ...node, id: 'river-moored-' + node.id, parent: moored.id,
    })));
  }
  const vortex = models.get('vortex-kit');
  if (vortex && !vortexWet) {
    const key = vortex + ':0';
    const kit = assets.get(key);
    assets = new Map(assets).set(key, { ...kit, parts: kit.parts.filter(part => part.material.name !== VORTEX_WATER) });
  }
  return createAgentScene({
    ...recipe, nodes,
    environment: {
      ...recipe.environment, lightDirection: [-2.9, 2.2, 5.5], keyColor: [1.09, 1.06, 1.02],
      keyIntensity: 1.72, fillIntensity: 0, ambientIntensity: .26, environmentIntensity: .23,
    },
    effects: { ...recipe.effects, exposure: .87, contrast: 1.09, vignette: 0, ambientOcclusion: .27 },
  }, {}, { assets });
}

function mountStream(env, recipe, models, assets, readBoard, fallbackBoard, signal) {
  const { renderer, canvas, scene: original } = env;
  const render = renderer.render.bind(renderer);
  const updateParts = renderer.updateParts.bind(renderer);
  const boat = env.nodes.get('boat');
  const svgFallback = document.createElement('style');
  document.head.append(svgFallback);
  signal.addEventListener('abort', () => svgFallback.remove(), { once: true });
  let mounted = new Map();
  const rejected = new Set();
  const available = model => mounted.has(model);
  let scene, rendered = original, lastBoard, mooredPosition, replacing = false, enabled = false, stopped = false;
  let boatTranslation, boatScale;
  let mountedVortexWet;

  // The runtime still owns the procedural scene and the boat's gameplay transforms.
  renderer.updateParts = (parts, options) => {
    if (replacing || rendered === original || parts !== original.parts) updateParts(parts, options);
  };

  function install(next) {
    renderer.requireShaderFeatures(next.parts);
    replacing = true;
    try {
      renderer.replaceParts(next.parts);
    } finally {
      replacing = false;
    }
    rendered = next;
  }

  function tryMount(board, candidates, base = mounted) {
    const nextModels = new Map([...base, ...candidates]);
    let paintResult;
    let next;
    try {
      paintResult = paint(board, model => nextModels.has(model));
      next = modelScene(recipe, nextModels, assets, paintResult);
      install(next);
    } catch {
      // A replacement can throw after publishing new part identities.
      if (next) install(rendered);
      return false;
    }
    scene = next;
    mounted = nextModels;
    mountedVortexWet = paintResult.vortexWet;
    return true;
  }

  renderer.render = options => {
    if (stopped || !CORE.every(model => models.has(model))) return render(options);
    const api = window.tileRiver;
    try {
      if (api && enabled && !canvas.parentElement?.hasAttribute('data-canvas-board')) {
        if (rendered !== original) install(original);
        return render(options);
      }
      const snapshot = readBoard() ?? api?.getBoard();
      const pending = [...models].filter(([model]) => !available(model) && !rejected.has(model));
      const changed = pending.length > 0 || lastBoard?.cells !== snapshot?.cells || !scene;
      let placements;
      if (changed) {
        const board = boardFromHook(snapshot) ?? fallbackBoard;
        if (pending.length && !tryMount(board, pending)) {
          const core = pending.filter(([model]) => CORE.includes(model));
          if (core.length && !tryMount(board, core)) {
            stopped = true;
            return render(options);
          }
          for (const entry of pending) {
            if (!available(entry[0]) && !tryMount(board, [entry])) rejected.add(entry[0]);
          }
        }
        let paintResult = paint(board, available);
        if (available('vortex-kit') && paintResult.vortexWet !== mountedVortexWet && !tryMount(board, [])) {
          rejected.add('vortex-kit');
          const remaining = new Map(mounted);
          remaining.delete('vortex-kit');
          if (!tryMount(board, [], remaining)) throw Error('Could not restore Tile River without the vortex kit');
          paintResult = paint(board, available);
        }
        placements = paintResult.placements;
        mooredPosition = placements.get('river-moored-boat').translation;
        lastBoard = snapshot;
        const selectors = [...paintResult.fallbackTiles].map(index => `#tiles[data-canvas-board] button[data-tile="${index}"] svg`);
        svgFallback.textContent = selectors.length ? selectors.join(',') + '{display:block;background:var(--sand)}' : '';
      }
      if (scene !== rendered) install(scene);
      const ops = [...(placements?.values() ?? [])].filter(({ model }) => available(model) || model === 'channel-link')
        .map(({ id, model, translation, rotation, scale }) => ({
          type: 'set-node', id, rotation,
          translation: available(model) ? translation : [translation[0], translation[1], .145],
          scale: available(model) ? scale : scale.map((value, axis) => value * LINK_SCALE[axis]),
        }));
      if (changed || boat.translation.some((value, axis) => value !== boatTranslation?.[axis])
          || boat.scale.some((value, axis) => value !== boatScale?.[axis])) {
        boatTranslation = [...boat.translation];
        boatScale = [...boat.scale];
        ops.push({ type: 'set-node', id: 'boat', translation: boatTranslation, scale: boatScale });
        ops.push({
          type: 'set-node', id: 'river-moored-boat',
          translation: mooredPosition,
          scale: boatScale[0] > .01 ? HIDDEN : [1.3, 1.3, 1.3],
        });
        for (let i = 0; i < ops.length; i += 256) scene.apply(ops.slice(i, i + 256), { expectedRevision: scene.revision });
        updateParts(scene.parts);
      }
      if (!enabled && api) {
        if (!canvas.parentElement?.hasAttribute('data-canvas-board')) {
          if (snapshot && 'inset' in snapshot) api.setCanvasBoard(true, { margin: MARGIN });
          else api.setCanvasBoard(true);
        }
        enabled = true;
      }
      return render({
        ...options, ...boardCamera(env.camera, canvas, api?.getBoard()?.inset),
        environment: scene.environment, effects: scene.effects, exposure: scene.effects.exposure,
      });
    } catch {
      stopped = true;
      api?.setCanvasBoard(false);
      install(original);
      return render(options);
    }
  };
}

export function loadTileRiverAssets(recipe, { id, params }) {
  if (id !== 'tile-river') return null;
  const assets = new Map(), models = new Map();
  const abort = new AbortController();
  void streamModels(models, assets, abort.signal).catch(() => {});
  const fallbackBoard = startBoard(0, normalizeSeed(Number(params.get('seed') || 2026)));
  let latest, request;
  window.addEventListener(EVENT, event => { latest = event.detail; }, { signal: abort.signal });
  window.addEventListener('pagehide', () => {
    abort.abort();
    cancelAnimationFrame(request);
  }, { once: true });
  request = requestAnimationFrame(function connect() {
    const env = window.__arcadeEnv;
    if (env?.assets === assets) {
      mountStream(env, recipe, models, assets, () => latest, fallbackBoard, abort.signal);
    } else if (!document.querySelector('#loading').textContent.includes('could not start')) {
      request = requestAnimationFrame(connect);
    }
  });
  return assets;
}
