import path from 'node:path';
import https from 'node:https';
import { DATA_DIR, ensureDirs, readJson, writeJson } from './storage.mjs';

export const VIDEO_CACHE_PATH = path.join(DATA_DIR, 'videos-cache.json');

export const VIDEO_LANGUAGES = [
  { id: 'english', label: 'English', queryTag: 'in English' },
  { id: 'hindi', label: 'Hindi', queryTag: 'in Hindi' },
  { id: 'malayalam', label: 'Malayalam', queryTag: 'in Malayalam' },
  { id: 'tamil', label: 'Tamil', queryTag: 'in Tamil' }
];

export const CORE_VIDEO_SUBJECTS = [
  { name: 'Physics', stream: 'pcm' },
  { name: 'Chemistry', stream: 'pcm' },
  { name: 'Mathematics', stream: 'pcm' },
  { name: 'Applied Mathematics', stream: 'commerce' },
  { name: 'Biology', stream: 'pcb' },
  { name: 'Computer Science', stream: 'pcm' },
  { name: 'Informatics Practices', stream: 'commerce' },
  { name: 'Accountancy', stream: 'commerce' },
  { name: 'Business Studies', stream: 'commerce' },
  { name: 'Economics', stream: 'commerce' },
  { name: 'English Core', stream: 'all' },
  { name: 'Hindi Core', stream: 'humanities' },
  { name: 'History', stream: 'humanities' },
  { name: 'Political Science', stream: 'humanities' },
  { name: 'Geography', stream: 'humanities' },
  { name: 'Psychology', stream: 'humanities' },
  { name: 'Sociology', stream: 'humanities' },
  { name: 'Physical Education', stream: 'all' },
  { name: 'Entrepreneurship', stream: 'commerce' },
  { name: 'Legal Studies', stream: 'humanities' },
  { name: 'Biotechnology', stream: 'pcb' }
];

export const CORE_VIDEO_SUBJECTS_10 = [
  { name: 'Mathematics', stream: 'core10' },
  { name: 'Science', stream: 'core10' },
  { name: 'Social Science', stream: 'core10' },
  { name: 'English', stream: 'core10' },
  { name: 'Hindi Course A', stream: 'core10' },
  { name: 'Hindi Course B', stream: 'core10' },
  { name: 'Sanskrit', stream: 'lang10' },
  { name: 'Information Technology', stream: 'skill10' },
  { name: 'Artificial Intelligence', stream: 'skill10' },
  { name: 'Computer Applications', stream: 'skill10' }
];

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function extractYtItemsFromInitialData(data, { subject, language, classLevel }) {
  const results = [];
  const seen = new Set();

  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const el of node) walk(el);
      return;
    }

    if (node.videoRenderer?.videoId) {
      const vr = node.videoRenderer;
      if (!seen.has(vr.videoId)) {
        seen.add(vr.videoId);
        const title = vr.title?.runs?.map((r) => r.text).join('') || vr.title?.simpleText || `CBSE Class ${classLevel} Video Class`;
        const channel = vr.ownerText?.runs?.[0]?.text || vr.longBylineText?.runs?.[0]?.text || 'YouTube Educator';
        const duration = vr.lengthText?.simpleText || '';
        const views = vr.shortViewCountText?.simpleText || '';
        results.push({
          id: `yt-${classLevel}-${vr.videoId}`,
          classLevel,
          kind: 'video',
          videoId: vr.videoId,
          title,
          channel,
          duration,
          views,
          subject,
          language,
          thumbnail: `https://i.ytimg.com/vi/${vr.videoId}/hqdefault.jpg`,
          watchUrl: `https://www.youtube.com/watch?v=${vr.videoId}`,
          embedUrl: `https://www.youtube-nocookie.com/embed/${vr.videoId}?rel=0`
        });
      }
      return;
    }

    if (node.playlistRenderer?.playlistId) {
      const pr = node.playlistRenderer;
      if (!seen.has(`pl-${pr.playlistId}`)) {
        seen.add(`pl-${pr.playlistId}`);
        const title = pr.title?.simpleText || pr.title?.runs?.map((r) => r.text).join('') || `CBSE Class ${classLevel} Playlist`;
        const channel = pr.shortBylineText?.runs?.[0]?.text || 'YouTube Educator';
        const count = pr.videoCount || '';
        results.push({
          id: `ytpl-${classLevel}-${pr.playlistId}`,
          classLevel,
          kind: 'playlist',
          playlistId: pr.playlistId,
          title,
          channel,
          duration: count ? `${count} videos` : 'Playlist',
          views: '',
          subject,
          language,
          thumbnail: pr.thumbnails?.[0]?.thumbnails?.[0]?.url || '',
          watchUrl: `https://www.youtube.com/playlist?list=${pr.playlistId}`,
          embedUrl: `https://www.youtube-nocookie.com/embed/videoseries?list=${pr.playlistId}`
        });
      }
      return;
    }

    for (const val of Object.values(node)) {
      walk(val);
    }
  }

  walk(data);
  return results;
}

