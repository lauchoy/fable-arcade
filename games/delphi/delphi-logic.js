export const DELPHI_TRAILS = [
  {
    id: 'research',
    markNode: 'mark-0',
    markLabel: 'Collar mark',
    sectionTitle: 'Research',
    intro: 'We test small models. We measure errors before we change a system.',
    scanNote: 'Collar mark shows a baseline test log. Small runs caught drift early.',
    interpretations: [
      {
        id: 'small-tests',
        label: 'Log baseline finding',
        text: 'Small tests expose drift before full rollout.'
      },
      {
        id: 'error-budget',
        label: 'Alternate reading',
        text: 'An error log sets a clear budget before any system edit.'
      }
    ],
    referenceTitle: 'Reference note',
    reference: 'Each edit starts on a small test set. Teams log errors before and after every change.',
    prompts: [
      'How do small tests catch drift?',
      'Why measure errors before a change?'
    ],
    strongKeywords: ['research', 'test', 'tests', 'testing', 'drift', 'baseline', 'baselines', 'error', 'errors', 'experiment', 'experiments', 'rollout', 'budget', 'sample', 'samples'],
    supportKeywords: ['small', 'measure', 'change', 'learn', 'study'],
    reply: 'Test one small change on a fixed set. Measure the error rate, then compare.',
    recapSummary: 'Small tests expose drift early when you log errors first.'
  },
  {
    id: 'models',
    markNode: 'mark-1',
    markLabel: 'Cheek mark',
    sectionTitle: 'Models',
    intro: 'A model gives an estimate. Check the estimate against a known result.',
    scanNote: 'Cheek mark holds a score table. High confidence hid two clear misses.',
    interpretations: [
      {
        id: 'check-estimate',
        label: 'Log estimate finding',
        text: 'An estimate helps only when you check it against a known result.'
      },
      {
        id: 'confidence-gap',
        label: 'Alternate reading',
        text: 'A high confidence score can still miss rare cases.'
      }
    ],
    referenceTitle: 'Reference note',
    reference: 'Delphi pairs each model output with a known benchmark. Charts track where confidence outruns accuracy.',
    prompts: [
      'Can a confident model be wrong?',
      'How do we check an estimate?'
    ],
    strongKeywords: ['model', 'models', 'estimate', 'estimates', 'benchmark', 'benchmarks', 'confidence', 'confident', 'accuracy', 'calibrate', 'calibration', 'predict', 'prediction', 'predictions', 'ai'],
    supportKeywords: ['score', 'wrong', 'miss', 'misses', 'known', 'result', 'check'],
    reply: 'A model gives an estimate, not proof. Check every estimate against a known result.',
    recapSummary: 'Model estimates need a known benchmark, especially at high confidence.'
  },
  {
    id: 'principles',
    markNode: 'mark-2',
    markLabel: 'Brow mark',
    sectionTitle: 'Principles',
    intro: 'Keep the inputs clear. Show the limits. Let people check the result.',
    scanNote: 'Brow mark lists an audit record. Another team repeated the check.',
    interpretations: [
      {
        id: 'repeatable-check',
        label: 'Log audit finding',
        text: 'Clear inputs and stated limits let another person verify a result.'
      },
      {
        id: 'open-limits',
        label: 'Alternate reading',
        text: 'Naming where a method fails builds trust faster than hiding limits.'
      }
    ],
    referenceTitle: 'Reference note',
    reference: 'A valid report names its inputs, scope, and failure cases. Independent checks confirm each claim.',
    prompts: [
      'What evidence can another person trust?',
      'Why show the limits of a result?'
    ],
    strongKeywords: ['evidence', 'audit', 'audits', 'principle', 'principles', 'limit', 'limits', 'verify', 'verified', 'verification', 'proof', 'trust', 'repeatable', 'scope'],
    supportKeywords: ['input', 'inputs', 'clear', 'repeat', 'report', 'method', 'check', 'person', 'result'],
    reply: 'Trust a result another person can repeat. Name the inputs and state the limits.',
    recapSummary: 'Clear inputs and stated limits make evidence repeatable.'
  }
];

export function createDelphiState() {
  return {
    scanned: [],
    interpreted: [],
    trailsDone: [],
    readings: {},
    refsOpened: [],
    section: 0,
    feedback: 'Scan a glowing mark on the bust or use a scan button.',
    lastOracle: null
  };
}

export function isPrimaryCanvasClick(click) {
  return !!click && (click.button === 0 || click.button === undefined);
}

