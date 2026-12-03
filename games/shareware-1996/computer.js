import { blank, installInks, materialId, readDesk, routes, spriteCard, writeDraft, writeSlot } from './project.js';
import { editor } from './editor.js';
import { deliveryApps } from './deliveries.js';
import { diskRun } from './disk-run.js';

const apps = {
  Sprite: ['01 / SPRITE EDITOR', 'Make your pilot', 'Pick an ink. Draw a sprite for your disk run. Arrow keys move; Enter or Space paints.'],
  Game: ['02 / DISK RUN', 'Test your pilot', 'Collect three disks. Use the arrow keys or the on-screen buttons. Go around the striped walls.'],
  Print: ['03 / PRINT SHOP', 'Make a proof', 'Print the same sprite you tested. The printer in the room will make your proof.'],
  Code: ['MAIL DESK / ORDER 031', 'Write a listing', 'Run a short program and send the listing to Mara in Orders.'],
  Tracker: ['MAIL DESK / ORDER 032', 'Make a tune', 'Change a note, then play your tune. You can send it to Oren even with sound off.'],
  Modem: ['MAIL DESK / ORDER 033', 'Call Reed Board', 'Find the archive disk for Jo. This board runs in the game, not on the internet.'],
  Orders: ['MAIL DESK / OPTIONAL', 'Send your work', 'Fill three orders when you want a break from your sprite.'],
};
const allPixels = Array.from({ length: 256 }, (_, i) => i);
const printerCamera = { eye: [-5.5, 4.2, 4.1], target: [-3, 1.9, 0], fov: 38 };
const monitorCamera = { eye: [0, 3.2, 5], target: [-0.8, 2.6, 0], fov: 38 };
const botSprite = [68, 69, 70, 84, 86, 100, 101, 102, 116, 118, 132, 134];
const replayThreeStarSeconds = 60;

function paper({ kind, pixels, text }) {
  const sheet = document.createElement('div');
  sheet.className = 'print-paper';
  const masthead = document.createElement('b');
  masthead.textContent = 'POSTBOX / ' + { sprite: 'SPRITE PROOF', listing: 'CODE LISTING', label: 'MAIL LABEL' }[kind];
  sheet.append(masthead);
  if (kind === 'sprite') sheet.append(spriteCard(pixels));
  else {
    const copy = document.createElement('pre');
    copy.textContent = text;
    sheet.append(copy);
  }
  return sheet;
}

