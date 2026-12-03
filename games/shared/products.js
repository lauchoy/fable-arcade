import { clamp, mix, quat } from './scene-runtime.js';

export function delphi(e) {
  const s = e.state; s.scanned = []; s.questions = []; s.section = 0;
  const sections = [
    ['Research', 'We test small models. We measure errors before we change a system.'],
    ['Models', 'A model gives an estimate. Check the estimate against a known result.'],
    ['Principles', 'Keep the inputs clear. Show the limits. Let people check the result.'],
    ['Ask the oracle', 'Ask a question about learning, models, or evidence.'],
  ];
  const markers = [0, 1, 2].map(i => e.point('mark-' + i));
  const scan = i => {
    if (i < 0) return;
    if (s.scanned.includes(i)) return;
    s.scanned.push(i); e.hide('mark-' + i); e.mark('scan-' + i); s.scanY = markers[i][1];
  };
  const scanAt = click => scan(e.nearest(markers, click, Math.max(30, e.h / 18)));
  const showSection = i => {
    s.section = i;
    e.panel('<h3>' + sections[i][0] + '</h3><p>' + sections[i][1] + '</p>');
    if (i === 3) {
      const form = document.createElement('form'); form.className = 'oracle';
      const input = document.createElement('input'); input.placeholder = 'What should I test?'; input.ariaLabel = 'Your question'; input.maxLength = 160;
      const b = document.createElement('button'); b.textContent = 'Ask'; b.type = 'submit';
      const answer = document.createElement('p'); answer.setAttribute('aria-live', 'polite');
      form.append(input, b); document.querySelector('#details').append(form, answer);
      form.onsubmit = event => { event.preventDefault(); ask(input.value, answer); input.value = ''; };
    }
  };
  function ask(question, output) {
    question = question.trim();
    if (question.length < 4) { if (output) output.textContent = 'Write a complete question.'; return; }
    const key = question.toLowerCase();
    if (!s.questions.includes(key)) { s.questions.push(key); e.mark('question-' + s.questions.length); }
    const reply = /learn|study/.test(key) ? 'Test one idea. Check the result. Repeat the test.'
      : /model|ai/.test(key) ? 'A model can be wrong. Check it with evidence.'
      : /trust|evidence/.test(key) ? 'Use a result that another person can check.'
      : 'Name the problem. Test the smallest useful change.';
    if (output) output.textContent = reply;
    e.sound(520);
  }
  sections.forEach(([title], i) => e.button(title, () => showSection(i)));
  showSection(0);
  e.wheel = delta => showSection(clamp(s.section + Math.sign(delta), 0, 3));
  let botAt = 0;
  e.update = dt => {
    const sweep = e.started ? clamp(1.1 + (1 - (e.pointer.ny + 1) / 2) * 2.3, 1.1, 3.4) : 2.3 + Math.sin(e.t * 0.8) * 0.9;
    e.set('scan', { translation: [0, s.scanY ?? sweep, 0] });
    for (const c of e.pointer.clicks) {
      scanAt(c);
    }
    if (e.auto && e.t > botAt && !e.done) {
      botAt = e.t + 0.65;
      if (s.scanned.length < 3) {
        scanAt(e.project(markers[s.scanned.length]));
      } else {
        showSection(3);
        const qs = ['How do I learn?', 'Can a model be wrong?', 'What evidence can I trust?'];
        ask(qs[s.questions.length] || qs[0], document.querySelector('#details p:last-child'));
      }
    }
    e.status(s.scanned.length + '/3 scan marks. ' + Math.min(s.questions.length, 3) + '/3 questions.');
    if (s.scanned.length === 3 && s.questions.length >= 3) e.finish();
    if (dt > 0) s.scanY = undefined;
  };
}

function productViews(e, target, radius) {
  let yaw = 0, view = clamp(Math.trunc(Number(e.params.get('view')) || 1), 1, 4);
  const presets = [[1, 0.55, 1.2], [0.02, 1.8, 0.02], [0.05, 0.2, 1.7], [0.7, 0.3, 0.7]];
  const change = v => { view = v; yaw = 0; };
  [1, 2, 3, 4].forEach(v => e.button('View ' + v, () => change(v)));
  return () => {
    for (let i = 1; i <= 4; i++) if (e.pressed.has('Digit' + i)) change(i);
    if (e.pointer.down) yaw += e.pointer.dx * 0.005;
    const p = presets[view - 1], r = view === 4 ? radius * 0.6 : radius;
    e.camera = { eye: [target[0] + (p[0] * Math.cos(yaw) + p[2] * Math.sin(yaw)) * r,
      target[1] + p[1] * r, target[2] + (p[2] * Math.cos(yaw) - p[0] * Math.sin(yaw)) * r], target, fov: 38 };
  };
}