export function scanMark(state, index) {
  if (index < 0 || index >= DELPHI_TRAILS.length) return { changed: false, trail: null, milestone: null };
  const trail = DELPHI_TRAILS[index];
  state.section = index;
  if (state.scanned.includes(index)) {
    state.feedback = trail.markLabel + ' open. Review the finding below.';
    return { changed: false, trail, milestone: null };
  }
  state.scanned.push(index);
  state.feedback = 'Found ' + trail.markLabel.toLowerCase() + '. ' + trail.scanNote;
  return { changed: true, trail, milestone: 'scan-' + index };
}

export function interpretTrail(state, index, readingId) {
  if (index < 0 || index >= DELPHI_TRAILS.length) return { changed: false, switched: false, trail: null, milestone: null };
  const trail = DELPHI_TRAILS[index];
  if (!state.scanned.includes(index)) {
    state.feedback = 'Scan the ' + trail.markLabel.toLowerCase() + ' first.';
    return { changed: false, switched: false, trail, milestone: null };
  }
  const chosen = trail.interpretations.find(item => item.id === readingId) || trail.interpretations[0];
  const prev = state.readings[index];
  state.readings[index] = chosen.id;
  if (!state.interpreted.includes(index)) {
    state.interpreted.push(index);
    state.feedback = trail.sectionTitle + ' finding saved. Ask the oracle a related question.';
    return { changed: true, switched: false, trail, reading: chosen, milestone: 'interpret-' + index };
  }
  const switched = prev !== chosen.id;
  state.feedback = switched
    ? 'Updated ' + trail.sectionTitle.toLowerCase() + ' reading.'
    : trail.sectionTitle + ' finding ready for the oracle.';
  return { changed: false, switched, trail, reading: chosen, milestone: null };
}

export function matchTrailQuestion(rawQuestion, state) {
  const text = String(rawQuestion || '').trim().toLowerCase();
  if (text.length < 4) return -1;
  const words = new Set(text.split(/[^a-z0-9]+/).filter(Boolean));
  let bestIndex = -1;
  let bestScore = 0;
  for (let i = 0; i < DELPHI_TRAILS.length; i++) {
    const trail = DELPHI_TRAILS[i];
    let strongHits = 0;
    let score = 0;
    for (const kw of trail.strongKeywords) {
      if (words.has(kw)) {
        strongHits += 1;
        score += 2;
      }
    }
    if (strongHits === 0) continue;
    for (const kw of trail.supportKeywords) {
      if (words.has(kw)) score += 1;
    }
    const readyBonus = state && state.interpreted.includes(i) && !state.trailsDone.includes(i) ? 0.25 : 0;
    const total = score + readyBonus;
    if (total > bestScore) {
      bestScore = total;
      bestIndex = i;
    }
  }
  return bestIndex;
}

export function evaluateOracleQuestion(state, rawQuestion) {
  const question = String(rawQuestion || '').trim();
  if (question.length < 4) {
    return {
      ok: false,
      kind: 'short',
      trailIndex: -1,
      milestone: null,
      reply: 'Write a complete question, or choose a guided prompt below.'
    };
  }
  const trailIndex = matchTrailQuestion(question, state);
  if (trailIndex < 0) {
    return {
      ok: false,
      kind: 'unknown',
      trailIndex: -1,
      milestone: null,
      reply: 'No trail matches that question. Ask about small tests, model estimates, or audit limits.'
    };
  }
  const trail = DELPHI_TRAILS[trailIndex];
  if (!state.scanned.includes(trailIndex)) {
    return {
      ok: true,
      kind: 'needs-scan',
      trailIndex,
      milestone: null,
      reply: trail.reply + ' Scan the ' + trail.markLabel.toLowerCase() + ' first to log this trail.'
    };
  }
  if (!state.interpreted.includes(trailIndex)) {
    return {
      ok: true,
      kind: 'needs-interpret',
      trailIndex,
      milestone: null,
      reply: trail.reply + ' Log a finding under ' + trail.sectionTitle + ' to complete this trail.'
    };
  }
  if (state.trailsDone.includes(trailIndex)) {
    return {
      ok: true,
      kind: 'repeat',
      trailIndex,
      milestone: null,
      reply: trail.reply + ' You already closed this trail.'
    };
  }
  state.trailsDone.push(trailIndex);
  return {
    ok: true,
    kind: 'complete',
    trailIndex,
    milestone: 'trail-' + trailIndex,
    reply: trail.reply
  };
}
