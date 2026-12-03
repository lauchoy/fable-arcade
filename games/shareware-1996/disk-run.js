import { boardSize, routes, sameCell, spriteCard } from './project.js';

const directions = {
  ArrowUp: [0, -1], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowRight: [1, 0],
};

function step(route, [x, y], [dx, dy]) {
  const cell = [x + dx, y + dy];
  const [width, height] = boardSize;
  if (cell[0] < 0 || cell[0] >= width || cell[1] < 0 || cell[1] >= height || route.walls.some(wall => sameCell(wall, cell))) return null;
  return cell;
}

export function diskRun({ s, content, message, button, sound, passed, next, selectRoute }) {
  const route = routes[s.route];
  const field = document.createElement('div');
  field.className = 'mini-game';
  field.tabIndex = 0;
  field.setAttribute('role', 'group');
  field.ariaLabel = route.name + ' game board';
  const hero = spriteCard(s.pixels, 'mini-hero');
  const readout = document.createElement('p');
  readout.className = 'run-readout';
  readout.setAttribute('aria-live', 'polite');
  const [width, height] = boardSize;
  const cells = Array.from({ length: width * height }, (_, i) => {
    const tile = document.createElement('div');
    const cell = [i % width, Math.floor(i / width)];
    tile.className = 'route-tile';
    if (route.walls.some(wall => sameCell(wall, cell))) tile.classList.add('wall');
    const disk = route.disks.findIndex(target => sameCell(target, cell));
    if (disk >= 0) {
      const token = document.createElement('span');
      token.className = 'mini-token';
      token.dataset.token = disk;
      token.textContent = disk + 1;
      tile.append(token);
    }
    field.append(tile);
    return tile;
  });
  content.append(field, readout);
  const map = document.createElement('details');
  map.className = 'run-map';
  const coordinate = ([x, y]) => 'row ' + (y + 1) + ', column ' + (x + 1);
  const summary = document.createElement('summary');
  summary.textContent = 'Read the route map';
  const mapText = document.createElement('p');
  mapText.textContent = route.disks.map((disk, i) => 'Disk ' + (i + 1) + ': ' + coordinate(disk) + '.').join(' ')
    + ' Walls: ' + route.walls.map(coordinate).join('; ') + '.';
  map.append(summary, mapText);
  content.append(map);
  const actions = document.createElement('div');
  actions.className = 'run-actions';
  const arrows = document.createElement('div');
  arrows.className = 'run-directions';
  arrows.setAttribute('role', 'group');
  arrows.ariaLabel = 'Move sprite';
  const keys = [['up', '↑'], ['left', '←'], ['down', '↓'], ['right', '→']];
  for (const [direction, icon] of keys) {
    const key = 'Arrow' + direction[0].toUpperCase() + direction.slice(1);
    const control = button(icon, () => move(key), arrows);
    control.ariaLabel = 'Move ' + direction;
    control.dataset.direction = direction;
  }
  const commands = document.createElement('div');
  commands.className = 'action-row';
  button('Restart game', () => {
    s.position = [...route.start];
    s.tokens.fill(false);
    draw();
    message('Route restarted.');
  }, commands);
  if (s.nightOpen) button(s.route ? 'Reed Bay route' : 'North Pier route', () => selectRoute(s.route ? 0 : 1), commands);
  const print = button('Go to the print shop →', next, commands);
  print.className = 'primary';
  actions.append(arrows, commands);
  content.append(actions);

  function draw(blocked = false) {
    const [x, y] = s.position;
    const count = s.tokens.filter(Boolean).length;
    cells[x + y * width].append(hero);
    field.querySelectorAll('.mini-token').forEach(token => { token.hidden = s.tokens[Number(token.dataset.token)]; });
    readout.textContent = count + ' / 3 disks · Row ' + (y + 1) + ', column ' + (x + 1)
      + (blocked ? ' · Path blocked' : '') + (s.gameWon && count < 3 ? ' · Test already passed' : '');
    print.disabled = !s.gameWon;
  }
  function move(key) {
    const position = step(route, s.position, directions[key]);
    if (!position) { draw(true); return; }
    s.position = position;
    const i = route.disks.findIndex(disk => sameCell(disk, position));
    if (i >= 0 && !s.tokens[i]) {
      s.tokens[i] = true;
      sound(440 + i * 110);
      if (s.tokens.every(Boolean)) {
        passed();
        message('All three disks found. Your sprite is ready to print.');
      } else message('Disk ' + (i + 1) + ' found.');
    }
    draw();
  }
  content.onkeydown = event => {
    if (!Object.hasOwn(directions, event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    move(event.key);
  };
  draw();
  return () => {
    const target = route.disks.find((_, i) => !s.tokens[i]);
    if (!target) return;
    const queue = [[s.position, null]];
    const seen = new Set([s.position.join()]);
    for (const [cell, first] of queue) {
      if (sameCell(cell, target)) { move(first); return; }
      for (const [key, direction] of Object.entries(directions)) {
        const next = step(route, cell, direction);
        if (!next || seen.has(next.join())) continue;
        seen.add(next.join());
        queue.push([next, first ?? key]);
      }
    }
  };
}
