const state = {
  catalog: [],
  sources: {},
  lastSyncedAt: null,
  userState: {
    stream: 'all',
    selectedSubjects: [],
    papers: {},
    videos: {},
    customPapers: [],
    timerLogs: []
  },
  videos: [],
  videoSubjects: [],
  videoFilters: {
    language: 'all',
    subject: '',
    query: '',
    onlySaved: false,
    onlyWatched: false
  },
  videoPageLimit: 36,
  activeVideo: null,
  filters: {
    classLevel: '12',
    stream: 'all',
    category: 'ALL',
    subject: '',
    year: '',
    status: '',
    search: '',
    onlyBookmarked: false,
    onlyCached: false,
    onlyWithMs: false
  },
  pageLimit: 36,
  streakBoardClass: 'all',
  streakEntries: [],
  activePaper: null,
  activeView: 'paper', // 'paper' | 'ms' | 'split' | 'topper'
  activeZipFiles: [],
  selectedPrimaryUrl: '',
  selectedSecondaryUrl: '',
  pdfPanes: {
    primary: { url: '', doc: null, scale: 1.25, renderToken: 0 },
    secondary: { url: '', doc: null, scale: 1.15, renderToken: 0 }
  },
  timer: {
    totalSec: 180 * 60,
    remainingSec: 180 * 60,
    running: false,
    intervalId: null
  }
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

function showToast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), 3200);
}

