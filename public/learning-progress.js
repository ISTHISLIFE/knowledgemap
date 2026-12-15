// Contract v1. Legacy storage values stay readable in existing backups.
export const learningLevels = ['new','learning','confident','mastered'];
export const levelLabels = {new:'Not learnt',learning:'Learning',confident:'Competent',mastered:'Mastered'};
const tutorLevels = new Map([['new','not_learnt'],['learning','learning'],['confident','competent'],['mastered','mastered']]);
const roadmapLevels = new Map([...tutorLevels].map(([local,remote]) => [remote,local]));
export const toTutorLevel = value => tutorLevels.get(value);
export const fromTutorLevel = value => roadmapLevels.get(value);
export const validTutorProgress = value => value && typeof value === 'object' && !Array.isArray(value) &&
  typeof value.connectionId === 'string' && /^[a-f0-9]{64}$/.test(value.connectionId) && fromTutorLevel(value.value) !== undefined &&
  Number.isSafeInteger(value.revision) && value.revision >= 0;
