import { blank, decode, encode, inkColour, inkName, palette, size } from './project.js';

export function editor({ content, s, button, message, changed, saveSlot, slots, next }) {
  const layout = document.createElement('div');
  layout.className = 'editor-layout';
  layout.innerHTML = '<div class="editor-art"><div class="pixel-grid" role="group" aria-label="Sprite drawing grid"></div></div><div class="editor-tools"><p class="eyebrow">INK / 16 COLOURS</p><div class="palette" role="group" aria-label="Ink colours"></div><p class="ink-name"></p><div class="editor-actions"></div></div>';
  content.append(layout);
  const grid = layout.querySelector('.pixel-grid');
  const swatches = layout.querySelector('.palette');
  const ink = layout.querySelector('.ink-name');
  const actions = layout.querySelector('.editor-actions');
  const paintButtons = [];
  let focused = 0, stroke = null;

  function select(value) {
    s.ink = value;
    paintButtons.forEach((swatch, index) => swatch.setAttribute('aria-pressed', index === value - 1));
    eraser.setAttribute('aria-pressed', value === 0);
    ink.textContent = value ? 'Selected: ' + inkName(value) : 'Selected: Eraser';
  }
  palette.forEach(([name, colour], i) => {
    const swatch = button('', () => select(i + 1), swatches);
    swatch.style.setProperty('--ink', colour);
    swatch.ariaLabel = name;
    swatch.title = name;
    paintButtons.push(swatch);
  });
  const eraser = button('Eraser', () => select(0), actions);
  const undo = button('Undo', () => {
    if (!s.history.length) return;
    s.pixels = s.history.pop();
    redraw();
    changed();
    message('Last edit undone.');
  }, actions);
  button('Clear art', () => {
    if (s.drawn) replace(blank(), 'Art cleared. Use Undo to get it back.');
  }, actions);
  select(s.ink);

  const cells = s.pixels.map((_, index) => {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.dataset.pixel = index;
    cell.tabIndex = index === 0 ? 0 : -1;
    cell.onclick = event => { if (event.detail === 0) paint([index]); };
    cell.onfocus = () => {
      if (focused !== index) {
        cells[focused].tabIndex = -1;
        cell.tabIndex = 0;
        focused = index;
      }
    };
    grid.append(cell);
    return cell;
  });
  function cellInk(index) {
    const value = s.pixels[index];
    cells[index].style.backgroundColor = inkColour(value);
    cells[index].ariaLabel = 'Row ' + (Math.floor(index / size) + 1) + ', column ' + (index % size + 1) + ': ' + inkName(value);
  }
  function redraw() {
    cells.forEach((_, index) => cellInk(index));
    undo.disabled = !s.history.length;
  }
  function remember() {
    s.history.push([...s.pixels]);
    if (s.history.length > 64) s.history.shift();
    undo.disabled = false;
  }
  function replace(pixels, feedback) {
    remember();
    s.pixels = [...pixels];
    redraw();
    changed();
    message(feedback);
  }
  function paint(indices, drag) {
    const updated = indices.filter(index => s.pixels[index] !== s.ink);
    if (!updated.length) return;
    if (!drag || !drag.edited) remember();
    if (drag) drag.edited = true;
    for (const index of updated) {
      s.pixels[index] = s.ink;
      cellInk(index);
    }
    changed(updated);
  }

  function pointAt(event) {
    const bounds = grid.getBoundingClientRect();
    const x = Math.floor((event.clientX - bounds.left) / bounds.width * size);
    const y = Math.floor((event.clientY - bounds.top) / bounds.height * size);
    return x >= 0 && x < size && y >= 0 && y < size ? [x, y] : null;
  }
  function drawTo(point) {
    let [x, y] = stroke.last ?? point;
    const dx = Math.abs(point[0] - x), dy = -Math.abs(point[1] - y);
    const sx = x < point[0] ? 1 : -1, sy = y < point[1] ? 1 : -1;
    let error = dx + dy;
    const line = [];
    while (true) {
      line.push(x + y * size);
      if (x === point[0] && y === point[1]) break;
      const doubled = error * 2;
      if (doubled >= dy) { error += dy; x += sx; }
      if (doubled <= dx) { error += dx; y += sy; }
    }
    paint(line, stroke);
    stroke.last = point;
  }
  grid.onpointerdown = event => {
    if (stroke || !event.isPrimary || event.button !== 0) return;
    const point = pointAt(event);
    if (!point) return;
    event.preventDefault();
    grid.setPointerCapture(event.pointerId);
    stroke = { id: event.pointerId, last: null, edited: false };
    if (event.pointerType === 'mouse') cells[point[0] + point[1] * size].focus({ preventScroll: true });
    drawTo(point);
  };
  grid.onpointermove = event => {
    if (stroke?.id !== event.pointerId) return;
    const point = pointAt(event);
    if (point) drawTo(point);
    else stroke.last = null;
  };
  grid.onpointerup = grid.onpointercancel = grid.onlostpointercapture = event => {
    if (stroke?.id === event.pointerId) stroke = null;
  };
  grid.onkeydown = event => {
    const offset = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!offset) return;
    event.preventDefault();
    event.stopPropagation();
    const x = Math.min(size - 1, Math.max(0, focused % size + offset[0]));
    const y = Math.min(size - 1, Math.max(0, Math.floor(focused / size) + offset[1]));
    cells[x + y * size].focus();
  };
  layout.onkeydown = event => {
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      undo.click();
    }
  };
  redraw();
  button('Test this sprite →', next, actions).className = 'primary editor-next';

  const disks = document.createElement('details');
  disks.className = 'disk-tools';
  disks.innerHTML = '<summary>Draft, save slots &amp; files</summary><p>Drafts and slots stay in this browser. Export a copy before you move to another device.</p>';
  content.append(disks);
  slots.forEach((_, i) => {
    const row = document.createElement('div');
    row.className = 'disk-row';
    const name = document.createElement('span');
    const label = () => { name.textContent = 'Slot ' + (i + 1) + (slots[i] ? ' · Saved' : ' · Empty'); };
    label();
    row.append(name);
    const load = button('Load slot ' + (i + 1), () => replace(slots[i], 'Slot ' + (i + 1) + ' loaded.'), row);
    load.disabled = !slots[i];
    button('Save slot ' + (i + 1), () => {
      slots[i] = [...s.pixels];
      load.disabled = false;
      label();
      message(saveSlot(i) ? 'Slot ' + (i + 1) + ' saved.' : 'Saved for this visit only. Export a copy to keep it.');
    }, row);
    disks.append(row);
  });
  const files = document.createElement('div');
  files.className = 'action-row';
  button('Export sprite', () => {
    const url = URL.createObjectURL(new Blob([encode(s.pixels)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'postbox-sprite.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    message('Sprite file exported.');
  }, files);
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.ariaLabel = 'Import sprite file';
  input.hidden = true;
  input.onchange = async () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    const pixels = file.size < 4096 ? decode(await file.text().catch(() => '')) : null;
    if (!disks.isConnected) return;
    if (pixels) replace(pixels, 'Sprite imported. Use Undo to get your old art back.');
    else message('This is not a Postbox sprite file. Your draft did not change.');
  };
  button('Import sprite', () => input.click(), files);
  disks.append(files, input);
}
