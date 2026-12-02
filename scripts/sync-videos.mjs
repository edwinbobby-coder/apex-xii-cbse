import { CORE_VIDEO_SUBJECTS, VIDEO_LANGUAGES, searchYouTubeClasses, saveVideoCache } from '../lib/video-classes.mjs';

console.log('Syncing YouTube Class 12 video classes across subjects and 4 languages (English, Hindi, Malayalam, Tamil)...');
const allVideos = [];

for (const subj of CORE_VIDEO_SUBJECTS) {
  let countForSubj = 0;
  for (const lang of VIDEO_LANGUAGES) {
    try {
      const r = await searchYouTubeClasses({ subject: subj.name, language: lang.id, mode: 'oneshot', limit: 3 });
      if (r.items?.length) {
        allVideos.push(...r.items);
        countForSubj += r.items.length;
      } else {
        const r2 = await searchYouTubeClasses({ subject: subj.name, language: lang.id, mode: 'full', limit: 3 });
        if (r2.items?.length) {
          allVideos.push(...r2.items);
          countForSubj += r2.items.length;
        }
      }
    } catch (e) {
      console.error(`  ! ${subj.name} (${lang.id}): ${e.message}`);
    }
    await new Promise((res) => setTimeout(res, 150));
  }
  console.log(`  ✓ ${subj.name}: ${countForSubj} classes`);
}

saveVideoCache({
  lastSyncedAt: new Date().toISOString(),
  items: allVideos
});
console.log(`Done! Pre-seeded ${allVideos.length} YouTube classes across ${CORE_VIDEO_SUBJECTS.length} subjects & 4 languages.`);
