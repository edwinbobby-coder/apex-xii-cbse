import {
  VIDEO_LANGUAGES,
  searchYouTubeClasses,
  loadVideoCache,
  saveVideoCache
} from '../lib/video-classes.mjs';

const TARGETS = [
  { classLevel: '12', subject: 'Physics', topics: ['', 'Electrostatics Current Electricity', 'Optics Modern Physics', 'Magnetism EMI AC'] },
  { classLevel: '12', subject: 'Chemistry', topics: ['', 'Solutions Electrochemistry Kinetics', 'Organic Chemistry Haloalkanes Aldehydes', 'Coordination Compounds d and f Block'] },
  { classLevel: '12', subject: 'Mathematics', topics: ['', 'Continuity Differentiation Integrals', 'Differential Equations Vectors 3D', 'Matrices Determinants Probability'] },
  { classLevel: '10', subject: 'Mathematics', topics: ['', 'Quadratic Equations Triangles Trigonometry', 'Surface Areas Volumes Statistics Probability'] }
];

const MODES = ['oneshot', 'full', 'pyq', 'ncert'];

const cache = loadVideoCache();
const existing = cache.items || [];
const byId = new Map();
for (const item of existing) {
  byId.set(item.id, item);
}

console.log(`Starting deep YouTube sync for Physics, Chemistry & Maths (starting cache: ${byId.size} videos)...`);

for (const target of TARGETS) {
  let addedForTarget = 0;
  for (const lang of VIDEO_LANGUAGES) {
    // 1. Fetch all 4 lecture modes for the subject
    for (const mode of MODES) {
      try {
        const res = await searchYouTubeClasses({
          classLevel: target.classLevel,
          subject: target.subject,
          language: lang.id,
          mode,
          limit: 8
        });
        for (const item of res.items || []) {
          if (!byId.has(item.id)) {
            byId.set(item.id, item);
            addedForTarget++;
          }
        }
      } catch (err) {
        console.error(`  ! Class ${target.classLevel} ${target.subject} (${lang.id}/${mode}): ${err.message}`);
      }
      await new Promise((r) => setTimeout(r, 150));
    }

    // 2. Fetch key chapter clusters
    for (const topic of target.topics.slice(1)) {
      try {
        const res = await searchYouTubeClasses({
          classLevel: target.classLevel,
          subject: target.subject,
          language: lang.id,
          topic,
          mode: 'oneshot',
          limit: 5
        });
        for (const item of res.items || []) {
          if (!byId.has(item.id)) {
            byId.set(item.id, item);
            addedForTarget++;
          }
        }
      } catch (err) {
        console.error(`  ! Class ${target.classLevel} ${target.subject} (${lang.id}/${topic}): ${err.message}`);
      }
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  console.log(`  ✓ Class ${target.classLevel} ${target.subject}: +${addedForTarget} new classes`);
}

const merged = [...byId.values()];
saveVideoCache({
  lastSyncedAt: new Date().toISOString(),
  items: merged
});
console.log(`Done! Total video classes cached: ${merged.length}.`);