async function api(url, opts = {}) {
  const res = await fetch(url, opts);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getPaperTracking(id) {
  return state.userState.papers?.[id] || { status: 'todo', score: '', maxMarks: '', notes: '', bookmarked: false };
}

function badgeClass(cat) {
  if (cat === 'PYQ' || cat === 'COMPTT') return 'badge-pyq';
  if (cat === 'KVS') return 'badge-kvs';
  if (cat === 'APQ') return 'badge-apq';
  if (cat === 'QB') return 'badge-qb';
  if (cat === 'TOPPER') return 'badge-topper';
  if (cat === 'CUSTOM') return 'badge-custom';
  return '';
}

const LOCAL_STATE_KEY = 'cbsehub_user_state_v1';
const LOCAL_SYNC_KEY_STORAGE = 'cbsehub_sync_key_v1';
const IS_LOCAL_HOST = ['127.0.0.1', 'localhost'].includes(window.location.hostname);
let SERVER_PUBLIC_MODE = false;

function isPrivateServerSyncAllowed() {
  return IS_LOCAL_HOST && !SERVER_PUBLIC_MODE;
}

function openBlobDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('apex12_local_pdfs', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function putBrowserPdf(id, blob) {
  const db = await openBlobDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', 'readwrite');
    tx.objectStore('files').put(blob, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getBrowserPdfUrl(id) {
  const db = await openBlobDb();
  return new Promise((resolve) => {
    const tx = db.transaction('files', 'readonly');
    const req = tx.objectStore('files').get(id);
    req.onsuccess = () => resolve(req.result ? URL.createObjectURL(req.result) : '');
    req.onerror = () => resolve('');
  });
}

function readLocalUserState() {
  try {
    const raw = localStorage.getItem(LOCAL_STATE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeLocalUserState(userState) {
  try {
    localStorage.setItem(LOCAL_STATE_KEY, JSON.stringify(userState));
  } catch {
    // ignore storage quota errors
  }
}

function buildDownloadHref(targetUrl, title = 'CBSE-Class12-Paper') {
  if (!targetUrl) return '#';
  if (targetUrl.startsWith('/api/file/') || targetUrl.startsWith('/api/uploads/')) {
    return `${targetUrl}${targetUrl.includes('?') ? '&' : '?'}download=1`;
  }
  return `/api/download?url=${encodeURIComponent(targetUrl)}&name=${encodeURIComponent(title)}`;
}

/* ================= LOAD & RENDER CATALOG ================= */

async function loadAllData() {
  const [catData, serverUserData] = await Promise.all([
    api('/api/catalog'),
    api('/api/user-state')
  ]);
  SERVER_PUBLIC_MODE = Boolean(catData.publicMode);
  const localUser = readLocalUserState();
  state.userState = localUser
    ? {
        ...serverUserData,
        profile: { ...(serverUserData.profile || {}), ...(localUser.profile || {}) },
        streak: localUser.streak || serverUserData.streak || { activeDays: [] },
        stream: localUser.stream || serverUserData.stream || 'all',
        papers: localUser.papers || {},
        videos: localUser.videos || {},
        timerLogs: localUser.timerLogs || [],
        customPapers: localUser.customPapers || serverUserData.customPapers || []
      }
    : serverUserData;
  writeLocalUserState(state.userState);

  const serverIds = new Set((catData.items || []).map((i) => i.id));
  const privateCustom = (state.userState.customPapers || []).filter((p) => !serverIds.has(p.id));
  state.catalog = [...privateCustom, ...(catData.items || [])].map((i) => ({ ...i, classLevel: i.classLevel || '12' }));
  state.sources = catData.sources || {};
  state.lastSyncedAt = catData.lastSyncedAt;
  state.filters.classLevel = state.userState.classLevel || localStorage.getItem('apex_class_level') || '12';
  state.filters.stream = state.userState.stream || 'all';
  populateProfileForm();
  applyClassLevelUI();

  $$('#streamPills .pill').forEach((p) => p.classList.toggle('active', p.dataset.stream === state.filters.stream));

  if (state.lastSyncedAt) {
    const dt = new Date(state.lastSyncedAt);
    $('#syncStatusText').textContent = `${state.catalog.length} papers • Synced ${dt.toLocaleDateString()}`;
  } else {
    $('#syncStatusText').textContent = 'Not synced yet — click Sync Live CBSE';
  }

  populateFilterDropdowns();
  renderQuickStats();
  renderSubjectDock();
  renderHeroWidgets();
  renderPapers();
  renderTracker();
}

const DOCK_SUBJECTS_12 = [
  { name: 'Physics', icon: '⚡' },
  { name: 'Chemistry', icon: '🧪' },
  { name: 'Mathematics', icon: '📐' },
  { name: 'Biology', icon: '🧬' },
  { name: 'Computer Science', icon: '💻' },
  { name: 'Accountancy', icon: '📊' },
  { name: 'Business Studies', icon: '💼' },
  { name: 'Economics', icon: '📈' },
  { name: 'English Core', icon: '📖' },
  { name: 'History', icon: '🏛' },
  { name: 'Political Science', icon: '⚖' },
  { name: 'Psychology', icon: '🧠' }
];

const DOCK_SUBJECTS_10 = [
  { name: 'Mathematics', icon: '📐' },
  { name: 'Mathematics Standard', icon: '📐' },
  { name: 'Mathematics Basic', icon: '🧮' },
  { name: 'Science', icon: '🔬' },
  { name: 'Social Science', icon: '🌍' },
  { name: 'English', icon: '📖' },
  { name: 'English Language & Literature', icon: '📚' },
  { name: 'Hindi Course A', icon: '🇮🇳' },
  { name: 'Hindi Course B', icon: '🇮🇳' },
  { name: 'Information Technology', icon: '💻' },
  { name: 'Artificial Intelligence', icon: '🤖' },
  { name: 'Computer Applications', icon: '🖥' }
];

function getClassCatalog() {
  return state.catalog.filter((i) => (i.classLevel || '12') === state.filters.classLevel);
}

function applyClassLevelUI() {
  const cls = state.filters.classLevel;
  $$('#classSwitcher .cls-btn').forEach((b) => b.classList.toggle('active', b.dataset.class === cls));
  if ($('#brandClassLabel')) $('#brandClassLabel').textContent = `CBSE Class ${cls} • Papers, KVS & Video Classes`;
  if ($('#heroHeadline')) $('#heroHeadline').textContent = `Class ${cls} Study Studio`;

  const streamEl = $('#streamPills');
  if (streamEl) {
    if (cls === '10') {
      streamEl.innerHTML = `
        <button class="pill ${state.filters.stream === 'all' ? 'active' : ''}" data-stream="all">All Class 10</button>
        <button class="pill ${state.filters.stream === 'core10' ? 'active' : ''}" data-stream="core10">Core Subjects</button>
        <button class="pill ${state.filters.stream === 'lang10' ? 'active' : ''}" data-stream="lang10">Languages</button>
        <button class="pill ${state.filters.stream === 'skill10' ? 'active' : ''}" data-stream="skill10">Skill (IT / AI)</button>
      `;
    } else {
      streamEl.innerHTML = `
        <button class="pill ${state.filters.stream === 'all' ? 'active' : ''}" data-stream="all">All Streams</button>
        <button class="pill ${state.filters.stream === 'pcm' ? 'active' : ''}" data-stream="pcm">Science (PCM)</button>
        <button class="pill ${state.filters.stream === 'pcb' ? 'active' : ''}" data-stream="pcb">Science (PCB)</button>
        <button class="pill ${state.filters.stream === 'commerce' ? 'active' : ''}" data-stream="commerce">Commerce</button>
        <button class="pill ${state.filters.stream === 'humanities' ? 'active' : ''}" data-stream="humanities">Humanities</button>
      `;
    }
  }
}

function renderSubjectDock() {
  const dock = $('#subjectDock');
  if (!dock) return;
  const classItems = getClassCatalog();
  const list = state.filters.classLevel === '10' ? DOCK_SUBJECTS_10 : DOCK_SUBJECTS_12;
  dock.innerHTML = list.map((s) => {
    const count = classItems.filter((item) => matchesSubjectFilter(item.subject, s.name)).length;
    return `
      <button class="dock-tile ${state.filters.subject === s.name ? 'active' : ''}" data-dock-subj="${escapeHtml(s.name)}">
        <span>${s.icon}</span>
        <span>${escapeHtml(s.name)}</span>
        <span class="dock-count">${count}</span>
      </button>
    `;
  }).join('');
}

function getOrCreateClientId() {
  let cid = localStorage.getItem('apex_client_id');
  if (!cid) {
    cid = `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem('apex_client_id', cid);
  }
  return cid;
}

function getLocalDateStr(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function computeUserMetrics() {
  const papers = Object.values(state.userState.papers || {});
  const videos = Object.values(state.userState.videos || {});
  const solvedCount = papers.filter((p) => p.status === 'solved').length;
  const progCount = papers.filter((p) => p.status === 'in_progress' || p.status === 'revision').length;
  const watchedCount = videos.filter((v) => v.watched).length;
  const timerCount = (state.userState.timerLogs || []).length;
  const xp = solvedCount * 50 + progCount * 15 + watchedCount * 20 + timerCount * 25;

  const tiers = [
    { min: 0, name: 'ROOKIE', next: 150, nextName: 'Scholar' },
    { min: 150, name: 'SCHOLAR', next: 400, nextName: '90%+ Contender' },
    { min: 400, name: '90%+ CONTENDER', next: 800, nextName: 'Board Ace' },
    { min: 800, name: 'BOARD ACE', next: 1500, nextName: 'All-India Topper' },
    { min: 1500, name: 'ALL-INDIA TOPPER', next: 1500, nextName: 'Max Rank' }
  ];
  let tier = tiers[0];
  for (const t of tiers) {
    if (xp >= t.min) tier = t;
  }

  const rawDays = [...new Set(state.userState.streak?.activeDays || [])].sort();
  const daySet = new Set(rawDays);

  // Calculate current streak (counting back from today, or yesterday if not active today yet)
  let currentStreak = 0;
  const cursor = new Date();
  if (!daySet.has(getLocalDateStr(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while (daySet.has(getLocalDateStr(cursor))) {
    currentStreak++;
    cursor.setDate(cursor.getDate() - 1);
  }

  // Calculate best streak across all recorded days
  let bestStreak = currentStreak;
  let run = 0;
  let prevTime = null;
  for (const ds of rawDays) {
    const t = new Date(`${ds}T00:00:00`).getTime();
    if (prevTime !== null && Math.round((t - prevTime) / 86400000) === 1) {
      run++;
    } else {
      run = 1;
    }
    if (run > bestStreak) bestStreak = run;
    prevTime = t;
  }

  return {
    xp,
    tier,
    solvedCount,
    watchedCount,
    currentStreak,
    bestStreak,
    daySet,
    activeDaysCount: rawDays.length
  };
}

function getStreakDisplayName() {
  const profName = (state.userState.profile?.name || '').trim();
  if (profName) return profName;
  const cid = getOrCreateClientId();
  return `Contender #${cid.slice(-4).toUpperCase()}`;
}

function recordStudyActivity(autoPublish = true) {
  const today = getLocalDateStr();
  const days = new Set(state.userState.streak?.activeDays || []);
  const changed = !days.has(today);
  days.add(today);
  state.userState.streak = { activeDays: [...days].sort() };
  writeLocalUserState(state.userState);
  renderHeroWidgets();
  if (changed) renderMyStreakSection();

  if (autoPublish) {
    syncMyStreakToBoard(true).catch(() => {});
  }
}

async function syncMyStreakToBoard(silent = false) {
  const inputName = ($('#sbNameInput')?.value || '').trim();
  const school = ($('#sbSchoolInput')?.value || state.userState.profile?.school || '').trim();
  if (!silent && !inputName) {
    showToast('Enter your Display Name first!');
    return;
  }

  if (!silent && inputName) {
    state.userState.profile = { ...(state.userState.profile || {}), name: inputName, school };
    writeLocalUserState(state.userState);
    populateProfileForm();
    recordStudyActivity(false);
  }

  const displayName = inputName || getStreakDisplayName();
  const m = computeUserMetrics();

  const resp = await api('/api/streak-board/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      clientId: getOrCreateClientId(),
      name: displayName,
      school,
      classLevel: state.filters.classLevel,
      currentStreak: m.currentStreak,
      bestStreak: m.bestStreak,
      xp: m.xp,
      solvedCount: m.solvedCount,
      watchedCount: m.watchedCount,
      activeDaysCount: m.activeDaysCount,
      rankTitle: m.tier.name
    })
  });

  if (!silent) {
    if ($('#sbJoinNotice')) $('#sbJoinNotice').textContent = 'Updated on Streak Board ✓';
    showToast(`🔥 Updated ${displayName} (${m.currentStreak}d streak) on the Streak Board!`);
    await loadStreakBoard();
  } else if (resp.entries) {
    state.streakEntries = resp.entries;
  }
}

function renderMyStreakSection() {
  const kpiEl = $('#myStreakKpis');
  const heatEl = $('#streakHeatmap');
  if (!kpiEl || !heatEl) return;

  const m = computeUserMetrics();
  kpiEl.innerHTML = `
    <div class="streak-kpi-box">
      <div class="streak-kpi-val">🔥 ${m.currentStreak}d</div>
      <div class="muted">Current Streak</div>
    </div>
    <div class="streak-kpi-box">
      <div class="streak-kpi-val" style="color:var(--accent);">🏅 ${m.bestStreak}d</div>
      <div class="muted">Best Streak</div>
    </div>
    <div class="streak-kpi-box">
      <div class="streak-kpi-val" style="color:var(--success);">${m.activeDaysCount}</div>
      <div class="muted">Active Study Days</div>
    </div>
  `;

  const todayStr = getLocalDateStr();
  const cells = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const ds = getLocalDateStr(d);
    const active = m.daySet.has(ds);
    const isToday = ds === todayStr;
    cells.push(`<div class="heat-cell ${active ? 'active' : ''} ${isToday ? 'today' : ''}" title="${ds}${active ? ' • Studied ✓' : ' • No activity'}"></div>`);
  }
  heatEl.innerHTML = cells.join('');

  if ($('#sbNameInput') && !$('#sbNameInput').value && state.userState.profile?.name) {
    $('#sbNameInput').value = state.userState.profile.name;
  }
  if ($('#sbSchoolInput') && !$('#sbSchoolInput').value && state.userState.profile?.school) {
    $('#sbSchoolInput').value = state.userState.profile.school;
  }
}

async function loadStreakBoard() {
  renderMyStreakSection();
  const data = await api(`/api/streak-board?classLevel=${encodeURIComponent(state.streakBoardClass)}`);
  state.streakEntries = data.entries || [];
  const entries = state.streakEntries;
  const myId = getOrCreateClientId();

  if ($('#sbContenderCount')) {
    $('#sbContenderCount').textContent = `${data.totalContenders || entries.length} active students on the board`;
  }

  const podiumEl = $('#streakPodium');
  const listEl = $('#streakList');
  if (!podiumEl || !listEl) return;

  if (!entries.length) {
    podiumEl.innerHTML = '';
    listEl.innerHTML = `
      <div class="panel-card" style="text-align:center; padding:26px;">
        <h3>Be the first on the Streak Board!</h3>
        <p class="muted">Enter your name above and click <b>🔥 Post / Update My Streak</b> to claim #1.</p>
      </div>`;
    return;
  }

  const medals = ['🥇', '🥈', '🥉'];
  podiumEl.innerHTML = entries.slice(0, 3).map((e, idx) => `
    <div class="podium-card rank-${idx + 1}">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
        <span style="font-size:1.25rem;">${medals[idx]} #${idx + 1}</span>
        <span class="badge">${e.classLevel === '10' ? 'Class 10' : 'Class 12'}</span>
      </div>
      <h3 style="margin:0 0 2px; font-size:1rem;">${escapeHtml(e.name)} ${e.clientId === myId ? '<span class="badge badge-qb">YOU</span>' : ''}</h3>
      <p class="muted">${escapeHtml(e.school || e.rankTitle || 'APEX Contender')}</p>
      <div style="display:flex; justify-content:space-between; margin-top:10px; font-weight:800; font-size:0.88rem;">
        <span style="color:#f59e0b;">🔥 ${e.currentStreak}d streak</span>
        <span style="color:var(--accent);">${e.xp} XP</span>
      </div>
    </div>
  `).join('');

  listEl.innerHTML = entries.map((e, idx) => `
    <div class="streak-row ${e.clientId === myId ? 'is-me' : ''}">
      <span class="streak-rank-num">#${idx + 1}</span>
      <div>
        <strong>${escapeHtml(e.name)}</strong>
        ${e.clientId === myId ? '<span class="badge badge-qb" style="margin-left:6px;">YOU</span>' : ''}
        <span class="mini-tag" style="margin-left:6px;">Class ${escapeHtml(e.classLevel || '12')}</span>
        ${e.school ? `<div class="muted">${escapeHtml(e.school)}</div>` : ''}
      </div>
      <span style="color:#f59e0b; font-weight:800;">🔥 ${e.currentStreak}d <span class="muted">(best ${e.bestStreak}d)</span></span>
      <span class="hide-sm muted">✓ ${e.solvedCount || 0} papers • 🎥 ${e.watchedCount || 0}</span>
      <span style="text-align:right; font-weight:800; color:var(--accent);">${e.xp} XP</span>
    </div>
  `).join('');
}

function renderHeroWidgets() {
  const prof = state.userState.profile || {};
  const cls = state.filters.classLevel;
  const greetEl = $('#heroGreeting');
  if (greetEl) {
    greetEl.textContent = prof.name
      ? `WELCOME BACK, ${prof.name.toUpperCase()} • CLASS ${cls} (${prof.boardYear || '2026-27'})`
      : `CLASS ${cls} • READY FOR ${prof.boardYear || '2026-27'} CBSE BOARDS`;
  }

  // Board countdown
  const picker = $('#examDatePicker');
  const savedDate = localStorage.getItem('apex12_exam_date') || '2027-02-15';
  if (picker && picker.value !== savedDate) picker.value = savedDate;
  const targetMs = new Date(`${savedDate}T09:00:00`).getTime();
  const days = Math.max(0, Math.ceil((targetMs - Date.now()) / (1000 * 60 * 60 * 24)));
  if ($('#countdownDays')) $('#countdownDays').textContent = `${days} Days`;
  if ($('#countdownLabel')) $('#countdownLabel').textContent = `Target Date: ${savedDate}`;

  // XP & Rank
  const m = computeUserMetrics();
  const { xp, tier, solvedCount, watchedCount, currentStreak } = m;

  const pct = tier.next > tier.min
    ? Math.min(100, Math.max(6, Math.round(((xp - tier.min) / (tier.next - tier.min)) * 100)))
    : 100;

  if ($('#rankTitle')) $('#rankTitle').textContent = tier.name;
  if ($('#xpValue')) $('#xpValue').textContent = `${xp} XP (${tier.name})`;
  if ($('#xpBarFill')) $('#xpBarFill').style.width = `${pct}%`;
  if ($('#nextRankText')) $('#nextRankText').textContent = tier.name === 'ALL-INDIA TOPPER' ? '🏆 Peak Rank Unlocked!' : `Next: ${tier.nextName} (${tier.next} XP)`;
  if ($('#streakText')) $('#streakText').textContent = `🔥 ${currentStreak}d Streak • ${solvedCount} Solved`;
}

function populateFilterDropdowns() {
  const prioritySubjects = state.filters.classLevel === '10'
    ? ['Mathematics', 'Mathematics Standard', 'Mathematics Basic', 'Science', 'Social Science', 'English', 'English Language & Literature', 'Hindi Course A', 'Hindi Course B', 'Sanskrit', 'Information Technology', 'Artificial Intelligence', 'Computer Applications']
    : ['Physics', 'Chemistry', 'Mathematics', 'Applied Mathematics', 'Biology', 'English Core', 'Computer Science', 'Informatics Practices', 'Accountancy', 'Business Studies', 'Economics', 'History', 'Political Science', 'Geography', 'Psychology', 'Sociology', 'Physical Education'];

  const classItems = getClassCatalog();
  const allSubjects = [...new Set(classItems.map((i) => i.subject).filter(Boolean))];
  allSubjects.sort((a, b) => {
    const ia = prioritySubjects.indexOf(a);
    const ib = prioritySubjects.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });

  const subjEl = $('#subjectSelect');
  const prevSubj = subjEl.value;
  subjEl.innerHTML = '<option value="">All Subjects</option>' +
    allSubjects.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
  subjEl.value = allSubjects.includes(prevSubj) ? prevSubj : '';

  const years = [...new Set(classItems.map((i) => i.year).filter(Boolean))].sort((a, b) => b - a);
  const yearEl = $('#yearSelect');
  const prevYear = yearEl.value;
  yearEl.innerHTML = '<option value="">All Years</option>' +
    years.map((y) => `<option value="${y}">${y}</option>`).join('');
  yearEl.value = prevYear;
}

function renderQuickStats() {
  const strip = $('#quickStatsStrip');
  if (!strip) return;
  const cls = state.filters.classLevel;
  const items = getClassCatalog();
  const total = items.length;
  const sqp = items.filter((i) => i.category === 'SQP').length;
  const pyq = items.filter((i) => i.category === 'PYQ' || i.category === 'COMPTT').length;
  const kvs = items.filter((i) => i.category === 'KVS').length;
  const solved = Object.values(state.userState.papers || {}).filter((p) => p.status === 'solved').length;

  strip.innerHTML = `
    <div class="stat-box"><div class="stat-val">${total}</div><div class="stat-lbl">Class ${cls} Papers</div></div>
    <div class="stat-box"><div class="stat-val">${sqp}</div><div class="stat-lbl">Official SQPs &amp; Skill</div></div>
    <div class="stat-box"><div class="stat-val">${pyq}</div><div class="stat-lbl">Board &amp; Comptt PYQs</div></div>
    <div class="stat-box"><div class="stat-val">${kvs}</div><div class="stat-lbl">KVS Pre-Boards &amp; QB</div></div>
    <div class="stat-box"><div class="stat-val">${solved}</div><div class="stat-lbl">Solved by You</div></div>
  `;
}

function matchesSubjectFilter(itemSubject, selectedSubject) {
  if (!selectedSubject) return true;
  if (itemSubject === selectedSubject) return true;
  if (selectedSubject === 'Accountancy') {
    return /\baccountancy\b/i.test(itemSubject);
  }
  return false;
}

function getFilteredPapers() {
  const f = state.filters;
  const q = f.search.trim().toLowerCase();

  return getClassCatalog().filter((item) => {
    if (f.stream !== 'all' && !(item.streams || []).includes(f.stream)) return false;
    if (f.category !== 'ALL' && item.category !== f.category) return false;
    if (f.subject && !matchesSubjectFilter(item.subject, f.subject)) return false;
    if (f.year && String(item.year) !== String(f.year)) return false;
    if (f.onlyCached && !item.paperCached) return false;
    if (f.onlyWithMs && !item.markingSchemeUrl) return false;

    const tr = getPaperTracking(item.id);
    if (f.onlyBookmarked && !tr.bookmarked) return false;
    if (f.status && tr.status !== f.status) return false;

    if (q) {
      const hay = `${item.title} ${item.subject} ${item.session} ${item.categoryLabel} ${item.source}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderPapers() {
  const filtered = getFilteredPapers();
  const visible = filtered.slice(0, state.pageLimit);

  $('#resultsCount').textContent = `Showing ${visible.length} of ${filtered.length} matching papers`;
  $('#loadMoreBtn').classList.toggle('hidden', visible.length >= filtered.length);

  const grid = $('#papersGrid');
  if (!visible.length) {
    grid.innerHTML = `
      <div class="panel-card" style="grid-column: 1 / -1; text-align:center; padding:32px;">
        <h3>No matching papers found</h3>
        <p class="muted">Try clearing filters, clicking <b>Sync Live CBSE</b>, or searching under <b>Other Means &amp; Web Finder</b>.</p>
      </div>`;
    return;
  }

  grid.innerHTML = visible.map((item) => {
    const tr = getPaperTracking(item.id);
    const statusLabel = tr.status === 'solved' ? '✓ Solved'
      : tr.status === 'in_progress' ? '⏳ In Progress'
      : tr.status === 'revision' ? '🔁 Revision' : '';

    return `
      <article class="paper-card cat-${escapeHtml(item.category)}" data-id="${escapeHtml(item.id)}">
        <div>
          <div class="card-top">
            <div class="card-badges">
              <span class="badge ${badgeClass(item.category)}">${escapeHtml(item.categoryLabel || item.category)}</span>
              ${item.paperCached ? '<span class="badge badge-offline">Offline</span>' : ''}
            </div>
            <button class="star-btn ${tr.bookmarked ? 'active' : ''}" data-action="bookmark" title="Bookmark paper">
              ${tr.bookmarked ? '★' : '☆'}
            </button>
          </div>
          <h3 class="paper-title" style="margin-top:8px;">${escapeHtml(item.title)}</h3>
          <div class="paper-meta" style="margin-top:6px;">
            <span>📘 ${escapeHtml(item.subject)}</span>
            <span>📅 ${escapeHtml(item.session || item.year)}</span>
            ${item.markingSchemeUrl ? '<span>✓ Answer Key</span>' : ''}
            ${statusLabel ? `<span>${statusLabel}</span>` : ''}
            ${tr.score ? `<span>Score: ${escapeHtml(tr.score)}/${escapeHtml(tr.maxMarks || '?')}</span>` : ''}
          </div>
        </div>
        <div class="card-actions">
          <button class="btn btn-primary btn-sm" data-action="study">📖 Open &amp; Solve</button>
          <a class="btn btn-secondary btn-sm" href="${escapeHtml(buildDownloadHref(item.paperUrl, item.title))}" download title="Download PDF/ZIP">⬇ Download</a>
          ${item.category === 'CUSTOM'
            ? '<button class="btn btn-ghost btn-sm" data-action="delete" title="Remove">🗑</button>'
            : ''}
        </div>
      </article>
    `;
  }).join('');
}

/* ================= STUDY WORKSPACE & PDF VIEWER ================= */

async function resolveAssetForViewer(url, label = 'paper') {
  if (!url) return { serveUrl: '', files: [] };
  if (url.startsWith('idb://')) {
    const blobUrl = await getBrowserPdfUrl(url.slice(6));
    return { serveUrl: blobUrl, files: [{ name: 'Uploaded.pdf', serveUrl: blobUrl }] };
  }
  if (url.startsWith('/api/')) {
    return { serveUrl: url, files: [{ name: 'Document.pdf', serveUrl: url }] };
  }
  $('#viewerLoading').classList.remove('hidden');
  $('#viewerLoadingText').textContent = `Fetching & preparing ${label} (ZIP sets auto-extract)...`;
  try {
    const info = await api('/api/cache-asset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    const files = info.files || [];
    return {
      serveUrl: files[0]?.serveUrl || url,
      files
    };
  } catch (err) {
    showToast(`Direct fallback used: ${err.message}`);
    return { serveUrl: url, files: [] };
  } finally {
    $('#viewerLoading').classList.add('hidden');
  }
}

async function openWorkspace(paperId) {
  const paper = state.catalog.find((i) => i.id === paperId);
  if (!paper) return;

  state.activePaper = paper;
  state.activeView = 'paper';
  state.activeZipFiles = [];

  $('#wsBadge').textContent = paper.category;
  $('#wsBadge').className = `badge ${badgeClass(paper.category)}`;
  $('#wsTitle').textContent = paper.title;
  $('#wsMeta').textContent = `${paper.subject} • ${paper.session || paper.year} • ${paper.source}`;
  $('#wsExternalLink').href = paper.paperUrl;

  $('#wsMsTab').classList.toggle('hidden', !paper.markingSchemeUrl);
  $('#wsSplitTab').classList.toggle('hidden', !paper.markingSchemeUrl);
  $('#wsTopperTab').classList.toggle('hidden', !paper.modelAnswerUrl || paper.category === 'TOPPER');

  const tr = getPaperTracking(paper.id);
  $('#wsStatusSelect').value = tr.status || 'todo';
  $('#wsScoreInput').value = tr.score || '';
  $('#wsMaxMarksInput').value = tr.maxMarks || '';
  $('#wsNotesInput').value = tr.notes || '';
  updateBookmarkBtn(tr.bookmarked);

  $('#workspaceModal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
  recordStudyActivity();

  await switchWorkspaceView('paper');
}

function renderZipBar(files, currentUrl, onSelect) {
  const bar = $('#zipFilesBar');
  if (!files || files.length <= 1) {
    bar.classList.add('hidden');
    bar.innerHTML = '';
    return;
  }
  bar.classList.remove('hidden');
  bar.innerHTML = `<span class="muted" style="font-weight:700;">Sets inside ZIP (${files.length}):</span>` +
    files.map((f, idx) => `
      <button class="zip-pill ${f.serveUrl === currentUrl ? 'active' : ''}" data-idx="${idx}">
        ${escapeHtml(f.name)}
      </button>
    `).join('');

  bar.querySelectorAll('.zip-pill').forEach((btn) => {
    btn.onclick = () => {
      const file = files[Number(btn.dataset.idx)];
      if (file) onSelect(file.serveUrl);
    };
  });
}

let pdfjsLibPromise = null;
async function getPdfJs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = import('/vendor/pdf.min.mjs').then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.mjs';
      return lib;
    });
  }
  return pdfjsLibPromise;
}

async function renderPdfPane(paneKey, url) {
  const isPrimary = paneKey === 'primary';
  const scroller = $(isPrimary ? '#scrollerPrimary' : '#scrollerSecondary');
  const iframe = $(isPrimary ? '#iframePrimary' : '#iframeSecondary');
  const toolbar = $(isPrimary ? '#toolbarPrimary' : '#toolbarSecondary');
  const infoEl = $(isPrimary ? '#pageInfoPrimary' : '#pageInfoSecondary');
  const zoomEl = $(isPrimary ? '#zoomPrimary' : '#zoomSecondary');
  const paneState = state.pdfPanes[paneKey];
  const token = ++paneState.renderToken;
  paneState.url = url || '';

  if (!scroller || !iframe) return;
  if (!url || url === 'about:blank') {
    scroller.innerHTML = '';
    iframe.src = 'about:blank';
    return;
  }

  // Only local/same-origin or blob PDFs can be fetched via PDF.js without CORS issues
  const canUsePdfJs = url.startsWith('/api/') || url.startsWith('blob:') || url.startsWith(window.location.origin);
  if (!canUsePdfJs) {
    scroller.classList.add('hidden');
    toolbar?.classList.add('hidden');
    iframe.classList.remove('hidden');
    iframe.src = url;
    return;
  }

  iframe.classList.add('hidden');
  iframe.src = 'about:blank';
  scroller.classList.remove('hidden');
  toolbar?.classList.remove('hidden');
  scroller.innerHTML = '<div class="muted" style="padding:24px;color:#cbd5e1;">Rendering PDF pages...</div>';
  if (infoEl) infoEl.textContent = 'Loading PDF...';
  if (zoomEl) zoomEl.textContent = `${Math.round((paneState.scale / 1.25) * 100)}%`;

  try {
    const pdfjs = await getPdfJs();
    const loadingTask = pdfjs.getDocument(url);
    const pdfDoc = await loadingTask.promise;
    if (token !== paneState.renderToken) return;
    paneState.doc = pdfDoc;

    const total = pdfDoc.numPages;
    if (infoEl) infoEl.textContent = `${total} page${total === 1 ? '' : 's'}`;
    scroller.innerHTML = '';

    const renderedPages = new Set();
    const renderOnePage = async (pageNum, wrap) => {
      if (renderedPages.has(pageNum) || token !== paneState.renderToken) return;
      renderedPages.add(pageNum);
      const page = await pdfDoc.getPage(pageNum);
      if (token !== paneState.renderToken) return;

      const availW = Math.max(280, scroller.clientWidth - 34);
      const baseVp = page.getViewport({ scale: 1 });
      const fitScale = (availW / baseVp.width) * (paneState.scale / 1.25);
      const scale = Math.max(0.6, Math.min(2.6, fitScale));
      const viewport = page.getViewport({ scale });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;

      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      await page.render({ canvasContext: ctx, viewport }).promise;
      if (token !== paneState.renderToken) return;
      wrap.innerHTML = '';
      wrap.appendChild(canvas);
    };

    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          const pNum = Number(entry.target.dataset.page);
          renderOnePage(pNum, entry.target);
          observer.unobserve(entry.target);
        }
      }
    }, { root: scroller, rootMargin: '500px 0px' });

    for (let p = 1; p <= total; p++) {
      const wrap = document.createElement('div');
      wrap.className = 'pdf-page-wrap';
      wrap.dataset.page = String(p);
      wrap.innerHTML = `<div class="pdf-page-placeholder">Page ${p} / ${total}</div>`;
      scroller.appendChild(wrap);
      if (p <= 2) {
        await renderOnePage(p, wrap);
      } else {
        observer.observe(wrap);
      }
    }
  } catch (err) {
    if (token !== paneState.renderToken) return;
    // Fallback to native iframe if PDF.js hits any error
    scroller.classList.add('hidden');
    toolbar?.classList.add('hidden');
    iframe.classList.remove('hidden');
    iframe.src = url;
  }
}

async function switchWorkspaceView(view) {
  const paper = state.activePaper;
  if (!paper) return;
  state.activeView = view;

  $$('.ws-tab').forEach((t) => t.classList.toggle('active', t.dataset.view === view));

  const wrap = $('#pdfFramesWrap');
  const pane2 = $('#paneSecondary');

  if (view === 'paper') {
    wrap.className = 'pdf-frames-wrap single';
    pane2.classList.add('hidden');
    const resolved = await resolveAssetForViewer(paper.paperUrl, 'Question Paper');
    state.selectedPrimaryUrl = resolved.serveUrl;
    renderPdfPane('primary', resolved.serveUrl);
    $('#wsDownloadBtn').href = buildDownloadHref(resolved.serveUrl, paper.title);
    $('#wsExternalLink').href = resolved.serveUrl || paper.paperUrl;
    const selectFile = (url) => {
      renderPdfPane('primary', url);
      $('#wsDownloadBtn').href = buildDownloadHref(url, paper.title);
      $('#wsExternalLink').href = url;
      renderZipBar(resolved.files, url, selectFile);
    };
    renderZipBar(resolved.files, resolved.serveUrl, selectFile);
  } else if (view === 'ms') {
    wrap.className = 'pdf-frames-wrap single';
    pane2.classList.add('hidden');
    const resolved = await resolveAssetForViewer(paper.markingSchemeUrl, 'Marking Scheme');
    renderPdfPane('primary', resolved.serveUrl);
    $('#wsDownloadBtn').href = buildDownloadHref(resolved.serveUrl, `${paper.title}-MS`);
    $('#wsExternalLink').href = resolved.serveUrl || paper.markingSchemeUrl;
    const selectFile = (url) => {
      renderPdfPane('primary', url);
      $('#wsDownloadBtn').href = buildDownloadHref(url, `${paper.title}-MS`);
      $('#wsExternalLink').href = url;
      renderZipBar(resolved.files, url, selectFile);
    };
    renderZipBar(resolved.files, resolved.serveUrl, selectFile);
  } else if (view === 'split') {
    wrap.className = 'pdf-frames-wrap split';
    pane2.classList.remove('hidden');
    const [pRes, mRes] = await Promise.all([
      resolveAssetForViewer(paper.paperUrl, 'Question Paper'),
      resolveAssetForViewer(paper.markingSchemeUrl, 'Marking Scheme')
    ]);
    renderPdfPane('primary', pRes.serveUrl);
    renderPdfPane('secondary', mRes.serveUrl);
    $('#wsDownloadBtn').href = buildDownloadHref(pRes.serveUrl, paper.title);
    $('#wsExternalLink').href = pRes.serveUrl || paper.paperUrl;
    const selectFile = (url) => {
      renderPdfPane('primary', url);
      $('#wsDownloadBtn').href = buildDownloadHref(url, paper.title);
      $('#wsExternalLink').href = url;
      renderZipBar(pRes.files, url, selectFile);
    };
    renderZipBar(pRes.files, pRes.serveUrl, selectFile);
  } else if (view === 'topper') {
    wrap.className = 'pdf-frames-wrap single';
    pane2.classList.add('hidden');
    $('#zipFilesBar').classList.add('hidden');
    const resolved = await resolveAssetForViewer(paper.modelAnswerUrl, 'Topper Model Answer');
    renderPdfPane('primary', resolved.serveUrl);
    $('#wsDownloadBtn').href = buildDownloadHref(resolved.serveUrl, `${paper.title}-Topper`);
    $('#wsExternalLink').href = resolved.serveUrl || paper.modelAnswerUrl;
  }
}

function closeWorkspace() {
  $('#workspaceModal').classList.add('hidden');
  renderPdfPane('primary', 'about:blank');
  renderPdfPane('secondary', 'about:blank');
  document.body.style.overflow = '';
  state.activePaper = null;
  renderPapers();
  renderQuickStats();
  renderTracker();
}

function updateBookmarkBtn(active) {
  const btn = $('#wsBookmarkBtn');
  btn.textContent = active ? '★ Bookmarked' : '☆ Bookmark';
}

async function savePaperPatch(paperId, patch) {
  const prev = state.userState.papers[paperId] || {};
  state.userState.papers[paperId] = {
    ...prev,
    ...patch,
    updatedAt: new Date().toISOString()
  };
  writeLocalUserState(state.userState);

  if (isPrivateServerSyncAllowed()) {
    const res = await api('/api/user-state/paper', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paperId, patch })
    });
    state.userState.papers[paperId] = res.paper;
    writeLocalUserState(state.userState);
  }
  recordStudyActivity();
}

/* ================= TIMER ================= */

function formatDuration(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':');
}

function updateTimerDisplay() {
  $('#timerDisplay').textContent = formatDuration(state.timer.remainingSec);
}

function toggleTimer() {
  if (state.timer.running) {
    clearInterval(state.timer.intervalId);
    state.timer.running = false;
    $('#timerStartBtn').textContent = '▶ Resume';
  } else {
    state.timer.running = true;
    $('#timerStartBtn').textContent = '⏸ Pause';
    state.timer.intervalId = setInterval(() => {
      if (state.timer.remainingSec > 0) {
        state.timer.remainingSec--;
        updateTimerDisplay();
      } else {
        clearInterval(state.timer.intervalId);
        state.timer.running = false;
        $('#timerStartBtn').textContent = '▶ Start';
        showToast('⏰ Time is up! Great mock session.');
      }
    }, 1000);
  }
}

/* ================= OTHER MEANS & WEB FINDER ================= */

async function loadAlternativeSources(subject = '') {
  const data = await api(`/api/sources/alternative?subject=${encodeURIComponent(subject)}&classLevel=${encodeURIComponent(state.filters.classLevel)}`);
  $('#altSourcesGrid').innerHTML = (data.sources || []).map((s) => `
    <div class="alt-card">
      <div>
        <span class="badge">${escapeHtml(s.type)}</span>
        <h4 style="margin-top:8px;">${escapeHtml(s.name)}</h4>
        <p class="muted">${escapeHtml(s.description)}</p>
      </div>
      <div style="display:flex; gap:8px;">
        <a class="btn btn-secondary btn-sm" href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">Open Portal ↗</a>
        ${s.searchUrl !== s.url
          ? `<a class="btn btn-ghost btn-sm" href="${escapeHtml(s.searchUrl)}" target="_blank" rel="noopener noreferrer">Search Subject ↗</a>`
          : ''}
      </div>
    </div>
  `).join('');
}

async function runWebSearch(e) {
  e.preventDefault();
  const subject = $('#webSubjectInput').value.trim();
  const q = $('#webQueryInput').value.trim();
  const kind = $('#webKindSelect').value;

  const box = $('#webSearchResults');
  box.innerHTML = '<p class="muted">Searching educational repositories for papers...</p>';

  try {
    const data = await api(`/api/search-web?subject=${encodeURIComponent(subject)}&q=${encodeURIComponent(q)}&kind=${encodeURIComponent(kind)}&classLevel=${encodeURIComponent(state.filters.classLevel)}`);
    if (!data.results?.length) {
      box.innerHTML = `<p class="muted">No direct web results returned (${escapeHtml(data.error || 'try broader keywords')}). You can also use the Curated Alternative Portals below!</p>`;
      return;
    }

    box.innerHTML = data.results.map((r, idx) => `
      <div class="web-result-item">
        <div>
          <div style="display:flex; gap:6px; align-items:center; margin-bottom:4px;">
            <span class="mini-tag">${escapeHtml(r.host)}</span>
            ${r.isDirectPdf ? '<span class="badge badge-qb">Direct PDF</span>' : ''}
          </div>
          <h4>${escapeHtml(r.title)}</h4>
          <p class="muted">${escapeHtml(r.snippet)}</p>
        </div>
        <div style="display:flex; flex-direction:column; gap:6px; flex-shrink:0;">
          <a class="btn btn-secondary btn-sm" href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer">Open ↗</a>
          ${r.isDirectPdf
            ? `<button class="btn btn-primary btn-sm" data-import-idx="${idx}">+ Import &amp; Study</button>`
            : ''}
        </div>
      </div>
    `).join('');

    box.querySelectorAll('[data-import-idx]').forEach((btn) => {
      btn.onclick = async () => {
        const r = data.results[Number(btn.dataset.importIdx)];
        btn.disabled = true;
        btn.textContent = 'Importing...';
        try {
          const resp = await api('/api/custom-paper/url', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              title: r.title,
              subject: subject || 'General',
              paperUrl: r.url,
              sourceLabel: r.host
            })
          });
          showToast('Imported to your library!');
          await loadAllData();
          openWorkspace(resp.item.id);
        } catch (err) {
          showToast(`Import failed: ${err.message}`);
          btn.disabled = false;
          btn.textContent = '+ Import & Study';
        }
      };
    });
  } catch (err) {
    box.innerHTML = `<p class="muted">Search error: ${escapeHtml(err.message)}</p>`;
  }
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

/* ================= MY PROFILE, BACKUP & STUDY TRACKER ================= */

function populateProfileForm() {
  const prof = state.userState.profile || {};
  if ($('#profName')) $('#profName').value = prof.name || '';
  if ($('#profSchool')) $('#profSchool').value = prof.school || '';
  if ($('#profBoardYear')) $('#profBoardYear').value = prof.boardYear || '2026-27';
  if ($('#profTarget')) $('#profTarget').value = prof.targetScore || '';
  if ($('#profSubjects')) $('#profSubjects').value = prof.subjectsNote || '';
  if ($('#syncKeyInput')) $('#syncKeyInput').value = localStorage.getItem(LOCAL_SYNC_KEY_STORAGE) || '';

  const quickBtn = $('#profileQuickBtn');
  if (quickBtn) {
    quickBtn.textContent = prof.name ? `👤 ${prof.name.split(' ')[0]}` : '👤 My Info';
  }
}

function generateSyncKey() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const seg = (n) => Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `XII-${seg(4)}-${seg(4)}`;
}

function switchTab(tabName) {
  $$('.nav-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
  $$('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tabName}`));
}

function renderTracker() {
  const entries = Object.entries(state.userState.papers || {});
  const solved = entries.filter(([, v]) => v.status === 'solved').length;
  const inProg = entries.filter(([, v]) => v.status === 'in_progress').length;
  const rev = entries.filter(([, v]) => v.status === 'revision').length;
  const bookmarked = entries.filter(([, v]) => v.bookmarked).length;

  $('#trackerSummary').innerHTML = `
    <div class="stat-box"><div class="stat-val">${solved}</div><div class="stat-lbl">Papers Solved</div></div>
    <div class="stat-box"><div class="stat-val">${inProg}</div><div class="stat-lbl">In Progress</div></div>
    <div class="stat-box"><div class="stat-val">${rev}</div><div class="stat-lbl">Needs Revision</div></div>
    <div class="stat-box"><div class="stat-val">${bookmarked}</div><div class="stat-lbl">Bookmarked</div></div>
  `;

  // Subject breakdown of tracked papers
  const bySubject = new Map();
  for (const [id, tr] of entries) {
    const item = state.catalog.find((p) => p.id === id);
    if (!item) continue;
    if (!bySubject.has(item.subject)) bySubject.set(item.subject, { solved: 0, total: 0 });
    const row = bySubject.get(item.subject);
    row.total++;
    if (tr.status === 'solved') row.solved++;
  }

  const subjList = $('#subjectProgressList');
  if (!bySubject.size) {
    subjList.innerHTML = '<p class="muted">Mark papers as Solved / In Progress inside the Study Workspace to track subject readiness.</p>';
  } else {
    subjList.innerHTML = [...bySubject.entries()].map(([subj, val]) => {
      const pct = Math.round((val.solved / val.total) * 100);
      return `
        <div class="progress-row">
          <div class="progress-row-head"><span>${escapeHtml(subj)}</span><span>${val.solved}/${val.total} solved (${pct}%)</span></div>
          <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
        </div>
      `;
    }).join('');
  }

  const logs = state.userState.timerLogs || [];
  $('#timerLogsList').innerHTML = logs.length
    ? logs.slice(0, 8).map((l) => `
        <div class="tracked-item">
          <div>
            <strong>${escapeHtml(l.title)}</strong>
            <div class="muted">${new Date(l.completedAt).toLocaleString()}</div>
          </div>
          <span class="badge">${formatDuration(l.durationSec)}</span>
        </div>
      `).join('')
    : '<p class="muted">No timed mock sessions logged yet.</p>';

  const trackedRows = entries
    .map(([id, tr]) => ({ item: state.catalog.find((p) => p.id === id), tr }))
    .filter((x) => x.item && (x.tr.status !== 'todo' || x.tr.bookmarked || x.tr.notes || x.tr.score));

  $('#trackedPapersList').innerHTML = trackedRows.length
    ? trackedRows.map(({ item, tr }) => `
        <div class="tracked-item">
          <div style="flex:1;">
            <strong>${escapeHtml(item.title)}</strong>
            <div class="muted">
              Status: ${escapeHtml(tr.status)}
              ${tr.score ? `• Score: ${escapeHtml(tr.score)}/${escapeHtml(tr.maxMarks || '?')}` : ''}
              ${tr.notes ? `• Note: "${escapeHtml(tr.notes.slice(0, 90))}${tr.notes.length > 90 ? '...' : ''}"` : ''}
            </div>
          </div>
          <button class="btn btn-primary btn-sm" onclick="openWorkspace('${escapeHtml(item.id)}')">Resume</button>
        </div>
      `).join('')
    : '<p class="muted">No tracked papers yet.</p>';
}

/* ================= EVENT LISTENERS ================= */

function bindEvents() {
  // Top nav tabs
  $$('.nav-tab').forEach((btn) => {
    btn.onclick = () => {
      switchTab(btn.dataset.tab);
      if (btn.dataset.tab === 'streak') loadStreakBoard().catch(() => {});
    };
  });

  if ($('#profileQuickBtn')) {
    $('#profileQuickBtn').onclick = () => switchTab('progress');
  }

  // Student Profile Save
  $('#profileForm').onsubmit = async (e) => {
    e.preventDefault();
    const profile = {
      name: $('#profName').value.trim(),
      school: $('#profSchool').value.trim(),
      boardYear: $('#profBoardYear').value.trim() || '2026-27',
      targetScore: $('#profTarget').value.trim(),
      subjectsNote: $('#profSubjects').value.trim()
    };
    state.userState.profile = profile;
    writeLocalUserState(state.userState);
    if (isPrivateServerSyncAllowed()) {
      await api('/api/user-state/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile })
      });
    }
    populateProfileForm();
    $('#profSavedStatus').textContent = 'Saved ✓';
    if ($('#sbNameInput')) $('#sbNameInput').value = profile.name;
    if ($('#sbSchoolInput')) $('#sbSchoolInput').value = profile.school;
    syncMyStreakToBoard(true).catch(() => {});
    showToast('Your student profile & info have been saved!');
  };

  // Export JSON Backup
  $('#exportInfoBtn').onclick = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      app: 'CBSE Class 12 PaperHub',
      userState: state.userState
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug = (state.userState.profile?.name || 'student').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    a.href = url;
    a.download = `cbse12-study-info-${slug}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup file downloaded!');
  };

  // Restore JSON Backup
  $('#importInfoFile').onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const imported = parsed.userState || parsed;
      if (!imported || typeof imported !== 'object') throw new Error('Invalid backup format');
      state.userState = {
        ...state.userState,
        ...imported,
        profile: { ...(state.userState.profile || {}), ...(imported.profile || {}) },
        videos: imported.videos || state.userState.videos || {}
      };
      writeLocalUserState(state.userState);
      if (isPrivateServerSyncAllowed()) {
        await api('/api/user-state/preferences', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ stream: state.userState.stream, profile: state.userState.profile })
        });
      }
      populateProfileForm();
      renderQuickStats();
      renderPapers();
      renderTracker();
      showToast('Your saved info was restored!');
    } catch (err) {
      showToast(`Restore failed: ${err.message}`);
    } finally {
      e.target.value = '';
    }
  };

  // Private Cross-Device Sync Key
  $('#genSyncKeyBtn').onclick = () => {
    const key = generateSyncKey();
    $('#syncKeyInput').value = key;
    localStorage.setItem(LOCAL_SYNC_KEY_STORAGE, key);
    showToast(`Generated Sync Key: ${key} — click Save to Sync Key!`);
  };

  $('#cloudSaveBtn').onclick = async () => {
    const syncKey = $('#syncKeyInput').value.trim();
    if (syncKey.length < 6) return showToast('Enter a Sync Key of at least 6 characters.');
    localStorage.setItem(LOCAL_SYNC_KEY_STORAGE, syncKey);
    try {
      await api('/api/profile/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ syncKey, state: state.userState })
      });
      showToast('All your info saved to your Sync Key!');
    } catch (err) {
      showToast(`Save failed: ${err.message}`);
    }
  };

  $('#cloudLoadBtn').onclick = async () => {
    const syncKey = $('#syncKeyInput').value.trim();
    if (syncKey.length < 6) return showToast('Enter your Sync Key (min 6 characters).');
    localStorage.setItem(LOCAL_SYNC_KEY_STORAGE, syncKey);
    try {
      const resp = await api('/api/profile/load', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ syncKey })
      });
      state.userState = { ...state.userState, ...resp.state };
      writeLocalUserState(state.userState);
      populateProfileForm();
      renderQuickStats();
      renderPapers();
      renderTracker();
      showToast('Loaded your saved profile & study progress!');
    } catch (err) {
      showToast(`Load failed: ${err.message}`);
    }
  };

  // Theme toggle (defaults to dark cosmic theme)
  const savedTheme = localStorage.getItem('cbsehub_theme') || 'dark';
  document.documentElement.setAttribute('data-theme', savedTheme);
  $('#themeToggleBtn').textContent = savedTheme === 'dark' ? '☀️' : '🌙';
  $('#themeToggleBtn').onclick = () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('cbsehub_theme', next);
    $('#themeToggleBtn').textContent = next === 'dark' ? '☀️' : '🌙';
  };

  // Class 10 / Class 12 switcher
  if ($('#classSwitcher')) {
    $('#classSwitcher').onclick = async (e) => {
      const btn = e.target.closest('.cls-btn');
      if (!btn) return;
      const nextClass = btn.dataset.class === '10' ? '10' : '12';
      if (state.filters.classLevel === nextClass) return;
      state.filters.classLevel = nextClass;
      state.filters.stream = 'all';
      state.filters.subject = '';
      state.pageLimit = 36;
      state.videoFilters.subject = '';
      localStorage.setItem('apex_class_level', nextClass);
      state.userState.classLevel = nextClass;
      writeLocalUserState(state.userState);

      applyClassLevelUI();
      populateFilterDropdowns();
      renderQuickStats();
      renderSubjectDock();
      renderHeroWidgets();
      renderPapers();
      populateVideoSubjectSelect();
      renderVideos();
      loadAlternativeSources($('#altSubjectFilter')?.value?.trim() || '');
      showToast(`Switched to CBSE Class ${nextClass}!`);
    };
  }

  // Hero interactive controls
  if ($('#examDatePicker')) {
    $('#examDatePicker').onchange = (e) => {
      if (e.target.value) {
        localStorage.setItem('apex12_exam_date', e.target.value);
        renderHeroWidgets();
      }
    };
  }
  if ($('#surprisePaperBtn')) {
    $('#surprisePaperBtn').onclick = () => {
      const pool = getFilteredPapers().filter((p) => getPaperTracking(p.id).status !== 'solved');
      const list = pool.length ? pool : getFilteredPapers();
      if (!list.length) return showToast('No papers match your current filters!');
      const pick = list[Math.floor(Math.random() * Math.min(list.length, 40))];
      showToast(`🎲 Starting: ${pick.title}`);
      openWorkspace(pick.id);
    };
  }
  if ($('#jumpVideosBtn')) $('#jumpVideosBtn').onclick = () => switchTab('videos');
  if ($('#jumpUploadBtn')) {
    $('#jumpUploadBtn').onclick = () => {
      switchTab('progress');
      setTimeout(() => $('#uploadTitle')?.focus(), 100);
    };
  }
  if ($('#toggleMoreFiltersBtn') && $('#advancedFiltersBox')) {
    $('#toggleMoreFiltersBtn').onclick = () => {
      const hidden = $('#advancedFiltersBox').classList.toggle('hidden');
      $('#toggleMoreFiltersBtn').textContent = hidden ? '⚙ More Filters' : '⚙ Hide Filters';
    };
  }
  if ($('#subjectDock')) {
    $('#subjectDock').onclick = (e) => {
      const btn = e.target.closest('.dock-tile');
      if (!btn) return;
      const subj = btn.dataset.dockSubj;
      state.filters.subject = state.filters.subject === subj ? '' : subj;
      if ($('#subjectSelect')) $('#subjectSelect').value = state.filters.subject;
      state.pageLimit = 36;
      renderSubjectDock();
      renderPapers();
    };
  }
  if ($('#clearFiltersBtn')) {
    $('#clearFiltersBtn').onclick = () => {
      state.filters = {
        classLevel: state.filters.classLevel || '12',
        stream: 'all', category: 'ALL', subject: '', year: '', status: '',
        search: '', onlyBookmarked: false, onlyCached: false, onlyWithMs: false
      };
      if ($('#searchInput')) $('#searchInput').value = '';
      if ($('#subjectSelect')) $('#subjectSelect').value = '';
      if ($('#yearSelect')) $('#yearSelect').value = '';
      if ($('#statusSelect')) $('#statusSelect').value = '';
      $('#onlyBookmarked').checked = false;
      $('#onlyCached').checked = false;
      $('#onlyWithMs').checked = false;
      applyClassLevelUI();
      $$('#categoryPills .pill').forEach((p) => p.classList.toggle('active', p.dataset.cat === 'ALL'));
      renderSubjectDock();
      renderPapers();
    };
  }

  // Sync Live CBSE
  $('#syncBtn').onclick = async () => {
    const btn = $('#syncBtn');
    btn.disabled = true;
    btn.textContent = '↻ Syncing...';
    try {
      const res = await api('/api/sync', { method: 'POST' });
      showToast(`Synced ${res.totalCount} official CBSE resources!`);
      await loadAllData();
    } catch (err) {
      showToast(`Sync failed: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = '↻ Sync Live CBSE';
    }
  };

  // Stream & category pills
  $('#streamPills').onclick = async (e) => {
    const btn = e.target.closest('.pill');
    if (!btn) return;
    state.filters.stream = btn.dataset.stream;
    state.pageLimit = 36;
    $$('#streamPills .pill').forEach((p) => p.classList.toggle('active', p === btn));
    renderPapers();
    state.userState.stream = state.filters.stream;
    writeLocalUserState(state.userState);
    if (isPrivateServerSyncAllowed()) {
      await api('/api/user-state/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stream: state.filters.stream })
      });
    }
  };

  $('#categoryPills').onclick = (e) => {
    const btn = e.target.closest('.pill');
    if (!btn) return;
    state.filters.category = btn.dataset.cat;
    state.pageLimit = 36;
    $$('#categoryPills .pill').forEach((p) => p.classList.toggle('active', p === btn));
    renderPapers();
  };

  $('#searchInput').oninput = (e) => { state.filters.search = e.target.value; state.pageLimit = 36; renderPapers(); };
  $('#subjectSelect').onchange = (e) => {
    state.filters.subject = e.target.value;
    state.pageLimit = 36;
    renderSubjectDock();
    renderPapers();
  };
  $('#yearSelect').onchange = (e) => { state.filters.year = e.target.value; state.pageLimit = 36; renderPapers(); };
  $('#statusSelect').onchange = (e) => { state.filters.status = e.target.value; state.pageLimit = 36; renderPapers(); };
  $('#onlyBookmarked').onchange = (e) => { state.filters.onlyBookmarked = e.target.checked; renderPapers(); };
  $('#onlyCached').onchange = (e) => { state.filters.onlyCached = e.target.checked; renderPapers(); };
  $('#onlyWithMs').onchange = (e) => { state.filters.onlyWithMs = e.target.checked; renderPapers(); };
  $('#loadMoreBtn').onclick = () => { state.pageLimit += 36; renderPapers(); };

  // Card clicks
  $('#papersGrid').onclick = async (e) => {
    const card = e.target.closest('.paper-card');
    if (!card) return;
    const id = card.dataset.id;
    const actionBtn = e.target.closest('[data-action]');
    if (!actionBtn) return;

    const action = actionBtn.dataset.action;
    const paper = state.catalog.find((p) => p.id === id);
    if (!paper) return;

    if (action === 'study') {
      openWorkspace(id);
    } else if (action === 'bookmark') {
      const tr = getPaperTracking(id);
      await savePaperPatch(id, { bookmarked: !tr.bookmarked });
      renderPapers();
      renderTracker();
    } else if (action === 'cache') {
      actionBtn.disabled = true;
      actionBtn.textContent = 'Saving...';
      try {
        await api('/api/cache-asset', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: paper.paperUrl })
        });
        if (paper.markingSchemeUrl) {
          await api('/api/cache-asset', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: paper.markingSchemeUrl })
          }).catch(() => {});
        }
        showToast('Saved for offline study!');
        await loadAllData();
      } catch (err) {
        showToast(`Save failed: ${err.message}`);
        actionBtn.disabled = false;
        actionBtn.textContent = '💾 Save';
      }
    } else if (action === 'delete') {
      state.userState.customPapers = (state.userState.customPapers || []).filter((p) => p.id !== id);
      writeLocalUserState(state.userState);
      if (isPrivateServerSyncAllowed()) {
        await api(`/api/custom-paper/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
      }
      showToast('Removed from library');
      await loadAllData();
    }
  };

  // Workspace controls
  $('#wsCloseBtn').onclick = closeWorkspace;
  $$('[data-zoom]').forEach((btn) => {
    btn.onclick = () => {
      const pane = btn.dataset.pane === 'secondary' ? 'secondary' : 'primary';
      const dir = btn.dataset.zoom === 'in' ? 0.2 : -0.2;
      const pState = state.pdfPanes[pane];
      pState.scale = Math.max(0.75, Math.min(2.5, pState.scale + dir));
      if (pState.url) renderPdfPane(pane, pState.url);
    };
  });
  if ($('#wsToggleSidebarBtn')) {
    $('#wsToggleSidebarBtn').onclick = () => {
      const body = $('.workspace-body');
      if (!body) return;
      const full = body.classList.toggle('full-viewer');
      $('#wsToggleSidebarBtn').textContent = full ? '◧ Show Notes' : '⛶ Full PDF';
    };
  }
  $('#wsVideosBtn').onclick = () => {
    const subj = state.activePaper?.subject || '';
    closeWorkspace();
    switchTab('videos');
    if (subj && $('#videoSubjectSelect')) {
      const opt = [...$('#videoSubjectSelect').options].find((o) => o.value.toLowerCase() === subj.toLowerCase());
      if (opt) {
        $('#videoSubjectSelect').value = opt.value;
        state.videoFilters.subject = opt.value;
      } else {
        $('#videoTopicInput').value = subj;
      }
      renderVideos();
    }
  };

  // Streak Board events
  if ($('#streakJoinForm')) {
    $('#streakJoinForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await syncMyStreakToBoard(false);
      } catch (err) {
        showToast(`Could not post streak: ${err.message}`);
      }
    };
  }
  if ($('#sbClassPills')) {
    $('#sbClassPills').onclick = (e) => {
      const btn = e.target.closest('.pill');
      if (!btn) return;
      state.streakBoardClass = btn.dataset.sbcls || 'all';
      $$('#sbClassPills .pill').forEach((p) => p.classList.toggle('active', p === btn));
      loadStreakBoard();
    };
  }
  if ($('#sbRefreshBtn')) {
    $('#sbRefreshBtn').onclick = () => loadStreakBoard();
  }

  // Video Classes events
  $('#videoLangPills').onclick = (e) => {
    const btn = e.target.closest('.pill');
    if (!btn) return;
    state.videoFilters.language = btn.dataset.lang;
    state.videoPageLimit = 36;
    $$('#videoLangPills .pill').forEach((p) => p.classList.toggle('active', p === btn));
    renderVideos();
  };
  $('#videoSubjectSelect').onchange = (e) => { state.videoFilters.subject = e.target.value; state.videoPageLimit = 36; renderVideos(); };
  $('#onlySavedVideos').onchange = (e) => { state.videoFilters.onlySaved = e.target.checked; state.videoPageLimit = 36; renderVideos(); };
  $('#onlyWatchedVideos').onchange = (e) => { state.videoFilters.onlyWatched = e.target.checked; state.videoPageLimit = 36; renderVideos(); };
  if ($('#videoLocalFilter')) {
    $('#videoLocalFilter').oninput = (e) => { state.videoFilters.query = e.target.value; state.videoPageLimit = 36; renderVideos(); };
  }
  if ($('#loadMoreVideosBtn')) {
    $('#loadMoreVideosBtn').onclick = () => { state.videoPageLimit += 36; renderVideos(); };
  }

  $('#videoSearchForm').onsubmit = async (e) => {
    e.preventDefault();
    const subject = $('#videoSubjectSelect').value || 'Physics';
    const language = state.videoFilters.language === 'all' ? 'english' : state.videoFilters.language;
    const topic = $('#videoTopicInput').value.trim();
    const mode = $('#videoModeSelect').value;

    const btn = $('#videoSearchBtn');
    btn.disabled = true;
    btn.textContent = 'Searching...';
    try {
      const resp = await api(`/api/videos/search?classLevel=${encodeURIComponent(state.filters.classLevel)}&subject=${encodeURIComponent(subject)}&language=${encodeURIComponent(language)}&topic=${encodeURIComponent(topic)}&mode=${encodeURIComponent(mode)}`);
      if (resp.items?.length) {
        const existingIds = new Set(resp.items.map((x) => x.id));
        state.videos = [...resp.items, ...state.videos.filter((v) => !existingIds.has(v.id))];
        if (state.videoFilters.language === 'all') {
          state.videoFilters.language = language;
          $$('#videoLangPills .pill').forEach((p) => p.classList.toggle('active', p.dataset.lang === language));
        }
        renderVideos();
        showToast(`Loaded ${resp.items.length} YouTube classes for ${subject} (${language})!`);
      } else {
        showToast('No direct video results returned — try broader chapter keywords.');
      }
    } catch (err) {
      showToast(`Video search failed: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = '🔍 Find on YouTube';
    }
  };

  $('#videosGrid').onclick = (e) => {
    const card = e.target.closest('.video-card');
    if (!card) return;
    const vid = card.dataset.vid;
    const act = e.target.closest('[data-vaction]')?.dataset.vaction;
    if (!act) return;
    if (act === 'play') openVideoPlayer(vid);
    else if (act === 'save') {
      const tr = getVideoTracking(vid);
      saveVideoPatch(vid, { saved: !tr.saved });
      renderVideos();
    }
  };

  $('#vmCloseBtn').onclick = closeVideoPlayer;
  $('#vmWatchedBtn').onclick = () => {
    if (!state.activeVideo) return;
    const next = !getVideoTracking(state.activeVideo.id).watched;
    saveVideoPatch(state.activeVideo.id, { watched: next });
    $('#vmWatchedBtn').textContent = next ? '✓ Watched' : '✓ Mark Watched';
  };
  $('#vmSaveBtn').onclick = () => {
    if (!state.activeVideo) return;
    const next = !getVideoTracking(state.activeVideo.id).saved;
    saveVideoPatch(state.activeVideo.id, { saved: next });
    $('#vmSaveBtn').textContent = next ? '★ Saved' : '☆ Save Class';
  };
  let vmTimer = null;
  $('#vmNotesInput').oninput = () => {
    if (!state.activeVideo) return;
    $('#vmSaveNotice').textContent = 'Saving...';
    clearTimeout(vmTimer);
    vmTimer = setTimeout(() => {
      saveVideoPatch(state.activeVideo.id, { notes: $('#vmNotesInput').value });
      $('#vmSaveNotice').textContent = 'Saved ✓';
    }, 450);
  };
  $$('.ws-tab').forEach((t) => {
    t.onclick = () => switchWorkspaceView(t.dataset.view);
  });

  $('#wsCacheBtn').onclick = async () => {
    if (!state.activePaper) return;
    $('#wsCacheBtn').disabled = true;
    try {
      await api('/api/cache-asset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: state.activePaper.paperUrl })
      });
      if (state.activePaper.markingSchemeUrl) {
        await api('/api/cache-asset', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: state.activePaper.markingSchemeUrl })
        }).catch(() => {});
      }
      showToast('Saved offline inside downloads/!');
      await loadAllData();
    } catch (err) {
      showToast(err.message);
    } finally {
      $('#wsCacheBtn').disabled = false;
    }
  };

  // Workspace notes & status auto-save
  let noteTimer = null;
  const persistWsFields = async () => {
    if (!state.activePaper) return;
    $('#wsSaveNotice').textContent = 'Saving...';
    await savePaperPatch(state.activePaper.id, {
      status: $('#wsStatusSelect').value,
      score: $('#wsScoreInput').value,
      maxMarks: $('#wsMaxMarksInput').value,
      notes: $('#wsNotesInput').value
    });
    $('#wsSaveNotice').textContent = 'Saved ✓';
  };
  $('#wsStatusSelect').onchange = persistWsFields;
  $('#wsScoreInput').oninput = () => { clearTimeout(noteTimer); noteTimer = setTimeout(persistWsFields, 450); };
  $('#wsMaxMarksInput').oninput = () => { clearTimeout(noteTimer); noteTimer = setTimeout(persistWsFields, 450); };
  $('#wsNotesInput').oninput = () => { clearTimeout(noteTimer); noteTimer = setTimeout(persistWsFields, 500); };

  $('#wsBookmarkBtn').onclick = async () => {
    if (!state.activePaper) return;
    const tr = getPaperTracking(state.activePaper.id);
    const next = !tr.bookmarked;
    await savePaperPatch(state.activePaper.id, { bookmarked: next });
    updateBookmarkBtn(next);
  };

  // Timer controls
  $$('.timer-presets button').forEach((b) => {
    b.onclick = () => {
      clearInterval(state.timer.intervalId);
      state.timer.running = false;
      state.timer.totalSec = Number(b.dataset.mins) * 60;
      state.timer.remainingSec = state.timer.totalSec;
      $('#timerStartBtn').textContent = '▶ Start';
      updateTimerDisplay();
    };
  });
  $('#timerStartBtn').onclick = toggleTimer;
  $('#timerResetBtn').onclick = () => {
    clearInterval(state.timer.intervalId);
    state.timer.running = false;
    state.timer.remainingSec = state.timer.totalSec;
    $('#timerStartBtn').textContent = '▶ Start';
    updateTimerDisplay();
  };
  $('#timerLogBtn').onclick = async () => {
    const spent = Math.max(60, state.timer.totalSec - state.timer.remainingSec);
    const entry = {
      paperId: state.activePaper?.id || 'custom',
      title: state.activePaper?.title || 'Practice Session',
      durationSec: spent,
      completedAt: new Date().toISOString()
    };
    state.userState.timerLogs = [entry, ...(state.userState.timerLogs || [])].slice(0, 50);
    writeLocalUserState(state.userState);
    if (isPrivateServerSyncAllowed()) {
      await api('/api/user-state/timer-log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          paperId: entry.paperId,
          title: entry.title,
          durationSec: spent
        })
      });
    }
    showToast(`Logged ${formatDuration(spent)} study session!`);
    await loadAllData();
  };

  // Other Means & Imports
  $('#webSearchForm').onsubmit = runWebSearch;
  $('#altSubjectFilter').oninput = (e) => loadAlternativeSources(e.target.value.trim());

  $('#importUrlForm').onsubmit = async (e) => {
    e.preventDefault();
    try {
      let createdItem;
      if (isPrivateServerSyncAllowed()) {
        const resp = await api('/api/custom-paper/url', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            classLevel: state.filters.classLevel,
            title: $('#importTitle').value,
            subject: $('#importSubject').value,
            year: $('#importYear').value,
            paperUrl: $('#importPaperUrl').value,
            markingSchemeUrl: $('#importMsUrl').value || null
          })
        });
        createdItem = resp.item;
      } else {
        const subj = $('#importSubject').value.trim() || 'General';
        createdItem = {
          id: `custom-${Date.now().toString(36)}`,
          classLevel: state.filters.classLevel,
          title: $('#importTitle').value.trim(),
          subject: subj,
          streams: [],
          category: 'CUSTOM',
          categoryLabel: 'My Imported URL',
          session: $('#importYear').value.trim() || '2026',
          year: Number($('#importYear').value) || 2026,
          medium: 'English',
          source: 'Imported URL (Private)',
          fileType: /\.zip$/i.test($('#importPaperUrl').value) ? 'zip' : 'pdf',
          paperUrl: $('#importPaperUrl').value.trim(),
          markingSchemeUrl: $('#importMsUrl').value.trim() || null
        };
        state.userState.customPapers = [createdItem, ...(state.userState.customPapers || [])];
        writeLocalUserState(state.userState);
      }
      e.target.reset();
      showToast('Paper added to your Library!');
      await loadAllData();
      openWorkspace(createdItem.id);
    } catch (err) {
      showToast(`Import failed: ${err.message}`);
    }
  };

  $('#uploadForm').onsubmit = async (e) => {
    e.preventDefault();
    const pdfFile = $('#uploadPdfFile').files[0];
    if (!pdfFile) return;
    const msFile = $('#uploadMsFile').files[0];

    try {
      let createdItem;
      if (isPrivateServerSyncAllowed()) {
        const fileBase64 = await readFileAsBase64(pdfFile);
        const msBase64 = msFile ? await readFileAsBase64(msFile) : null;
        const resp = await api('/api/custom-paper/upload', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            classLevel: state.filters.classLevel,
            title: $('#uploadTitle').value,
            subject: $('#uploadSubject').value,
            session: $('#uploadSession').value,
            fileName: pdfFile.name,
            fileBase64,
            msFileName: msFile?.name || null,
            msBase64
          })
        });
        createdItem = resp.item;
      } else {
        const pid = `idb-qp-${Date.now()}`;
        await putBrowserPdf(pid, pdfFile);
        let msUrl = null;
        if (msFile) {
          const mid = `idb-ms-${Date.now()}`;
          await putBrowserPdf(mid, msFile);
          msUrl = `idb://${mid}`;
        }
        createdItem = {
          id: `upload-${Date.now().toString(36)}`,
          classLevel: state.filters.classLevel,
          title: $('#uploadTitle').value.trim(),
          subject: $('#uploadSubject').value.trim() || 'General',
          streams: [],
          category: 'CUSTOM',
          categoryLabel: 'My Uploaded Paper',
          session: $('#uploadSession').value.trim() || 'Pre-Board',
          year: new Date().getFullYear(),
          medium: 'English',
          source: 'Browser Private Storage',
          fileType: 'pdf',
          paperUrl: `idb://${pid}`,
          markingSchemeUrl: msUrl
        };
        state.userState.customPapers = [createdItem, ...(state.userState.customPapers || [])];
        writeLocalUserState(state.userState);
      }
      e.target.reset();
      showToast('Uploaded to your private Study Library!');
      await loadAllData();
      openWorkspace(createdItem.id);
    } catch (err) {
      showToast(`Upload failed: ${err.message}`);
    }
  };
}