function fetchTextNoKeepAlive(url, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      agent: false,
      headers: {
        'User-Agent': USER_AGENT,
        'Accept-Language': 'en-US,en;q=0.9',
        'Connection': 'close'
      },
      timeout: timeoutMs
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(fetchTextNoKeepAlive(new URL(res.headers.location, url).toString(), timeoutMs));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`YouTube HTTP ${res.statusCode}`));
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    req.on('timeout', () => { req.destroy(new Error('YouTube request timeout')); });
    req.on('error', reject);
  });
}

export async function searchYouTubeClasses({ classLevel = '12', subject, language = 'english', topic = '', mode = 'full', limit = 10 }) {
  const cls = classLevel === '10' ? '10' : '12';
  const langObj = VIDEO_LANGUAGES.find((l) => l.id === language.toLowerCase()) || VIDEO_LANGUAGES[0];
  const parts = [`CBSE Class ${cls}`, subject || ''];
  if (topic) parts.push(topic);
  if (mode === 'oneshot') parts.push('one shot full chapter');
  else if (mode === 'pyq') parts.push('previous year questions');
  else if (mode === 'ncert') parts.push('NCERT solutions');
  else parts.push('full chapter lecture');

  if (!(subject?.toLowerCase().includes('hindi') && langObj.id === 'hindi')) {
    parts.push(langObj.queryTag);
  }

  const query = parts.filter(Boolean).join(' ').trim();
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;

  const html = await fetchTextNoKeepAlive(url, 15000);
  const match = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
  if (!match) {
    return { ok: false, query, items: [], searchUrl: url };
  }

  const data = JSON.parse(match[1]);
  const items = extractYtItemsFromInitialData(data, {
    classLevel: cls,
    subject: subject || 'General',
    language: langObj.id
  }).slice(0, limit);

  return { ok: true, classLevel: cls, query, searchUrl: url, items };
}

export function loadVideoCache() {
  ensureDirs();
  const cache = readJson(VIDEO_CACHE_PATH, {
    lastSyncedAt: null,
    items: []
  });
  cache.items = (cache.items || []).map((i) => ({ ...i, classLevel: i.classLevel || '12' }));
  return cache;
}

export function saveVideoCache(cache) {
  ensureDirs();
  writeJson(VIDEO_CACHE_PATH, cache);
  return cache;
}

export function cacheKey(classLevel, subject, language) {
  return `${classLevel}::${String(subject).toLowerCase()}::${String(language).toLowerCase()}`;
}

export function upsertCachedVideos(classLevel, subject, language, newItems) {
  const cache = loadVideoCache();
  const existing = cache.items || [];
  const key = cacheKey(classLevel, subject, language);
  const filtered = existing.filter((i) => cacheKey(i.classLevel || '12', i.subject, i.language) !== key);
  const merged = [...filtered, ...newItems];
  saveVideoCache({
    lastSyncedAt: new Date().toISOString(),
    items: merged
  });
  return merged;
}