export function computer(e) {
  installInks(e.scene);
  const desk = readDesk();
  const visitSlots = new Set();
  const s = e.state;
  const pixels = e.auto || e.frozen ? blank() : desk.draft ?? blank();
  const drawn = pixels.some(Boolean);
  Object.assign(s, {
    pixels, drawn, ink: 3, history: [], app: '', os: false, route: 0,
    tested: [!e.auto && drawn && desk.tested, !e.auto && drawn && desk.nightTested],
    nightOpen: !e.auto && desk.nightOpen, printed: false, spritePrinted: false, gameWon: false,
  });
  const roomCamera = e.camera;
  const room = [e.canvas, document.querySelector('.hud'), document.querySelector('.dock'), document.querySelector('.tools')];
  const result = document.querySelector('#end');
  const resultTitle = result.querySelector('h2');
  const resultScore = result.querySelector('#end-score');
  const again = document.querySelector('#again');
  const sound = document.querySelector('#sound');
  const os = document.createElement('section');
  os.className = 'os postbox';
  os.hidden = true;
  os.setAttribute('aria-label', 'Postbox computer');
  os.innerHTML = '<header class="postbox-bar"><div class="postbox-brand"><span class="postbox-logo" aria-hidden="true">▣</span><div><b>POSTBOX</b><small>SHAREWARE STUDIO / 1996</small></div></div><div class="postbox-tools"></div></header><nav aria-label="Computer programs"></nav><ol class="job-progress" aria-label="Project steps"></ol><div class="os-content"></div>';
  document.body.append(os);
  const content = os.querySelector('.os-content');
  const progress = os.querySelector('.job-progress');
  const tools = os.querySelector('.postbox-tools');
  const button = (label, run, parent = content) => e.button(label, run, parent);
  const audio = button(sound.textContent, () => { sound.click(); audio.textContent = sound.textContent; }, tools);
  button('Back to room', () => close(use), tools);
  const use = e.button('Use computer', () => open());
  const inspect = e.button('Look at printer', () => { s.lookPrinter = true; status(); });
  const receipt = e.button('Read printout', () => open('Print'));
  receipt.hidden = true;
  e.hint('Open the computer to start. Make a sprite, run it for three disks, then print your proof.');
  e.panel('<p>POSTBOX STUDIO / JOB 001</p><p>Draw it. Test it. Print it.</p>');
  const roomStatus = document.querySelector('#status');
  roomStatus.tabIndex = -1;
  let replay;

  function beginReplay() {
    replay = { started: performance.now(), marks: new Map() };
  }
  function mark(key, points) {
    if (replay && replay.finished === undefined) replay.marks.set(key, points);
    else if (!replay) e.mark(key, points);
  }
  function save() {
    return !e.auto && !e.frozen && writeDraft(s.pixels, ...s.tested, s.nightOpen);
  }
  function status() {
    const text = s.printing ? 'The printer is making your ' + (s.printKind === 'sprite' ? 'sprite proof.' : s.printKind + '.')
      : s.spritePrinted ? 'Sprite proof printed. Your project is complete.'
        : !s.drawn ? '01 / Draw a sprite.' : !s.gameWon ? '02 / Test your sprite in the disk run.' : '03 / Print your sprite.';
    if (roomStatus.textContent !== text) e.status(text);
    const current = !s.drawn ? 0 : !s.gameWon ? 1 : 2;
    const done = [s.drawn, s.gameWon, s.spritePrinted];
    progress.querySelectorAll('li').forEach((li, i) => {
      const label = (done[i] ? '✓ ' : '0' + (i + 1) + ' / ') + ['Draw', 'Test', 'Print'][i];
      if (li.textContent !== label) li.textContent = label;
      li.classList.toggle('complete-step', done[i]);
      if (i === current && !done[i]) li.setAttribute('aria-current', 'step');
      else li.removeAttribute('aria-current');
    });
  }
  function setScreen(indices) {
    for (const i of indices) {
      const value = s.pixels[i], id = 'screen-pixel-' + i;
      if (value) e.set(id, { material: materialId(value) });
      e.hide(id, !value);
    }
  }
  function resetRoute() {
    s.position = [...routes[s.route].start];
    s.tokens = [false, false, false];
    s.gameWon = s.tested[s.route];
  }
  function changed(indices = allPixels) {
    if (e.done && (!replay || replay.finished !== undefined)) beginReplay();
    s.drawn = s.pixels.some(Boolean);
    s.tested.fill(false);
    s.spritePrinted = false;
    resetRoute();
    if (s.drawn) mark('sprite', 100);
    setScreen(indices);
    status();
    save();
  }
  function setRoomInert(inert) {
    room.forEach(element => { element.inert = inert; });
  }
  function close(focus) {
    s.os = false;
    s.playMusic = false;
    os.hidden = true;
    setRoomInert(false);
    focus?.focus();
  }
  function open(app = !s.drawn ? 'Sprite' : !s.gameWon ? 'Game' : 'Print') {
    if (s.printing) return;
    s.os = true;
    s.lookPrinter = false;
    os.hidden = false;
    audio.textContent = sound.textContent;
    setRoomInert(true);
    show(app, true);
  }
  function message(text) {
    content.querySelector('.message').textContent = text;
  }
  function selectRoute(index) {
    if (e.done) {
      beginReplay();
      s.tested[index] = false;
    }
    s.route = index;
    s.spritePrinted = false;
    resetRoute();
    status();
    show('Game', true);
  }
  function passed() {
    s.gameWon = s.tested[s.route] = true;
    mark(s.route ? 'game-night' : 'game', 500);
    save();
    status();
  }
  function print(kind, text) {
    if (s.printing || (kind === 'sprite' && (!s.drawn || !s.gameWon))) return;
    s.printKind = kind;
    s.printedPixels = kind === 'sprite' ? [...s.pixels] : allPixels.map(i => i % 16 < 12 && Math.floor(i / 16) % 3 === 0 ? 1 : 0);
    s.printJob = { kind, pixels: s.printedPixels, text };
    s.printed = false;
    s.printing = true;
    s.printTime = 0;
    s.printRow = -1;
    s.lookPrinter = true;
    use.disabled = inspect.disabled = true;
    for (const i of allPixels) {
      const id = 'pixel-' + i;
      if (s.printedPixels[i]) e.set(id, { material: materialId(s.printedPixels[i]) });
      e.hide(id);
    }
    close(roomStatus);
    status();
    e.sound(140);
  }
  let botMove;
  const optional = deliveryApps({ e, s, content, button, message, print, show, mark });
  const nav = os.querySelector('nav');
  const navButtons = new Map(Object.keys(apps).map(app => [app, button(app, () => show(app, true), nav)]));
  progress.append(...Array.from({ length: 3 }, () => document.createElement('li')));
  function show(app, focus = false) {
    if (!Object.hasOwn(apps, app)) app = 'Sprite';
    s.app = app;
    content.onkeydown = null;
    content.replaceChildren();
    for (const [name, tab] of navButtons) {
      if (app === name) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
    const [tag, title, help] = apps[app];
    const label = document.createElement('div');
    label.className = 'eyebrow';
    label.textContent = tag;
    const heading = document.createElement('h2');
    heading.textContent = title;
    heading.tabIndex = -1;
    const guide = document.createElement('p');
    guide.textContent = help;
    content.append(label, heading, guide);
    if (app === 'Sprite') {
      readDesk().slots.forEach((slot, i) => { if (slot && !visitSlots.has(i)) desk.slots[i] = slot; });
      const saveSlot = index => {
        const saved = !e.auto && !e.frozen && writeSlot(index, desk.slots[index]);
        if (saved) visitSlots.delete(index);
        else visitSlots.add(index);
        return saved;
      };
      editor({ content, s, button, message, changed, saveSlot, slots: desk.slots, next: () => {
        if (s.drawn) show('Game', true);
        else message('Paint at least one cell with an ink first.');
      } });
    } else if (app === 'Game') {
      if (s.drawn) {
        heading.textContent = routes[s.route].name + ' disk run';
        botMove = diskRun({ s, content, message, button, sound: e.sound, passed, next: () => show('Print', true), selectRoute });
      } else {
        guide.textContent = 'Draw a sprite before you test the disk run.';
        button('Go to Sprite →', () => show('Sprite', true)).className = 'primary';
      }
    } else if (app === 'Print') {
      if (s.printed) {
        const sheet = paper(s.printJob);
        sheet.classList.add('last-print');
        content.append(sheet);
      }
      if (s.drawn && (s.printJob?.kind !== 'sprite' || !s.spritePrinted)) content.append(paper({ kind: 'sprite', pixels: s.pixels }));
      const actions = document.createElement('div');
      actions.className = 'action-row';
      const proof = button('Print sprite', () => print('sprite'), actions);
      proof.className = 'primary';
      proof.disabled = !s.gameWon;
      if (!s.gameWon) {
        guide.textContent = 'Draw your sprite and collect three disks to print your proof.';
        button(s.drawn ? 'Go to Game →' : 'Go to Sprite →', () => show(s.drawn ? 'Game' : 'Sprite', true), actions);
      }
      button('Print listing', () => print('listing', optional.listing()), actions);
      content.append(actions);
    } else optional[app]();
    const feedback = document.createElement('p');
    feedback.className = 'message';
    feedback.setAttribute('role', 'status');
    content.append(feedback);
    if (focus) { os.scrollTop = 0; heading.focus({ preventScroll: true }); }
  }
  function finishPrint() {
    s.printing = false;
    s.printed = true;
    use.disabled = inspect.disabled = false;
    receipt.hidden = false;
    if (s.printKind !== 'sprite') {
      mark('print-' + s.printKind, 100);
      receipt.focus();
    } else {
      s.spritePrinted = true;
      s.nightOpen = true;
      save();
      mark('sprite', 100);
      mark(s.route ? 'game-night' : 'game', 500);
      mark('print', 300);
      if (!e.done) e.finish();
      else if (replay) {
        replay.finished ??= performance.now();
        const elapsed = (replay.finished - replay.started) / 1000;
        const stars = elapsed <= replayThreeStarSeconds ? 3 : elapsed <= 2 * replayThreeStarSeconds ? 2 : 1;
        const points = [...replay.marks.values()].reduce((sum, value) => sum + value, 0);
        resultScore.textContent = stars + '/3 stars. ' + points + ' points. ' + Math.round(elapsed) + ' seconds.';
      }
      result.querySelector('.print-paper')?.remove();
      resultTitle.after(paper(s.printJob));
      resultTitle.textContent = 'Sprite shipped';
      result.querySelector('.eyebrow').textContent = 'POSTBOX / PROJECT COMPLETE';
      result.querySelector('#continue-studio').textContent = 'Back to studio';
      again.textContent = s.route ? 'Replay Reed Bay' : 'Try North Pier';
      result.hidden = e.frozen;
      if (!result.hidden) { setRoomInert(true); resultTitle.focus(); }
    }
    status();
  }
  function updatePrint(dt) {
    s.printTime += dt;
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.2 : 2;
    const row = Math.min(15, Math.floor(s.printTime / duration * 16));
    while (s.printRow < row) {
      s.printRow++;
      for (let i = s.printRow * 16; i < s.printRow * 16 + 16; i++) if (s.printedPixels[i]) e.hide('pixel-' + i, false);
    }
    e.set('print-head', { translation: [-3.4 + (Math.sin(s.printTime * 15) + 1) * 0.4, 1.99, -0.4 + row * 0.075] });
    if (s.printTime >= duration) finishPrint();
  }
  function reopen(app) {
    result.hidden = true;
    open(app);
  }
  again.onclick = () => {
    beginReplay();
    s.route = s.route ? 0 : 1;
    s.tested[s.route] = false;
    s.spritePrinted = false;
    resetRoute();
    save();
    status();
    reopen('Game');
  };
  result.querySelector('#continue-studio').onclick = () => reopen('Orders');
  os.onkeydown = event => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    close(use);
  };
  resetRoute();
  setScreen(allPixels);
  status();
  if (e.params.has('os')) open(e.params.get('app') || 'Sprite');
  let nextBot = 0;
  e.update = dt => {
    if (!s.os && result.hidden && e.pointer.clicks.some(click => click.button === 0 && e.nearest([[-0.8, 2.6, 0.6]], click, 130) === 0)) open();
    if (e.auto && !e.frozen && !e.done && e.t >= nextBot) {
      nextBot = e.t + 0.22;
      if (!s.drawn) {
        for (const index of botSprite) s.pixels[index] = s.ink;
        changed(botSprite);
        open('Game');
      } else if (!s.gameWon) botMove();
      else if (!s.printing && !s.spritePrinted) print('sprite');
    }
    if (s.printing) updatePrint(dt);
    optional.beat();
    const view = e.params.get('view');
    e.camera = s.lookPrinter || view === 'printer' ? printerCamera : ['desk', 'screen'].includes(view) ? monitorCamera : roomCamera;
  };
}
