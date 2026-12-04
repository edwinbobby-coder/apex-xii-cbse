import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  ROOT_DIR,
  UPLOADS_DIR,
  ensureDirs,
  loadCatalog,
  saveCatalog,
  loadUserState,
  saveUserState,
  loadProfileByKey,
  saveProfileByKey,
  loadStreakBoard,
  upsertStreakBoardEntry,
  safeFileName
} from './lib/storage.mjs';
import { syncAllOfficialCBSE, normalizeSubject, subjectKey, inferStreams } from './lib/cbse-scraper.mjs';
import { getAlternativeMeans, searchWebPapers } from './lib/external-sources.mjs';
import {
  CORE_VIDEO_SUBJECTS,
  CORE_VIDEO_SUBJECTS_10,
  VIDEO_LANGUAGES,
  loadVideoCache,
  searchYouTubeClasses,
  upsertCachedVideos
} from './lib/video-classes.mjs';
import {
  fetchAndCacheAsset,
  getCachedAssetInfo,
  resolveSafeDownloadedFile,
  listAllOfflineBundles,
  isAllowedPublicHttpUrl
} from './lib/downloader.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const PORT = Number(process.env.PORT || 3012);
const HOST = process.env.HOST || (process.env.PORT || process.env.PUBLIC_MODE === 'true' ? '0.0.0.0' : '127.0.0.1');
const PUBLIC_MODE = process.env.PUBLIC_MODE === 'true' || Boolean(process.env.PORT);
let lastLiveSyncMs = 0;

ensureDirs();

function isLocalRequest(req) {
  if (PUBLIC_MODE) return false;
  const host = String(req.headers.host || '').split(':')[0].toLowerCase();
  return host === '127.0.0.1' || host === 'localhost';
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.pdf': 'application/pdf'
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin'
  });
  res.end(body);
}

async function readBody(req, maxBytes = 25 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error('Request payload too large');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req) {
  const buf = await readBody(req, 2 * 1024 * 1024);
  if (!buf.length) return {};
  return JSON.parse(buf.toString('utf8'));
}

