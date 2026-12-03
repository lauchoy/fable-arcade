import { clamp, mix } from '../shared/scene-runtime.js';
import {
  DELPHI_TRAILS,
  createDelphiState,
  isPrimaryCanvasClick,
  scanMark,
  interpretTrail,
  evaluateOracleQuestion
} from './delphi-logic.js';

const ORACLE_TAB = DELPHI_TRAILS.length;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function delphi(e) {
  const s = Object.assign(e.state, createDelphiState());
  const markers = DELPHI_TRAILS.map(t => e.point(t.markNode));
  const scanBar = document.querySelector('#delphi-scans');
  const feedbackEl = document.querySelector('#delphi-feedback');
  const detailsEl = document.querySelector('#details');
  const recapEl = document.querySelector('#delphi-recap');
  const exploreBtn = document.querySelector('#explore');
  const endEl = document.querySelector('#end');
  const tabButtons = [];
  const scanButtons = [];
  let reviewButton = null;
  let scanHold = 0;
  let scanTargetY = 2.3;
  let scanCurrentY = 2.3;

  function setFeedback(text) {
    s.feedback = text;
    if (feedbackEl) feedbackEl.textContent = text;
  }

  function trailStepLabel(i) {
    if (s.trailsDone.includes(i)) return 'Complete';
    if (s.interpreted.includes(i)) return 'Ready for oracle';
    if (s.scanned.includes(i)) return 'Log finding';
    return 'Not scanned';
  }

  function updateChrome() {
    e.status(
      s.trailsDone.length + '/3 trails complete. ' +
      s.scanned.length + '/3 marks. ' +
      s.interpreted.length + '/3 findings.'
    );
    if (feedbackEl) feedbackEl.textContent = s.feedback;

    DELPHI_TRAILS.forEach((trail, i) => {
      const scanBtn = scanButtons[i];
      if (scanBtn) {
        const found = s.scanned.includes(i);
        const done = s.trailsDone.includes(i);
        scanBtn.setAttribute('aria-pressed', found ? 'true' : 'false');
        scanBtn.dataset.state = done ? 'done' : found ? 'found' : 'open';
        scanBtn.textContent = done
          ? trail.markLabel + ' (done)'
          : found
            ? trail.markLabel + ' (found)'
            : 'Scan ' + trail.markLabel.toLowerCase();
      }
      const tab = tabButtons[i];
      if (tab) {
        tab.setAttribute('aria-pressed', s.section === i ? 'true' : 'false');
        tab.dataset.active = s.section === i ? 'true' : 'false';
        const suffix = s.trailsDone.includes(i) ? ' [3/3]' : s.interpreted.includes(i) ? ' [2/3]' : s.scanned.includes(i) ? ' [1/3]' : '';
        tab.textContent = trail.sectionTitle + suffix;
      }
    });

    const oracleTab = tabButtons[ORACLE_TAB];
    if (oracleTab) {
      oracleTab.setAttribute('aria-pressed', s.section === ORACLE_TAB ? 'true' : 'false');
      oracleTab.dataset.active = s.section === ORACLE_TAB ? 'true' : 'false';
      oracleTab.textContent = 'Ask the oracle (' + s.trailsDone.length + '/3)';
    }

    if (reviewButton) reviewButton.hidden = !e.done;
  }

  function renderRecap() {
    if (!recapEl) return;
    recapEl.replaceChildren();
    const list = el('ul', 'delphi-recap-list');
    DELPHI_TRAILS.forEach((trail, i) => {
      const chosen = trail.interpretations.find(item => item.id === s.readings[i]) || trail.interpretations[0];
      const item = el('li', 'delphi-recap-item');
      item.append(
        el('strong', '', trail.sectionTitle + ' (' + trail.markLabel + ')'),
        el('span', 'delphi-recap-line', chosen.text),
        el('span', 'delphi-recap-oracle', 'Oracle: ' + trail.reply)
      );
      list.append(item);
    });
    recapEl.append(list);
  }

  function checkFinish() {
    if (s.trailsDone.length === DELPHI_TRAILS.length && !e.done) {
      renderRecap();
      e.finish();
      e.sound(660);
      setFeedback('All three trails complete. Review your findings or explore extra notes.');
      updateChrome();
      const focusTarget = document.querySelector('#again');
      if (focusTarget) focusTarget.focus();
    }
  }

  function doScan(index, focusKey) {
    const res = scanMark(s, index);
    if (!res.trail) return;
    scanTargetY = markers[index][1];
    scanHold = 0.9;
    if (res.changed) {
      e.hide(res.trail.markNode);
      e.mark(res.milestone, 50);
      e.sound(460 + index * 60);
    } else {
      e.sound(360);
    }
    showSection(index, focusKey);
  }

  function doInterpret(index, readingId, focusKey) {
    const res = interpretTrail(s, index, readingId);
    if (!res.trail) return;
    if (res.changed) {
      e.mark(res.milestone, 50);
      e.sound(540 + index * 55);
    } else if (res.switched) {
      e.sound(420);
    }
    showSection(index, focusKey);
  }

  function doAsk(rawQuestion, focusKey) {
    const res = evaluateOracleQuestion(s, rawQuestion);
    s.lastOracle = res;
    if (res.kind === 'complete' && res.milestone) {
      e.mark(res.milestone, 100);
      setFeedback(DELPHI_TRAILS[res.trailIndex].sectionTitle + ' trail complete.');
      e.sound(620 + res.trailIndex * 50);
    } else if (res.kind === 'unknown' || res.kind === 'short') {
      setFeedback('Question did not match an active trail. Try a topic or prompt.');
      e.sound(240);
    } else {
      setFeedback(res.reply);
      e.sound(440);
    }
    showSection(ORACLE_TAB, focusKey);
    checkFinish();
    return res;
  }

  function renderTrailPanel(i) {
    const trail = DELPHI_TRAILS[i];
    const scanned = s.scanned.includes(i);
    const interpreted = s.interpreted.includes(i);
    const done = s.trailsDone.includes(i);
    const wrap = el('div', 'delphi-panel');

    const head = el('div', 'delphi-panel-head');
    head.append(
      el('h3', '', trail.sectionTitle),
      el('span', 'delphi-badge', trailStepLabel(i))
    );
    wrap.append(head, el('p', 'delphi-intro', trail.intro));

    if (!scanned) {
      const prompt = el('p', 'delphi-note', 'Scan the ' + trail.markLabel.toLowerCase() + ' on the bust to reveal evidence.');
      const btn = el('button', 'delphi-primary', 'Scan ' + trail.markLabel.toLowerCase());
      btn.type = 'button';
      btn.dataset.focusKey = 'scan-panel';
      btn.onclick = () => { e.started = true; e.interactionCount++; doScan(i, 'choice-' + trail.interpretations[0].id); };
      wrap.append(prompt, btn);
      return wrap;
    }

    const obs = el('p', 'delphi-evidence', trail.scanNote);
    wrap.append(obs);

    const choices = el('div', 'delphi-choices');
    trail.interpretations.forEach(option => {
      const selected = s.readings[i] === option.id;
      const btn = el('button', selected ? 'delphi-choice active' : 'delphi-choice');
      btn.type = 'button';
      btn.dataset.focusKey = 'choice-' + option.id;
      btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
      btn.append(
        el('span', 'delphi-choice-label', option.label + (selected ? ' (selected)' : '')),
        el('span', 'delphi-choice-text', option.text)
      );
      btn.onclick = () => { e.started = true; e.interactionCount++; doInterpret(i, option.id, 'choice-' + option.id); };
      choices.append(btn);
    });
    wrap.append(choices);

    const actions = el('div', 'delphi-actions');
    if (interpreted && !done) {
      const goOracle = el('button', 'delphi-primary', 'Ask the oracle');
      goOracle.type = 'button';
      goOracle.dataset.focusKey = 'ask-oracle';
      goOracle.onclick = () => { e.started = true; e.interactionCount++; showSection(ORACLE_TAB, 'oracle-input'); };
      actions.append(goOracle);
    }

    const refOpen = s.refsOpened.includes(i);
    const refBtn = el('button', 'delphi-ref-btn', refOpen ? 'Hide reference note' : trail.referenceTitle);
    refBtn.type = 'button';
    refBtn.dataset.focusKey = 'ref-toggle';
    refBtn.setAttribute('aria-expanded', refOpen ? 'true' : 'false');
    refBtn.onclick = () => {
      e.started = true;
      e.interactionCount++;
      if (s.refsOpened.includes(i)) s.refsOpened = s.refsOpened.filter(x => x !== i);
      else s.refsOpened.push(i);
      showSection(i, 'ref-toggle');
    };
    actions.append(refBtn);
    wrap.append(actions);

    if (refOpen) {
      wrap.append(el('p', 'delphi-reference', trail.reference));
    }

    return wrap;
  }

  function renderOraclePanel() {
    const wrap = el('div', 'delphi-panel');
    const head = el('div', 'delphi-panel-head');
    head.append(
      el('h3', '', 'Ask the oracle'),
      el('span', 'delphi-badge', s.trailsDone.length + '/3 trails')
    );
    wrap.append(head);

    const tracker = el('div', 'delphi-tracker');
    DELPHI_TRAILS.forEach((trail, i) => {
      const pill = el('span', 'delphi-pill');
      pill.dataset.state = s.trailsDone.includes(i) ? 'done' : s.interpreted.includes(i) ? 'ready' : 'wait';
      pill.textContent = trail.sectionTitle + ': ' + trailStepLabel(i);
      tracker.append(pill);
    });
    wrap.append(tracker);

    const form = el('form', 'oracle');
    const input = document.createElement('input');
    input.placeholder = 'Ask about tests, models, or limits';
    input.ariaLabel = 'Your question';
    input.maxLength = 160;
    input.dataset.focusKey = 'oracle-input';
    const submit = el('button', '', 'Ask');
    submit.type = 'submit';
    form.append(input, submit);
    form.onsubmit = event => {
      event.preventDefault();
      e.started = true;
      e.interactionCount++;
      const q = input.value;
      input.value = '';
      doAsk(q, 'oracle-input');
    };
    wrap.append(form);

    const answer = el('p', 'delphi-answer');
    answer.setAttribute('aria-live', 'polite');
    if (s.lastOracle) {
      answer.dataset.kind = s.lastOracle.kind;
      answer.textContent = s.lastOracle.reply;
    } else {
      answer.textContent = 'Ask a question linked to a finding, or pick a prompt below.';
    }
    wrap.append(answer);

    const promptList = el('div', 'delphi-prompts');
    const readyTrails = DELPHI_TRAILS.map((trail, i) => ({ trail, i }))
      .filter(({ i }) => s.interpreted.includes(i) && !s.trailsDone.includes(i));
    const shownTrails = readyTrails.length ? readyTrails : DELPHI_TRAILS.map((trail, i) => ({ trail, i }));
    shownTrails.forEach(({ trail }) => {
      const promptText = trail.prompts[0];
      const chip = el('button', 'delphi-prompt', promptText);
      chip.type = 'button';
      chip.onclick = () => {
        e.started = true;
        e.interactionCount++;
        doAsk(promptText, 'oracle-input');
      };
      promptList.append(chip);
    });
    wrap.append(promptList);

    return wrap;
  }

  function showSection(i, focusKey) {
    s.section = clamp(i, 0, ORACLE_TAB);
    detailsEl.replaceChildren(s.section === ORACLE_TAB ? renderOraclePanel() : renderTrailPanel(s.section));
    updateChrome();
    if (focusKey && !e.auto) {
      const target = detailsEl.querySelector('[data-focus-key="' + focusKey + '"]');
      if (target) target.focus();
    }
  }

  DELPHI_TRAILS.forEach((trail, i) => {
    const b = e.button('Scan ' + trail.markLabel.toLowerCase(), () => doScan(i), scanBar);
    b.className = 'delphi-scan-btn';
    scanButtons.push(b);
  });

  DELPHI_TRAILS.forEach((trail, i) => {
    tabButtons.push(e.button(trail.sectionTitle, () => showSection(i)));
  });
  tabButtons.push(e.button('Ask the oracle', () => showSection(ORACLE_TAB)));
  reviewButton = e.button('View findings', () => {
    renderRecap();
    if (endEl) endEl.hidden = false;
    const focusTarget = document.querySelector('#again');
    if (focusTarget) focusTarget.focus();
  });
  reviewButton.hidden = true;

  if (exploreBtn) {
    exploreBtn.onclick = () => {
      if (endEl) endEl.hidden = true;
      showSection(s.section);
      if (reviewButton) reviewButton.focus();
    };
  }

  showSection(0);

  const scanAt = click => {
    if (!isPrimaryCanvasClick(click)) return;
    const hit = e.nearest(markers, click, Math.max(38, e.h / 14));
    if (hit >= 0) doScan(hit);
  };

  e.wheel = delta => showSection(clamp(s.section + Math.sign(delta), 0, ORACLE_TAB));

  let botAt = 0;
  e.update = dt => {
    const sweep = e.started
      ? clamp(1.1 + (1 - (e.pointer.ny + 1) / 2) * 2.3, 1.1, 3.4)
      : 2.3 + Math.sin(e.t * 0.8) * 0.9;
    if (scanHold > 0) {
      scanHold = Math.max(0, scanHold - dt);
      scanCurrentY = dt > 0 ? mix(scanCurrentY, scanTargetY, Math.min(1, dt * 12)) : scanTargetY;
    } else {
      scanCurrentY = dt > 0 ? mix(scanCurrentY, sweep, Math.min(1, dt * 10)) : sweep;
    }
    e.set('scan', { translation: [0, scanCurrentY, 0] });

    for (const c of e.pointer.clicks) {
      scanAt(c);
    }

    if (e.auto && e.t > botAt && !e.done) {
      botAt = e.t + 0.55;
      if (s.scanned.length < DELPHI_TRAILS.length) {
        const nextScan = DELPHI_TRAILS.findIndex((_, i) => !s.scanned.includes(i));
        if (nextScan >= 0) scanAt({ ...e.project(markers[nextScan]), button: 0 });
      } else if (s.interpreted.length < DELPHI_TRAILS.length) {
        const nextInterp = DELPHI_TRAILS.findIndex((_, i) => !s.interpreted.includes(i));
        if (nextInterp >= 0) doInterpret(nextInterp);
      } else {
        const nextTrail = DELPHI_TRAILS.findIndex((_, i) => !s.trailsDone.includes(i));
        if (nextTrail >= 0) {
          showSection(ORACLE_TAB);
          doAsk(DELPHI_TRAILS[nextTrail].prompts[0]);
        }
      }
    }
  };
}