async function loadVideoCatalog() {
  const data = await api('/api/videos/catalog');
  state.videos = (data.items || []).map((v) => ({ ...v, classLevel: v.classLevel || '12' }));
  state.videoSubjectsByClass = data.subjectsByClass || {
    '12': (data.subjects || []).map((s) => s),
    '10': []
  };
  populateVideoSubjectSelect();
  renderVideos();
}

function populateVideoSubjectSelect() {
  const cls = state.filters.classLevel;
  const list = (state.videoSubjectsByClass?.[cls] || []).map((s) => s.name);
  const sel = $('#videoSubjectSelect');
  if (sel) {
    const prev = sel.value;
    sel.innerHTML = '<option value="">All Subjects</option>' +
      list.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
    sel.value = list.includes(prev) ? prev : '';
  }
}

function getVideoTracking(id) {
  return state.userState.videos?.[id] || { watched: false, saved: false, notes: '' };
}

function saveVideoPatch(videoId, patch) {
  state.userState.videos = state.userState.videos || {};
  state.userState.videos[videoId] = {
    ...getVideoTracking(videoId),
    ...patch,
    updatedAt: new Date().toISOString()
  };
  writeLocalUserState(state.userState);
  recordStudyActivity();
}

function getFilteredVideos() {
  const vf = state.videoFilters;
  const q = (vf.query || '').trim().toLowerCase();
  return state.videos.filter((v) => {
    if ((v.classLevel || '12') !== state.filters.classLevel) return false;
    if (vf.language !== 'all' && v.language !== vf.language) return false;
    if (vf.subject && v.subject !== vf.subject) return false;
    const tr = getVideoTracking(v.id);
    if (vf.onlySaved && !tr.saved) return false;
    if (vf.onlyWatched && !tr.watched) return false;
    if (q) {
      const hay = `${v.title} ${v.channel} ${v.subject} ${v.language}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderVideos() {
  const grid = $('#videosGrid');
  if (!grid) return;
  const list = getFilteredVideos();
  const visible = list.slice(0, state.videoPageLimit || 36);
  $('#videoResultsCount').textContent = `Showing ${visible.length} of ${list.length} video classes (${state.videoFilters.language === 'all' ? 'All 4 Languages' : state.videoFilters.language.toUpperCase()})`;
  if ($('#loadMoreVideosBtn')) {
    $('#loadMoreVideosBtn').classList.toggle('hidden', visible.length >= list.length);
  }

  if (!visible.length) {
    grid.innerHTML = `
      <div class="panel-card" style="grid-column: 1 / -1; text-align:center; padding:30px;">
        <h3>No cached video classes match this filter</h3>
        <p class="muted">Select a subject and language above and click <b>🔍 Find on YouTube</b> to fetch live classes immediately.</p>
      </div>`;
    return;
  }

  const langLabels = { english: 'English', hindi: 'Hindi', malayalam: 'Malayalam', tamil: 'Tamil' };
  grid.innerHTML = visible.map((v) => {
    const tr = getVideoTracking(v.id);
    const thumb = v.thumbnail || `https://i.ytimg.com/vi/${escapeHtml(v.videoId || '')}/hqdefault.jpg`;
    return `
      <article class="video-card" data-vid="${escapeHtml(v.id)}">
        <div class="video-thumb-wrap" data-vaction="play">
          ${thumb ? `<img src="${escapeHtml(thumb)}" alt="${escapeHtml(v.title)}" loading="lazy" />` : ''}
          ${v.duration ? `<span class="video-duration">${escapeHtml(v.duration)}</span>` : ''}
        </div>
        <div class="video-card-body">
          <div>
            <div class="card-badges" style="margin-bottom:6px;">
              <span class="badge">${escapeHtml(langLabels[v.language] || v.language)}</span>
              <span class="mini-tag">${escapeHtml(v.subject)}</span>
              ${tr.watched ? '<span class="badge badge-qb">✓ Watched</span>' : ''}
            </div>
            <h3 class="paper-title">${escapeHtml(v.title)}</h3>
            <p class="muted" style="margin-top:4px;">📺 ${escapeHtml(v.channel)} ${v.views ? `• ${escapeHtml(v.views)}` : ''}</p>
          </div>
          <div class="card-actions">
            <button class="btn btn-primary btn-sm" data-vaction="play">▶ Watch Class</button>
            <button class="btn btn-ghost btn-sm" data-vaction="save" title="Save class">${tr.saved ? '★' : '☆'}</button>
            <a class="btn btn-secondary btn-sm" href="${escapeHtml(v.watchUrl)}" target="_blank" rel="noopener noreferrer">↗ YT</a>
          </div>
        </div>
      </article>
    `;
  }).join('');
}

function openVideoPlayer(videoId) {
  const video = state.videos.find((v) => v.id === videoId);
  if (!video) return;
  state.activeVideo = video;
  const tr = getVideoTracking(video.id);

  $('#vmLangBadge').textContent = (video.language || 'english').toUpperCase();
  $('#vmTitle').textContent = video.title;
  $('#vmMeta').textContent = `${video.subject} • ${video.channel}${video.duration ? ` • ${video.duration}` : ''}`;
  $('#vmYtLink').href = video.watchUrl;
  $('#vmIframe').src = video.embedUrl;
  $('#vmNotesInput').value = tr.notes || '';
  $('#vmWatchedBtn').textContent = tr.watched ? '✓ Watched' : '✓ Mark Watched';
  $('#vmSaveBtn').textContent = tr.saved ? '★ Saved' : '☆ Save Class';

  $('#videoModal').classList.remove('hidden');
  document.body.style.overflow = 'hidden';
}

function closeVideoPlayer() {
  $('#videoModal').classList.add('hidden');
  $('#vmIframe').src = 'about:blank';
  document.body.style.overflow = '';
  state.activeVideo = null;
  renderVideos();
}

window.openWorkspace = openWorkspace;

(async function init() {
  bindEvents();
  updateTimerDisplay();
  await Promise.all([loadAllData(), loadAlternativeSources(), loadVideoCatalog()]);
  await syncMyStreakToBoard(true).catch(() => {});
  loadStreakBoard().catch(() => {});
})();