function serveStatic(reqPath, res) {
  let rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
  rel = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.resolve(PUBLIC_DIR, rel);
  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return;
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(fullPath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url, `http://127.0.0.1:${PORT}`);
    const pathname = reqUrl.pathname;

    // Healthcheck for cloud hosting
    if (req.method === 'GET' && pathname === '/healthz') {
      return sendJson(res, 200, { ok: true });
    }

    // 1. Catalog API (official CBSE items; local custom papers only for localhost single-user mode)
    if (req.method === 'GET' && pathname === '/api/catalog') {
      const catalog = loadCatalog();
      const localOnly = isLocalRequest(req);
      const userState = localOnly ? loadUserState() : { customPapers: [] };
      const offlineBundles = listAllOfflineBundles();
      const cachedHashes = new Set(offlineBundles.map((b) => b.hash));

      const combinedItems = [
        ...(userState.customPapers || []),
        ...(catalog.items || [])
      ].map((item) => {
        const paperInfo = item.paperUrl && item.paperUrl.startsWith('http')
          ? getCachedAssetInfo(item.paperUrl)
          : { cached: item.paperUrl?.startsWith('/api/'), files: [] };
        const msInfo = item.markingSchemeUrl && item.markingSchemeUrl.startsWith('http')
          ? getCachedAssetInfo(item.markingSchemeUrl)
          : { cached: false, files: [] };
        return {
          ...item,
          paperCached: paperInfo.cached,
          paperLocalFiles: paperInfo.files,
          msCached: msInfo.cached,
          msLocalFiles: msInfo.files
        };
      });

      return sendJson(res, 200, {
        publicMode: !localOnly,
        lastSyncedAt: catalog.lastSyncedAt,
        sources: catalog.sources,
        totalCount: combinedItems.length,
        offlineBundlesCount: cachedHashes.size,
        items: combinedItems
      });
    }

    // 2. Sync live from official CBSE websites (cooldown 5 min in public mode)
    if (req.method === 'POST' && pathname === '/api/sync') {
      if (!isLocalRequest(req) && Date.now() - lastLiveSyncMs < 5 * 60 * 1000) {
        const catalog = loadCatalog();
        return sendJson(res, 200, {
          ok: true,
          cached: true,
          lastSyncedAt: catalog.lastSyncedAt,
          totalCount: (catalog.items || []).length,
          sources: catalog.sources
        });
      }
      const catalog = await syncAllOfficialCBSE();
      saveCatalog(catalog);
      lastLiveSyncMs = Date.now();
      return sendJson(res, 200, {
        ok: true,
        lastSyncedAt: catalog.lastSyncedAt,
        totalCount: catalog.totalCount,
        sources: catalog.sources
      });
    }

    // 3. Alternative means directory
    if (req.method === 'GET' && pathname === '/api/sources/alternative') {
      const subject = reqUrl.searchParams.get('subject') || '';
      const classLevel = reqUrl.searchParams.get('classLevel') === '10' ? '10' : '12';
      return sendJson(res, 200, { sources: getAlternativeMeans(subject, classLevel) });
    }

    // 4. Web PDF & Multi-Source Search ("various other means")
    if (req.method === 'GET' && pathname === '/api/search-web') {
      const query = reqUrl.searchParams.get('q') || '';
      const subject = reqUrl.searchParams.get('subject') || '';
      const kind = reqUrl.searchParams.get('kind') || 'all';
      const classLevel = reqUrl.searchParams.get('classLevel') === '10' ? '10' : '12';
      const result = await searchWebPapers({ query, subject, kind, classLevel });
      return sendJson(res, 200, result);
    }

    // 4b. YouTube Video Classes catalog (pre-seeded across Class 10 & 12 and 4 languages)
    if (req.method === 'GET' && pathname === '/api/videos/catalog') {
      const cache = loadVideoCache();
      return sendJson(res, 200, {
        lastSyncedAt: cache.lastSyncedAt,
        languages: VIDEO_LANGUAGES,
        subjectsByClass: {
          '12': CORE_VIDEO_SUBJECTS,
          '10': CORE_VIDEO_SUBJECTS_10
        },
        subjects: CORE_VIDEO_SUBJECTS,
        items: cache.items || []
      });
    }

    // 4c. Live YouTube Video Classes search by class, subject, language, topic & mode
    if (req.method === 'GET' && pathname === '/api/videos/search') {
      const classLevel = reqUrl.searchParams.get('classLevel') === '10' ? '10' : '12';
      const subject = reqUrl.searchParams.get('subject') || '';
      const language = reqUrl.searchParams.get('language') || 'english';
      const topic = reqUrl.searchParams.get('topic') || '';
      const mode = reqUrl.searchParams.get('mode') || 'full';
      const result = await searchYouTubeClasses({ classLevel, subject, language, topic, mode, limit: 12 });
      if (result.ok && result.items.length && !topic && subject) {
        upsertCachedVideos(classLevel, subject, language, result.items.slice(0, 6));
      }
      return sendJson(res, 200, result);
    }

    // 5. Fetch & cache any remote PDF or ZIP (auto-extracts CBSE ZIPs into Set PDFs!)
    if (req.method === 'POST' && pathname === '/api/cache-asset') {
      const body = await readJsonBody(req);
      if (!body.url) return sendJson(res, 400, { error: 'Missing url' });
      const info = await fetchAndCacheAsset(body.url);
      return sendJson(res, 200, { ok: true, ...info });
    }

    // 5b. Direct download endpoint (triggers browser file download for any PDF/ZIP)
    if (req.method === 'GET' && pathname === '/api/download') {
      const targetUrl = reqUrl.searchParams.get('url') || '';
      const requestedName = safeFileName(reqUrl.searchParams.get('name') || '');
      if (!targetUrl || !isAllowedPublicHttpUrl(targetUrl)) {
        res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Invalid or missing public URL');
        return;
      }

      const info = await fetchAndCacheAsset(targetUrl);
      if (info.files?.length === 1) {
        const f = info.files[0];
        const filePath = resolveSafeDownloadedFile(info.hash, f.relativePath.split('/'));
        if (filePath) {
          const dlName = requestedName
            ? (requestedName.toLowerCase().endsWith('.pdf') ? requestedName : `${requestedName}.pdf`)
            : path.basename(filePath);
          res.writeHead(200, {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `attachment; filename="${dlName}"`
          });
          fs.createReadStream(filePath).pipe(res);
          return;
        }
      }

      // If it was a multi-file ZIP bundle, serve the original ZIP archive directly
      const folderFiles = fs.readdirSync(info.folder);
      const zipFile = folderFiles.find((f) => f.toLowerCase().endsWith('.zip'));
      if (zipFile) {
        const dlName = requestedName
          ? (requestedName.toLowerCase().endsWith('.zip') ? requestedName : `${requestedName}.zip`)
          : zipFile;
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${dlName}"`
        });
        fs.createReadStream(path.join(info.folder, zipFile)).pipe(res);
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Downloadable file not found');
      return;
    }

    // 6. Serve cached PDFs inline (or as attachment when ?download=1)
    if (req.method === 'GET' && pathname.startsWith('/api/file/')) {
      const parts = pathname.slice('/api/file/'.length).split('/').map((s) => decodeURIComponent(s));
      const hash = parts[0];
      const rel = parts.slice(1);
      const target = resolveSafeDownloadedFile(hash, rel);
      if (!target) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Cached file not found');
        return;
      }
      const isDownload = reqUrl.searchParams.get('download') === '1';
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${isDownload ? 'attachment' : 'inline'}; filename="${path.basename(target)}"`
      });
      fs.createReadStream(target).pipe(res);
      return;
    }

    // 7. Serve uploaded local PDFs inline (or as attachment when ?download=1)
    if (req.method === 'GET' && pathname.startsWith('/api/uploads/')) {
      const fileName = path.basename(decodeURIComponent(pathname.slice('/api/uploads/'.length)));
      const target = path.resolve(UPLOADS_DIR, fileName);
      if (!target.startsWith(UPLOADS_DIR) || !fs.existsSync(target)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Uploaded file not found');
        return;
      }
      const isDownload = reqUrl.searchParams.get('download') === '1';
      res.writeHead(200, {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${isDownload ? 'attachment' : 'inline'}; filename="${fileName}"`
      });
      fs.createReadStream(target).pipe(res);
      return;
    }

    // 8. User study state (localhost only; public web visitors use private browser localStorage + Sync Key)
    if (req.method === 'GET' && pathname === '/api/user-state') {
      return sendJson(res, 200, isLocalRequest(req) ? loadUserState() : {
        profile: { name: '', school: '', boardYear: '2026-27', targetScore: '', subjectsNote: '' },
        stream: 'all',
        selectedSubjects: [],
        papers: {},
        videos: {},
        customPapers: [],
        timerLogs: []
      });
    }

    if (req.method === 'POST' && pathname === '/api/user-state/paper') {
      const body = await readJsonBody(req);
      if (!body.paperId) return sendJson(res, 400, { error: 'Missing paperId' });
      const state = loadUserState();
      const prev = state.papers[body.paperId] || {};
      state.papers[body.paperId] = {
        ...prev,
        ...body.patch,
        updatedAt: new Date().toISOString()
      };
      saveUserState(state);
      return sendJson(res, 200, { ok: true, paper: state.papers[body.paperId] });
    }

    if (req.method === 'POST' && pathname === '/api/user-state/preferences') {
      const body = await readJsonBody(req);
      const state = loadUserState();
      if (typeof body.stream === 'string') state.stream = body.stream;
      if (Array.isArray(body.selectedSubjects)) state.selectedSubjects = body.selectedSubjects;
      if (body.profile && typeof body.profile === 'object') {
        state.profile = { ...(state.profile || {}), ...body.profile };
      }
      saveUserState(state);
      return sendJson(res, 200, { ok: true, state });
    }

    // 8b. Per-student cloud/server profile save & load using a private Sync Key
    if (req.method === 'POST' && pathname === '/api/profile/save') {
      const body = await readJsonBody(req);
      const syncKey = String(body.syncKey || '').trim();
      if (syncKey.length < 6) {
        return sendJson(res, 400, { error: 'Sync key must be at least 6 characters.' });
      }
      if (!body.state || typeof body.state !== 'object') {
        return sendJson(res, 400, { error: 'Missing state payload.' });
      }
      const saved = saveProfileByKey(syncKey, body.state);
      return sendJson(res, 200, { ok: true, updatedAt: saved.updatedAt });
    }

    if (req.method === 'POST' && pathname === '/api/profile/load') {
      const body = await readJsonBody(req);
      const syncKey = String(body.syncKey || '').trim();
      if (syncKey.length < 6) {
        return sendJson(res, 400, { error: 'Sync key must be at least 6 characters.' });
      }
      const profileState = loadProfileByKey(syncKey);
      if (!profileState) {
        return sendJson(res, 404, { error: 'No saved profile found for that Sync Key.' });
      }
      return sendJson(res, 200, { ok: true, state: profileState });
    }

    if (req.method === 'POST' && pathname === '/api/user-state/timer-log') {
      const body = await readJsonBody(req);
      const state = loadUserState();
      state.timerLogs = state.timerLogs || [];
      state.timerLogs.unshift({
        paperId: body.paperId || 'custom',
        title: body.title || 'Practice Session',
        durationSec: Number(body.durationSec || 0),
        completedAt: new Date().toISOString()
      });
      state.timerLogs = state.timerLogs.slice(0, 50);
      saveUserState(state);
      return sendJson(res, 200, { ok: true, timerLogs: state.timerLogs });
    }

    // 8c. Streak Board (Leaderboard of active student streaks & XP)
    if (req.method === 'GET' && pathname === '/api/streak-board') {
      const cls = reqUrl.searchParams.get('classLevel') || 'all';
      const all = loadStreakBoard();
      const filtered = cls === '10' || cls === '12'
        ? all.filter((e) => e.classLevel === cls)
        : all;
      filtered.sort((a, b) => {
        if (b.currentStreak !== a.currentStreak) return b.currentStreak - a.currentStreak;
        if (b.xp !== a.xp) return b.xp - a.xp;
        return b.bestStreak - a.bestStreak;
      });
      return sendJson(res, 200, {
        totalContenders: all.length,
        entries: filtered
      });
    }

    if (req.method === 'POST' && pathname === '/api/streak-board/sync') {
      const body = await readJsonBody(req);
      const clientId = String(body.clientId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
      if (clientId.length < 6) {
        return sendJson(res, 400, { error: 'Invalid clientId' });
      }
      const rawName = String(body.name || '').trim().slice(0, 40);
      const name = rawName || `Contender #${clientId.slice(-4).toUpperCase()}`;

      const clampInt = (val, max) => Math.max(0, Math.min(max, Math.floor(Number(val) || 0)));
      const currentStreak = clampInt(body.currentStreak, 1000);
      const bestStreak = Math.max(currentStreak, clampInt(body.bestStreak, 1000));

      const entries = upsertStreakBoardEntry({
        clientId,
        name,
        school: String(body.school || '').trim().slice(0, 50),
        classLevel: body.classLevel === '10' ? '10' : '12',
        currentStreak,
        bestStreak,
        xp: clampInt(body.xp, 500000),
        solvedCount: clampInt(body.solvedCount, 5000),
        watchedCount: clampInt(body.watchedCount, 5000),
        activeDaysCount: clampInt(body.activeDaysCount, 2000),
        rankTitle: String(body.rankTitle || 'ROOKIE').trim().slice(0, 24)
      });

      return sendJson(res, 200, { ok: true, entries });
    }

    // 9. Import custom paper by URL (from web search, Telegram, Drive, etc.)
    if (req.method === 'POST' && pathname === '/api/custom-paper/url') {
      const body = await readJsonBody(req);
      if (!body.paperUrl || !isAllowedPublicHttpUrl(body.paperUrl)) {
        return sendJson(res, 400, { error: 'Please provide a valid public http/https URL.' });
      }
      const subject = normalizeSubject(body.subject || 'General');
      const id = `custom-${crypto.createHash('sha1').update(body.paperUrl + Date.now()).digest('hex').slice(0, 10)}`;

      let cachedInfo = null;
      if (body.downloadNow !== false) {
        try {
          cachedInfo = await fetchAndCacheAsset(body.paperUrl);
        } catch {
          // Still allow adding as external link even if immediate download fails
        }
      }

      const classLevel = body.classLevel === '10' ? '10' : '12';
      const item = {
        id,
        classLevel,
        title: String(body.title || `${subject} Custom Question Paper`).trim(),
        subject,
        subjectKey: subjectKey(subject),
        streams: inferStreams(subject, classLevel),
        category: 'CUSTOM',
        categoryLabel: body.sourceLabel || 'External / Imported Paper',
        session: String(body.session || new Date().getFullYear()),
        year: Number(body.year || new Date().getFullYear()),
        medium: 'English',
        source: body.sourceLabel || 'Imported URL',
        sourceType: 'custom_url',
        fileType: body.paperUrl.toLowerCase().endsWith('.zip') ? 'zip' : 'pdf',
        paperUrl: body.paperUrl,
        markingSchemeUrl: body.markingSchemeUrl && isAllowedPublicHttpUrl(body.markingSchemeUrl) ? body.markingSchemeUrl : null,
        modelAnswerUrl: null,
        addedAt: new Date().toISOString()
      };

      const state = loadUserState();
      state.customPapers = [item, ...(state.customPapers || [])];
      saveUserState(state);
      return sendJson(res, 200, { ok: true, item, cachedInfo });
    }

    // 10. Upload local PDF (Pre-board / Coaching / School paper) via base64 JSON
    if (req.method === 'POST' && pathname === '/api/custom-paper/upload') {
      const buf = await readBody(req, 26 * 1024 * 1024);
      const body = JSON.parse(buf.toString('utf8'));
      if (!body.fileBase64 || !body.fileName) {
        return sendJson(res, 400, { error: 'Missing PDF file data.' });
      }
      const cleanBase64 = String(body.fileBase64).replace(/^data:[^;]+;base64,/, '');
      const pdfBytes = Buffer.from(cleanBase64, 'base64');
      if (pdfBytes.slice(0, 5).toString('ascii') !== '%PDF-') {
        return sendJson(res, 400, { error: 'Only valid PDF files are supported for upload.' });
      }

      const uniqueName = `${Date.now()}_${safeFileName(body.fileName)}`;
      const finalName = uniqueName.toLowerCase().endsWith('.pdf') ? uniqueName : `${uniqueName}.pdf`;
      fs.writeFileSync(path.join(UPLOADS_DIR, finalName), pdfBytes);

      let msServeUrl = null;
      if (body.msBase64 && body.msFileName) {
        const msBytes = Buffer.from(String(body.msBase64).replace(/^data:[^;]+;base64,/, ''), 'base64');
        if (msBytes.slice(0, 5).toString('ascii') === '%PDF-') {
          const msName = `${Date.now()}_ms_${safeFileName(body.msFileName)}`;
          const finalMsName = msName.toLowerCase().endsWith('.pdf') ? msName : `${msName}.pdf`;
          fs.writeFileSync(path.join(UPLOADS_DIR, finalMsName), msBytes);
          msServeUrl = `/api/uploads/${encodeURIComponent(finalMsName)}`;
        }
      }

      const subject = normalizeSubject(body.subject || 'General');
      const classLevel = body.classLevel === '10' ? '10' : '12';
      const item = {
        id: `upload-${crypto.randomBytes(5).toString('hex')}`,
        classLevel,
        title: String(body.title || body.fileName.replace(/\.pdf$/i, '')).trim(),
        subject,
        subjectKey: subjectKey(subject),
        streams: inferStreams(subject, classLevel),
        category: 'CUSTOM',
        categoryLabel: 'My Uploaded Paper',
        session: String(body.session || 'Pre-Board / Local'),
        year: Number(body.year || new Date().getFullYear()),
        medium: 'English',
        source: 'Local Upload',
        sourceType: 'custom_upload',
        fileType: 'pdf',
        paperUrl: `/api/uploads/${encodeURIComponent(finalName)}`,
        markingSchemeUrl: msServeUrl,
        modelAnswerUrl: null,
        addedAt: new Date().toISOString()
      };

      const state = loadUserState();
      state.customPapers = [item, ...(state.customPapers || [])];
      saveUserState(state);
      return sendJson(res, 200, { ok: true, item });
    }

    if (req.method === 'DELETE' && pathname.startsWith('/api/custom-paper/')) {
      const id = decodeURIComponent(pathname.slice('/api/custom-paper/'.length));
      const state = loadUserState();
      state.customPapers = (state.customPapers || []).filter((p) => p.id !== id);
      saveUserState(state);
      return sendJson(res, 200, { ok: true });
    }

    // Static assets
    if (req.method === 'GET') {
      return serveStatic(pathname, res);
    }

    sendJson(res, 405, { error: 'Method not allowed' });
  } catch (err) {
    console.error('Server error:', err);
    sendJson(res, 500, { error: err.message || 'Internal server error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`CBSE Class 12 Papers Hub running at http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}`);
});
