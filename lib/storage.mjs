import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const PROFILES_DIR = path.join(DATA_DIR, 'profiles');
export const DOWNLOADS_DIR = path.join(ROOT_DIR, 'downloads');
export const UPLOADS_DIR = path.join(ROOT_DIR, 'uploads');

export const CATALOG_PATH = path.join(DATA_DIR, 'catalog.json');
export const USER_STATE_PATH = path.join(DATA_DIR, 'user-state.json');

export function ensureDirs() {
  for (const dir of [DATA_DIR, PROFILES_DIR, DOWNLOADS_DIR, UPLOADS_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

export function readJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJson(filePath, data) {
  ensureDirs();
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

export function getDefaultUserState() {
  return {
    profile: {
      name: '',
      school: '',
      boardYear: '2026-27',
      targetScore: '',
      subjectsNote: ''
    },
    stream: 'all',
    selectedSubjects: [],
    papers: {}, // paperId -> { status: 'todo'|'in_progress'|'solved'|'revision', score: '', maxMarks: '', notes: '', bookmarked: false, updatedAt }
    customPapers: [], // uploaded or URL-imported papers
    timerLogs: [] // { paperId, title, durationSec, completedAt }
  };
}

function profileHash(syncKey) {
  return crypto.createHash('sha256').update(String(syncKey).trim()).digest('hex').slice(0, 24);
}

export function loadProfileByKey(syncKey) {
  ensureDirs();
  const clean = String(syncKey || '').trim();
  if (clean.length < 6) return null;
  const pPath = path.join(PROFILES_DIR, `${profileHash(clean)}.json`);
  const data = readJson(pPath, null);
  return data ? { ...getDefaultUserState(), ...data } : null;
}

export function saveProfileByKey(syncKey, state) {
  ensureDirs();
  const clean = String(syncKey || '').trim();
  if (clean.length < 6) throw new Error('Sync key must be at least 6 characters.');
  const pPath = path.join(PROFILES_DIR, `${profileHash(clean)}.json`);
  const payload = {
    ...getDefaultUserState(),
    ...state,
    updatedAt: new Date().toISOString()
  };
  writeJson(pPath, payload);
  return payload;
}

export function loadUserState() {
  const state = readJson(USER_STATE_PATH, null);
  return state ? { ...getDefaultUserState(), ...state } : getDefaultUserState();
}

export function saveUserState(state) {
  writeJson(USER_STATE_PATH, state);
  return state;
}

export function loadCatalog() {
  return readJson(CATALOG_PATH, {
    lastSyncedAt: null,
    sources: {},
    items: []
  });
}

export function saveCatalog(catalog) {
  writeJson(CATALOG_PATH, catalog);
  return catalog;
}

export function safeFileName(str) {
  return String(str || 'file')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 120);
}
