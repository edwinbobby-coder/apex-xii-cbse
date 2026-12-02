import { syncAllOfficialCBSE } from '../lib/cbse-scraper.mjs';
import { loadCatalog } from '../lib/storage.mjs';

const existing = loadCatalog();
const existingUrls = new Set((existing.items || []).map((i) => i.paperUrl));

const fresh = await syncAllOfficialCBSE();
const anyOk = Object.values(fresh.sources || {}).some((s) => s.ok && s.count > 0);
if (!anyOk || fresh.totalCount === 0) {
  console.error('CHECK_FAILED: Could not reach official CBSE portals (check network/sandbox permissions).', JSON.stringify(fresh.sources));
  process.exit(1);
}
const newItems = (fresh.items || []).filter((i) => i.paperUrl && !existingUrls.has(i.paperUrl));

if (!newItems.length) {
  console.log(`NO_NEW_PAPERS (checked ${fresh.totalCount} official CBSE Class XII items; matches catalog synced ${existing.lastSyncedAt || 'unknown'})`);
  process.exit(0);
}

console.log(`NEW_PAPERS_FOUND: ${newItems.length}`);
for (const item of newItems.slice(0, 30)) {
  console.log(`- [Class ${item.classLevel || '12'} | ${item.category}] ${item.title} (${item.session}) -> ${item.paperUrl}`);
}
if (newItems.length > 30) {
  console.log(`...and ${newItems.length - 30} more.`);
}
