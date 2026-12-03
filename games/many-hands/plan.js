export const HELPERS = ['Odo', 'Lio', 'Rue', 'Pim', 'Nell', 'Bram', 'Tova', 'Sami'];

export const CHAPTERS = ['The plan', 'The parts', 'The case', 'The fit'];

// `helper` is the scene slot and the saved milestone key (`job-<helper>`).
export const JOBS = [
  { id: 'draw', helper: 3, chapter: 0, needs: [], name: 'Draw the plan', work: 'Pim draws the plan.', deliver: 'Pim pins the plan to the box.' },
  { id: 'read', helper: 6, chapter: 0, needs: ['draw'], name: 'Read the plan', work: 'Tova reads the plan aloud.', deliver: 'Tova marks each part on the box.' },
  { id: 'screws', helper: 5, chapter: 1, needs: ['read'], name: 'Sort the screws', work: 'Bram sorts the screws.', deliver: 'Bram brings the screws to the box.' },
  { id: 'comb', helper: 1, chapter: 1, needs: ['read'], name: 'Tune the comb', work: 'Lio tunes the steel comb.', deliver: 'Lio sets the comb in the box.' },
  { id: 'case', helper: 4, chapter: 2, needs: ['read'], name: 'Paint the case', work: 'Nell paints the case.', deliver: 'Nell fixes the painted panel.' },
  { id: 'spring', helper: 0, chapter: 2, needs: ['read'], name: 'Wind the spring', work: 'Odo winds the spring.', deliver: 'Odo sets the spring in the box.' },
  { id: 'drum', helper: 2, chapter: 3, needs: ['screws', 'comb', 'case', 'spring'], name: 'Fit the drum', work: 'Rue fits the pin drum.', deliver: 'Rue turns the drum once.' },
  { id: 'lid', helper: 7, chapter: 3, needs: ['screws', 'comb', 'case', 'spring'], name: 'Fit the last part', work: 'Sami fits the lid.', deliver: 'Sami closes the lid.' },
];

export const BEATS = { walk: 0.9, work: 2.2, deliver: 3, back: 3.8 };
export const BEAT_ENDS = [BEATS.walk, BEATS.work, BEATS.deliver, BEATS.back];

const byId = new Map(JOBS.map(job => [job.id, job]));

export function missing(job, done) {
  return job.needs.filter(id => !done.has(id)).map(id => byId.get(id).name);
}

export function canStart(job, done, freePlay = false) {
  return freePlay || missing(job, done).length === 0;
}

export function waitText(job, done) {
  const names = missing(job, done);
  if (!names.length) return '';
  return names.length === 1 ? `Waits for ${names[0]}` : `Waits for ${names.length} jobs`;
}

export function firstText(job, done) {
  const names = missing(job, done);
  return names.length === 1 ? `First: ${names[0]}.` : `First finish ${names.length} jobs.`;
}

export function nextJob(started, done, freePlay = false) {
  return JOBS.find(job => !started.has(job.id) && canStart(job, done, freePlay)) || null;
}

export function chapterWait(chapter, done) {
  const needs = new Set(JOBS.filter(job => job.chapter === chapter).flatMap(job => job.needs)
    .filter(id => byId.get(id).chapter !== chapter && !done.has(id)));
  if (!needs.size) return '';
  const chapters = new Set([...needs].map(id => byId.get(id).chapter));
  return 'Waits for ' + [...chapters].map(i => CHAPTERS[i]).join(' and ').replace(/The /g, 'the ');
}

export function beatAt(time) {
  const index = BEAT_ENDS.findIndex(end => time < end);
  return index < 0 ? BEAT_ENDS.length : index;
}

export function nextBeatTime(time) {
  return BEAT_ENDS.find(end => end > time + 1e-6) ?? BEATS.back;
}
