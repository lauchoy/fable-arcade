export const size = 16;
export const blank = () => Array(size * size).fill(0);
export const palette = [
  ['Deep Ink', '#162b2d'], ['Paper', '#f2e9ca'], ['Coral', '#d86c4c'], ['Gold', '#d4a64c'],
  ['Pine', '#517e6a'], ['Lake', '#4b7c9b'], ['Orchid', '#a56f90'], ['Bark', '#8b7e60'],
  ['Spruce', '#334e45'], ['Sand', '#dfc6a0'], ['Brick', '#a53e35'], ['Olive', '#958847'],
  ['Mint', '#6d9e82'], ['Mist', '#759cad'], ['Plum', '#735878'], ['Stone', '#bbb8a1'],
];
export const inkName = value => palette[value - 1]?.[0] ?? 'Empty';
export const inkColour = value => palette[value - 1]?.[1] ?? 'transparent';
export const materialId = value => 'postbox-ink-' + value;

function linearChannel(channel) {
  const v = parseInt(channel, 16) / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

export function installInks(scene) {
  scene.apply(palette.map(([, hex], i) => ({
    type: 'add-material',
    material: { id: materialId(i + 1), tag: 'surface', color: hex.slice(1).match(/../g).map(linearChannel), roughness: 0.85 },
  })), { expectedRevision: scene.revision });
}

export function spriteCard(pixels, className = '') {
  const card = document.createElement('div');
  card.className = 'project-sprite ' + className;
  card.setAttribute('aria-hidden', 'true');
  for (const value of pixels) {
    const dot = document.createElement('span');
    if (value) dot.style.backgroundColor = inkColour(value);
    card.append(dot);
  }
  return card;
}

export function encode(pixels) {
  return JSON.stringify({ format: 'postbox-sprite', version: 1, pixels });
}

export function decode(text) {
  try {
    const { format, version, pixels } = JSON.parse(text);
    if (format !== 'postbox-sprite' || version !== 1 || !Array.isArray(pixels) || pixels.length !== size * size
        || !pixels.every(value => Number.isInteger(value) && value >= 0 && value <= palette.length)) return null;
    return pixels;
  } catch { return null; }
}

const legacyKey = 'shareware-1996:project-v1';
const draftKey = 'shareware-1996:draft-v1';
const slotKey = index => 'shareware-1996:slot-v1:' + index;

export function readDesk() {
  try {
    const legacy = JSON.parse(localStorage.getItem(legacyKey)) ?? {};
    const data = JSON.parse(localStorage.getItem(draftKey)) ?? legacy;
    return {
      draft: typeof data.draft === 'string' ? decode(data.draft) : null,
      slots: [0, 1].map(i => decode(localStorage.getItem(slotKey(i)) ?? legacy.slots?.[i])),
      tested: data.tested === true, nightTested: data.nightTested === true, nightOpen: data.nightOpen === true,
    };
  } catch {
    return { draft: null, slots: [null, null], tested: false, nightTested: false, nightOpen: false };
  }
}

export function writeDraft(pixels, tested, nightTested, nightOpen) {
  try {
    localStorage.setItem(draftKey, JSON.stringify({
      draft: encode(pixels), tested, nightTested, nightOpen,
    }));
    return true;
  } catch { return false; }
}

export function writeSlot(index, pixels) {
  try {
    localStorage.setItem(slotKey(index), encode(pixels));
    return true;
  } catch { return false; }
}

export const routes = [
  { name: 'Reed Bay', start: [0, 2], disks: [[1, 2], [3, 1], [6, 3]], walls: [[2, 2], [4, 2], [5, 2]] },
  { name: 'North Pier', start: [0, 4], disks: [[0, 0], [4, 4], [6, 0]], walls: [[1, 3], [1, 2], [1, 1], [3, 0], [3, 1], [3, 2], [5, 3], [5, 4]] },
];
export const boardSize = [7, 5];
export const sameCell = (a, b) => a[0] === b[0] && a[1] === b[1];
