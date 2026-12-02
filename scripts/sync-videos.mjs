import {
  CORE_VIDEO_SUBJECTS,
  CORE_VIDEO_SUBJECTS_10,
  VIDEO_LANGUAGES,
  searchYouTubeClasses,
  loadVideoCache,
  saveVideoCache
} from '../lib/video-classes.mjs';

const onlyClass = process.argv.includes('--class=10') ? '10' : process.argv.includes('--class=12') ? '12' : 'all';
const existing = loadVideoCache().items || [];
const kept = onlyClass === 'all' ? [] : existing.filter((i) => (i.classLevel || '12') !== onlyClass);
const allVideos = [...kept];

const plans = [];
if (onlyClass === 'all' || onlyClass === '12') plans.push(['12', CORE_VIDEO_SUBJECTS]);
if (onlyClass === 'all' || onlyClass === '10') plans.push(['10', CORE_VIDEO_SUBJECTS_10]);

for (const [cls, subjects] of plans) {
  console.log(`Syncing YouTube Class ${cls} video classes across ${subjects.length} subjects & 4 languages...`);
  for (const subj of subjects) {
    let countForSubj = 0;
    for (const lang of VIDEO_LANGUAGES) {
      try {
        const r = await searchYouTubeClasses({ classLevel: cls, subject: subj.name, language: lang.id, mode: 'oneshot', limit: 3 });
        if (r.items?.length) {
          allVideos.push(...r.items);
          countForSubj += r.items.length;
        } else {
          const r2 = await searchYouTubeClasses({ classLevel: cls, subject: subj.name, language: lang.id, mode: 'full', limit: 3 });
          if (r2.items?.length) {
            allVideos.push(...r2.items);
            countForSubj += r2.items.length;
          }
        }
      } catch (e) {
        console.error(`  ! Class ${cls} ${subj.name} (${lang.id}): ${e.message}`);
      }
      await new Promise((res) => setTimeout(res, 150));
    }
    console.log(`  ✓ Class ${cls} ${subj.name}: ${countForSubj} classes`);
  }
}

saveVideoCache({
  lastSyncedAt: new Date().toISOString(),
  items: allVideos
});
console.log(`Done! Total video classes cached: ${allVideos.length}.`);
