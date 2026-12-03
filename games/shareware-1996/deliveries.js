const orders = [
  { id: '031', to: 'Mara / Reed Bay', request: 'A short program listing', item: 'listing' },
  { id: '032', to: 'Oren / North Pier', request: 'A Tracker tune', item: 'tune' },
  { id: '033', to: 'Jo / Reed Board', request: 'The disk from the board archive', item: 'archive' },
];
const samples = [
  'PRINT HELLO\nTONE 660', 'CLS\nRECT 20 20 80 60', 'PRINT THREE NOTES\nTONE 220\nTONE 330\nTONE 440',
];

export function deliveryApps({ e, s, content, button, message, print, show, mark }) {
  let program = 'CLS\nPRINT HELLO FROM POSTBOX\nRECT 30 30 100 40\nTONE 440';
  let editedTune = false, connected = false;
  const parcels = new Map(), sent = new Set();
  s.notes = Array.from({ length: 4 }, (_, row) => Array.from({ length: 16 }, (_, i) => i % (row + 2) === 0));

  function code() {
    const textarea = document.createElement('textarea');
    textarea.ariaLabel = 'Program';
    textarea.value = program;
    textarea.maxLength = 4096;
    textarea.oninput = () => { program = textarea.value; parcels.delete('listing'); };
    const output = document.createElement('pre');
    output.setAttribute('aria-live', 'polite');
    const draw = document.createElement('canvas');
    draw.width = 300;
    draw.height = 100;
    draw.ariaLabel = 'Program picture';
    const preview = document.createElement('div');
    preview.className = 'code-preview';
    preview.append(output, draw);
    content.append(textarea, preview);
    button('Run', () => {
      output.textContent = '';
      const ctx = draw.getContext('2d');
      const cls = () => { ctx.fillStyle = '#162b2d'; ctx.fillRect(0, 0, draw.width, draw.height); output.textContent = ''; };
      cls();
      parcels.delete('listing');
      const lines = program.split('\n').slice(0, 100);
      let work = false;
      for (const [i, raw] of lines.entries()) {
        const line = raw.trim();
        let match;
        if (!line) continue;
        if (/^CLS$/i.test(line)) { cls(); continue; }
        if ((match = /^PRINT (.{1,160})$/i.exec(line))) output.textContent += match[1] + '\n';
        else if ((match = /^TONE (\d{2,4})$/i.exec(line))) e.sound(Math.min(4000, Math.max(20, Number(match[1]))));
        else if ((match = /^RECT (\d{1,4}) (\d{1,4}) (\d{1,4}) (\d{1,4})$/i.exec(line))) {
          ctx.fillStyle = '#d86c4c';
          ctx.fillRect(...match.slice(1).map(Number));
        } else {
          output.textContent += 'Line ' + (i + 1) + ': Use PRINT, RECT, CLS, or TONE.';
          message('Fix the program before you send it.');
          return;
        }
        work = true;
      }
      if (work) {
        parcels.set('listing', program);
        message('The program ran. Its listing is ready for Mara in Orders.');
      } else message('Add a PRINT, RECT, or TONE line first.');
    });
    samples.forEach((sample, i) => button('Sample ' + (i + 1), () => {
      textarea.value = program = sample;
      parcels.delete('listing');
    }));
  }

  function tracker() {
    const tracks = document.createElement('div');
    tracks.className = 'tracks';
    s.notes.forEach((track, row) => {
      const line = document.createElement('div');
      line.className = 'track';
      track.forEach((value, step) => {
        const note = button(value ? '●' : '·', () => {
          track[step] = !track[step];
          note.textContent = track[step] ? '●' : '·';
          note.setAttribute('aria-pressed', track[step]);
          editedTune = true;
          parcels.delete('tune');
        }, line);
        note.ariaLabel = 'Track ' + (row + 1) + ' step ' + (step + 1);
        note.setAttribute('aria-pressed', value);
        note.dataset.beat = step;
      });
      tracks.append(line);
    });
    content.append(tracks);
    const play = button('Play or stop', () => {
      s.playMusic = !s.playMusic;
      play.setAttribute('aria-pressed', s.playMusic);
      if (s.playMusic && editedTune && s.notes.some(row => row.some(Boolean))) {
        parcels.set('tune', s.notes.map(row => [...row]));
        message('Tune ready for Oren in Orders.');
      } else message(s.playMusic ? 'Tune playing. Change a note to make it yours.' : 'Tune stopped.');
    });
    play.setAttribute('aria-pressed', s.playMusic);
  }

  function modem() {
    button('Dial', () => {
      connected = true;
      [320, 600, 1200, 900, 1800].forEach((freq, i) => Arcade.sound.tone({ freq, dur: 0.15, delay: i * 0.15, gain: 0.03 }));
      message('Connected to Reed Board. Enter READ, FILES, or NORTH.');
    });
    const form = document.createElement('form');
    form.className = 'action-row';
    const input = document.createElement('input');
    input.ariaLabel = 'Board command';
    input.maxLength = 20;
    form.append(input);
    const send = () => {
      if (!connected) { message('Dial Reed Board first.'); return; }
      switch (input.value.trim().toUpperCase()) {
        case 'READ': message('Mara: Test your sprite. Jo: Find our missing disk in the NORTH archive.'); break;
        case 'FILES': message('Available files: SPRITES.PBX, NOTES.TXT, DEMO.PBX.'); break;
        case 'NORTH': parcels.set('archive', 'DEMO.PBX'); message('You found DEMO.PBX. Take it to Jo in Orders.'); break;
        default: message('Commands: READ, FILES, NORTH.');
      }
    };
    form.onsubmit = event => { event.preventDefault(); send(); };
    button('Send command', send, form);
    content.append(form);
  }

  function orderList() {
    for (const order of orders) {
      const row = document.createElement('div');
      row.className = 'order-row';
      const title = document.createElement('strong');
      title.textContent = order.id + ' / ' + order.to;
      const state = document.createElement('span');
      const ready = parcels.has(order.item), delivered = sent.has(order.item);
      state.textContent = delivered ? 'Sent' : ready ? 'Ready to send' : order.request;
      row.append(title, state);
      const ship = button(delivered ? 'Sent' : 'Send order ' + order.id, () => {
        sent.add(order.item);
        mark('order-' + order.id, 100);
        show('Orders');
        message('Order ' + order.id + ' sent. ' + sent.size + ' of 3 sent.');
        content.querySelector('h2').focus();
      }, row);
      ship.disabled = delivered || !ready;
      content.append(row);
    }
    button('Print label', () => print('label', orders.find(order => !sent.has(order.item))?.to ?? 'POSTBOX / ARCHIVE'));
  }

  function beat() {
    if (!s.playMusic) return;
    const tick = Math.floor(e.t * 4);
    if (tick === s.beat) return;
    s.beat = tick;
    const step = tick % 16;
    s.notes.forEach((track, row) => {
      if (track[step]) Arcade.sound.tone({ freq: [220, 277, 330, 110][row], type: 'triangle', dur: 0.18, gain: 0.03 });
    });
    if (s.os && s.app === 'Tracker') {
      content.querySelectorAll('.track button').forEach(note => note.classList.toggle('current-beat', Number(note.dataset.beat) === step));
    }
  }

  return { Code: code, Tracker: tracker, Modem: modem, Orders: orderList, listing: () => program, beat };
}
