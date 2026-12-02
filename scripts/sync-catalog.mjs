import { syncAllOfficialCBSE } from '../lib/cbse-scraper.mjs';
import { saveCatalog } from '../lib/storage.mjs';

console.log('Syncing official CBSE Class XII papers, marking schemes, question banks & topper scripts...');
const catalog = await syncAllOfficialCBSE();
saveCatalog(catalog);
console.log(`Done! Synced ${catalog.totalCount} official items.`);
console.log('Source breakdown:', JSON.stringify(catalog.sources, null, 2));
