import crypto from 'node:crypto';
import { scrapeAllKVS } from './kvs-scraper.mjs';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const STREAM_SUBJECTS = {
  pcm: ['Physics', 'Chemistry', 'Mathematics', 'Applied Mathematics', 'Computer Science', 'Informatics Practices', 'English Core', 'Physical Education', 'Engineering Graphics'],
  pcb: ['Physics', 'Chemistry', 'Biology', 'Biotechnology', 'Psychology', 'Mathematics', 'English Core', 'Physical Education'],
  commerce: ['Accountancy', 'Business Studies', 'Economics', 'Mathematics', 'Applied Mathematics', 'Entrepreneurship', 'Informatics Practices', 'English Core', 'Legal Studies'],
  humanities: ['History', 'Political Science', 'Geography', 'Sociology', 'Psychology', 'Economics', 'Legal Studies', 'Fine Arts', 'Home Science', 'English Core', 'Hindi Core', 'Hindi Elective']
};

export const CLASS10_GROUPS = {
  core10: ['Mathematics', 'Mathematics Standard', 'Mathematics Basic', 'Science', 'Social Science', 'English Language & Literature', 'English', 'Hindi Course A', 'Hindi Course B', 'Hindi'],
  lang10: ['English Language & Literature', 'English', 'Hindi Course A', 'Hindi Course B', 'Sanskrit', 'French', 'German', 'Spanish'],
  skill10: ['Information Technology', 'Artificial Intelligence', 'Computer Applications', 'Data Science', 'Retail', 'Financial Markets', 'Tourism', 'Automotive']
};

const SUBJECT_ALIASES = new Map([
  ['math', 'Mathematics'],
  ['maths', 'Mathematics'],
  ['mathemathics', 'Mathematics'],
  ['mathematics', 'Mathematics'],
  ['mathematics standard', 'Mathematics Standard'],
  ['maths standard', 'Mathematics Standard'],
  ['mathematics basic', 'Mathematics Basic'],
  ['maths basic', 'Mathematics Basic'],
  ['science', 'Science'],
  ['social science', 'Social Science'],
  ['sst', 'Social Science'],
  ['english', 'English'],
  ['english l', 'English Language & Literature'],
  ['english lang lit', 'English Language & Literature'],
  ['english language and literature', 'English Language & Literature'],
  ['hindi a', 'Hindi Course A'],
  ['hindi course a', 'Hindi Course A'],
  ['hindi b', 'Hindi Course B'],
  ['hindi course b', 'Hindi Course B'],
  ['computer applications', 'Computer Applications'],
  ['applied math', 'Applied Mathematics'],
  ['applied maths', 'Applied Mathematics'],
  ['applied mathematics', 'Applied Mathematics'],
  ['physics', 'Physics'],
  ['chemistry', 'Chemistry'],
  ['biology', 'Biology'],
  ['biotechnology', 'Biotechnology'],
  ['accountancy', 'Accountancy'],
  ['accountnacy', 'Accountancy'],
  ['business studies', 'Business Studies'],
  ['bst', 'Business Studies'],
  ['economics', 'Economics'],
  ['computer science', 'Computer Science'],
  ['cs', 'Computer Science'],
  ['informatics practices', 'Informatics Practices'],
  ['ip', 'Informatics Practices'],
  ['english core', 'English Core'],
  ['english elective', 'English Elective'],
  ['hindi core', 'Hindi Core'],
  ['hindi elective', 'Hindi Elective'],
  ['history', 'History'],
  ['political science', 'Political Science'],
  ['pol science', 'Political Science'],
  ['geography', 'Geography'],
  ['sociology', 'Sociology'],
  ['psychology', 'Psychology'],
  ['physical education', 'Physical Education'],
  ['pe', 'Physical Education'],
  ['entrepreneurship', 'Entrepreneurship'],
  ['legal studies', 'Legal Studies'],
  ['home science', 'Home Science'],
  ['engineering graphics', 'Engineering Graphics'],
  ['artificial intelligence', 'Artificial Intelligence'],
  ['data science', 'Data Science'],
  ['information technology', 'Information Technology'],
  ['painting', 'Painting'],
  ['commercial art', 'Commercial Art'],
  ['commercial art theory', 'Commercial Art']
]);

export function cleanText(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeSubject(raw) {
  let s = cleanText(raw)
    .replace(/\.(pdf|zip)$/i, '')
    .replace(/^(8\d\d|4\d\d|1\d\d)_/, '')
    .replace(/[_-]?(SQP|MS|PQ|PQMS|XII|X|12|10|QP)(?:_hi)?$/gi, '')
    .replace(/[_-](0\d\d|1\d\d|3\d\d|4\d\d|8\d\d)$/g, '')
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();

  s = s.replace(/\bPol\s*Science\b/i, 'Political Science')
       .replace(/\bComp\s*Sci\b/i, 'Computer Science')
       .replace(/\bSocial\s*Sci\b/i, 'Social Science')
       .replace(/\bEdu\b$/i, 'Education');

  const key = s.toLowerCase();
  if (SUBJECT_ALIASES.has(key)) return SUBJECT_ALIASES.get(key);

  return s.replace(/\b\w+/g, (w) => {
    if (/^(and|of|in|for|the|to)$/i.test(w)) return w.toLowerCase();
    return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  });
}

export function subjectKey(subject) {
  return normalizeSubject(subject).toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function inferStreams(subject, classLevel = '12') {
  const norm = normalizeSubject(subject);
  const groups = classLevel === '10' ? CLASS10_GROUPS : STREAM_SUBJECTS;
  const matched = [];
  for (const [key, list] of Object.entries(groups)) {
    if (list.includes(norm)) matched.push(key);
  }
  return matched;
}

function makeId(prefix, unique) {
  const hash = crypto.createHash('sha1').update(unique).digest('hex').slice(0, 10);
  return `${prefix}-${hash}`;
}

function resolveUrl(base, href) {
  try {
    return new URL(href, base).toString();
  } catch {
    return href;
  }
}

async function fetchHtml(url, timeoutMs = 25000) {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return await res.text();
}

export async function scrapeAcademicSQPs() {
  const base = 'https://cbseacademic.nic.in/';
  const [homeHtml, archHtml] = await Promise.all([
    fetchHtml(base),
    fetchHtml(resolveUrl(base, 'sqp_archive.html')).catch(() => '')
  ]);

  const classConfigs = [
    { classTag: 'XII', classLevel: '12', prefix: 'sqp' },
    { classTag: 'X', classLevel: '10', prefix: 'sqp10' }
  ];

  const items = [];
  const errors = [];

  for (const cfg of classConfigs) {
    const pages = new Set([
      `SQP_CLASS${cfg.classTag}_2026-27.html`,
      `SQP_CLASS${cfg.classTag}_2025-26.html`,
      `SQP_CLASS${cfg.classTag}_2024-25.html`,
      `SQP_CLASS${cfg.classTag}_2023-24.html`,
      `SQP_CLASS${cfg.classTag}_2022-23.html`,
      `SQP_CLASS${cfg.classTag}_2021-22.html`,
      `SQP_CLASS${cfg.classTag}_2020-21.html`
    ]);

    const rx = new RegExp(`href=["'](SQP_CLASS${cfg.classTag}_[^"']+\\.html)["']`, 'gi');
    for (const src of [homeHtml, archHtml]) {
      for (const m of src.matchAll(rx)) pages.add(m[1]);
    }

    for (const page of [...pages].sort().reverse()) {
      const pageUrl = resolveUrl(base, page);
      const sessionMatch = page.match(/(\d{4}-\d{2})/);
      const session = sessionMatch ? sessionMatch[1] : 'Archive';
      const yearNum = sessionMatch ? parseInt(sessionMatch[1].slice(0, 4), 10) + 1 : 2020;

      try {
        const html = await fetchHtml(pageUrl);
        const rows = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
        for (const row of rows) {
          const tds = [...row.matchAll(/<td[\s\S]*?<\/td>/gi)].map((m) => m[0]);
          if (tds.length < 2) continue;

          const subjectRaw = cleanText(tds[0]);
          if (!subjectRaw || /^subject$/i.test(subjectRaw)) continue;

          const links = [...row.matchAll(/href=["']([^"']+\.pdf)["'][^>]*>([\s\S]*?)<\/a>/gi)]
            .map((m) => ({
              url: resolveUrl(pageUrl, m[1]),
              label: cleanText(m[2]),
              href: m[1]
            }))
            .filter((l) => !/error\.pdf$/i.test(l.href));

          if (!links.length) continue;

          const sqpEn = links.find((l) => /SQP/i.test(l.label + l.href) && !/_hi\.pdf$/i.test(l.href));
          const msEn = links.find((l) => /MS/i.test(l.label + l.href) && !/_hi\.pdf$/i.test(l.href));
          const sqpHi = links.find((l) => /_hi\.pdf$/i.test(l.href) && /SQP/i.test(l.label + l.href));
          const msHi = links.find((l) => /_hi\.pdf$/i.test(l.href) && /MS/i.test(l.label + l.href));

          const subject = normalizeSubject(subjectRaw);
          const primary = sqpEn || links[0];

          if (primary) {
            items.push({
              id: makeId(cfg.prefix, `${cfg.classLevel}-${session}-${subject}-${primary.url}`),
              classLevel: cfg.classLevel,
              title: `${subject} Sample Question Paper (${session})`,
              subject,
              subjectKey: subjectKey(subject),
              streams: inferStreams(subject, cfg.classLevel),
              category: 'SQP',
              categoryLabel: 'Official Sample Paper',
              session,
              year: yearNum,
              medium: 'English',
              source: 'CBSE Academic (cbseacademic.nic.in)',
              sourceType: 'official_sqp',
              fileType: 'pdf',
              paperUrl: primary.url,
              markingSchemeUrl: msEn?.url || null,
              modelAnswerUrl: null,
              pageUrl
            });
          }

          if (sqpHi) {
            items.push({
              id: makeId(`${cfg.prefix}-hi`, `${cfg.classLevel}-${session}-${subject}-${sqpHi.url}`),
              classLevel: cfg.classLevel,
              title: `${subject} Sample Question Paper - Hindi Medium (${session})`,
              subject,
              subjectKey: subjectKey(subject),
              streams: inferStreams(subject, cfg.classLevel),
              category: 'SQP',
              categoryLabel: 'Official Sample Paper (Hindi)',
              session,
              year: yearNum,
              medium: 'Hindi',
              source: 'CBSE Academic (cbseacademic.nic.in)',
              sourceType: 'official_sqp',
              fileType: 'pdf',
              paperUrl: sqpHi.url,
              markingSchemeUrl: msHi?.url || null,
              modelAnswerUrl: null,
              pageUrl
            });
          }
        }
      } catch (err) {
        errors.push(`${page}: ${err.message}`);
      }
    }
  }

  return { items, errors };
}

export async function scrapeAdditionalPracticeQuestions() {
  const pageUrl = 'https://cbseacademic.nic.in/additionalPQ.html';
  const html = (await fetchHtml(pageUrl)).replace(/<!--[\s\S]*?-->/g, '');
  const items = [];
  const rows = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];

  for (const row of rows) {
    const isXII = /ClassXII/i.test(row);
    const isX = /ClassX(?!I)/i.test(row);
    if (!isXII && !isX) continue;
    const classLevel = isXII ? '12' : '10';

    const tds = [...row.matchAll(/<td[\s\S]*?<\/td>/gi)].map((m) => m[0]);
    if (tds.length < 2) continue;

    const subjectRaw = cleanText(tds[0]);
    if (!subjectRaw || /^class\s*(xii|x)$/i.test(subjectRaw) || /skill\s*subjects/i.test(subjectRaw)) continue;

    const subject = normalizeSubject(subjectRaw);
    for (let colIdx = 1; colIdx < tds.length; colIdx++) {
      const cellLinks = [...tds[colIdx].matchAll(/href=["']([^"']+\.pdf)["'][^>]*>([\s\S]*?)<\/a>/gi)].map((m) => ({
        url: resolveUrl(pageUrl, m[1]),
        label: cleanText(m[2])
      }));
      const pq = cellLinks.find((l) => /PQ(?!MS)/i.test(l.label + l.url));
      const ms = cellLinks.find((l) => /MS/i.test(l.label + l.url));
      if (pq) {
        const setLabel = `Set ${colIdx}`;
        items.push({
          id: makeId(`apq${classLevel}`, `${classLevel}-${subject}-${setLabel}-${pq.url}`),
          classLevel,
          title: `${subject} Additional Practice Questions (${setLabel})`,
          subject,
          subjectKey: subjectKey(subject),
          streams: inferStreams(subject, classLevel),
          category: 'APQ',
          categoryLabel: 'Additional Practice Questions',
          session: '2023-24',
          year: 2024,
          medium: 'English',
          source: 'CBSE Academic (Additional Practice)',
          sourceType: 'official_apq',
          fileType: 'pdf',
          paperUrl: pq.url,
          markingSchemeUrl: ms?.url || null,
          modelAnswerUrl: null,
          pageUrl
        });
      }
    }
  }
  return items;
}

export async function scrapeQuestionBanks() {
  const configs = [
    { pageUrl: 'https://cbseacademic.nic.in/qbclass12.html', classLevel: '12', folder: 'ClassXII' },
    { pageUrl: 'https://cbseacademic.nic.in/qbclass10.html', classLevel: '10', folder: 'ClassX' }
  ];
  const items = [];

  for (const cfg of configs) {
    try {
      const html = await fetchHtml(cfg.pageUrl);
      const rx = new RegExp(`href=["']([^"']*QuestionBank\\/${cfg.folder}\\/[^"']+\\.pdf)["'][^>]*>([\\s\\S]*?)<\\/a>`, 'gi');
      for (const m of html.matchAll(rx)) {
        const url = resolveUrl(cfg.pageUrl, m[1]);
        const subject = normalizeSubject(cleanText(m[2]) || m[1].split('/').pop());
        items.push({
          id: makeId(`qb${cfg.classLevel}`, url),
          classLevel: cfg.classLevel,
          title: `${subject} Official CBSE Question Bank (Case & Competency)`,
          subject,
          subjectKey: subjectKey(subject),
          streams: inferStreams(subject, cfg.classLevel),
          category: 'QB',
          categoryLabel: 'CBSE Question Bank',
          session: 'Competency Bank',
          year: 2024,
          medium: 'English',
          source: 'CBSE Academic (Question Bank)',
          sourceType: 'official_qb',
          fileType: 'pdf',
          paperUrl: url,
          markingSchemeUrl: null,
          modelAnswerUrl: null,
          pageUrl: cfg.pageUrl
        });
      }
    } catch {
      // skip if one page fails
    }
  }
  return items;
}

export async function scrapeSkillSQPs() {
  const pageUrl = 'https://cbseacademic.nic.in/skill-education-sqp.html';
  const html = (await fetchHtml(pageUrl)).replace(/<!--[\s\S]*?-->/g, '');
  const items = [];
  const seen = new Set();
  const listItems = html.match(/<li[\s\S]*?<\/li>/gi) || [];

  for (const li of listItems) {
    const isXII = /(?:SQP_MS_XII|_XII_)/i.test(li);
    const isX = /(?:SQP_MS_X\/|_X_)/i.test(li);
    if (!isXII && !isX) continue;
    const classLevel = isXII ? '12' : '10';

    const links = [...li.matchAll(/href=["']([^"']*(?:SQP_MS_XII|_XII_|SQP_MS_X\/|_X_)[^"']*\.pdf)["'][^>]*>([\s\S]*?)<\/a>/gi)]
      .map((m) => ({ url: resolveUrl(pageUrl, m[1]), label: cleanText(m[2]), href: m[1] }));
    if (!links.length) continue;

    const rawLabel = cleanText(li.split(/<a/i)[0]).replace(/^\d{3}\s*[-:]\s*/, '');
    const subject = normalizeSubject(rawLabel || links[0].href.split('/').pop());
    const sqp = links.find((l) => /SQP/i.test(l.label + l.href)) || links[0];
    const ms = links.find((l) => /MS/i.test(l.label + l.href));
    if (seen.has(sqp.url)) continue;
    seen.add(sqp.url);

    const currMatch = sqp.href.match(/Curriculum(\d{2})/i);
    const yr = currMatch ? 2000 + parseInt(currMatch[1], 10) : 2026;
    const session = `${yr - 1}-${String(yr).slice(-2)}`;

    items.push({
      id: makeId(`skill-sqp${classLevel}`, sqp.url),
      classLevel,
      title: `${subject} Skill Subject Sample Paper (${session})`,
      subject,
      subjectKey: subjectKey(subject),
      streams: inferStreams(subject, classLevel),
      category: 'SQP',
      categoryLabel: 'Skill Subject SQP',
      session,
      year: yr,
      medium: 'English',
      source: 'CBSE Skill Education',
      sourceType: 'official_skill',
      fileType: 'pdf',
      paperUrl: sqp.url,
      markingSchemeUrl: ms?.url || null,
      modelAnswerUrl: null,
      pageUrl
    });
  }
  return items;
}

export async function scrapeBoardPYQsAndModels() {
  const base = 'https://www.cbse.gov.in/cbsenew/';
  const qpPage = `${base}question-paper.html`;
  const msPage = `${base}marking-scheme.html`;
  const maPage = `${base}model-answer.html`;

  const [qpHtml, msHtml, maHtml] = await Promise.all([
    fetchHtml(qpPage, 35000),
    fetchHtml(msPage, 35000).catch(() => ''),
    fetchHtml(maPage, 25000).catch(() => '')
  ]);

  // Index Marking Schemes by (classLevel, sessionFolder, subjectKey)
  const msMap = new Map();
  for (const m of msHtml.matchAll(/href=["']([^"']*marking-scheme\/([^"'/]+)\/(XII|X)\/([^"']+\.(?:zip|pdf)))["']/gi)) {
    const folder = m[2].toUpperCase();
    const classLevel = m[3].toUpperCase() === 'XII' ? '12' : '10';
    const subj = normalizeSubject(m[4].split('/').pop());
    const key = `${classLevel}::${folder}::${subjectKey(subj)}`;
    if (!msMap.has(key)) msMap.set(key, resolveUrl(msPage, m[1]));
  }

  // Index Model Answers (Toppers' Scripts)
  const maMap = new Map();
  const modelItems = [];
  for (const m of maHtml.matchAll(/href=["']([^"']*model-answer\/([^"'/]+)\/(XII|X)\/([^"']+\.pdf))["']/gi)) {
    const folder = m[2].toUpperCase();
    const classLevel = m[3].toUpperCase() === 'XII' ? '12' : '10';
    const yearMatch = folder.match(/(\d{4})/);
    const yearNum = yearMatch ? parseInt(yearMatch[1], 10) : 2026;
    const subj = normalizeSubject(m[4].split('/').pop());
    const url = resolveUrl(maPage, m[1]);
    const key = `${classLevel}::${folder}::${subjectKey(subj)}`;
    maMap.set(key, url);

    modelItems.push({
      id: makeId(`topper${classLevel}`, url),
      classLevel,
      title: `${subj} CBSE Topper Model Answer Script (${folder})`,
      subject: subj,
      subjectKey: subjectKey(subj),
      streams: inferStreams(subj, classLevel),
      category: 'TOPPER',
      categoryLabel: 'Topper Model Answer',
      session: folder,
      year: yearNum,
      medium: 'English',
      source: 'CBSE Toppers Answer Scripts (cbse.gov.in)',
      sourceType: 'official_model_answer',
      fileType: 'pdf',
      paperUrl: url,
      markingSchemeUrl: msMap.get(key) || null,
      modelAnswerUrl: url,
      pageUrl: maPage
    });
  }

  const pyqItems = [];
  const seenUrls = new Set();

  for (const m of qpHtml.matchAll(/href=["']([^"']*question-paper\/([^"'/]+)\/(XII|X)\/([^"']+\.(?:zip|pdf)))["']/gi)) {
    const relPath = m[1];
    const folder = m[2].toUpperCase();
    const classLevel = m[3].toUpperCase() === 'XII' ? '12' : '10';
    const fileName = m[4];
    const fullUrl = resolveUrl(qpPage, relPath);
    if (seenUrls.has(fullUrl)) continue;
    seenUrls.add(fullUrl);

    const isComptt = /COMPTT/i.test(folder);
    const yearMatch = folder.match(/(\d{4})/);
    const yearNum = yearMatch ? parseInt(yearMatch[1], 10) : 2022;
    const subj = normalizeSubject(fileName);
    const key = `${classLevel}::${folder}::${subjectKey(subj)}`;
    const fileType = fullUrl.toLowerCase().endsWith('.zip') ? 'zip' : 'pdf';

    pyqItems.push({
      id: makeId(`pyq${classLevel}`, fullUrl),
      classLevel,
      title: `${subj} Board Question Paper (${isComptt ? `${yearNum} Compartment` : `${yearNum} Main Exam`})`,
      subject: subj,
      subjectKey: subjectKey(subj),
      streams: inferStreams(subj, classLevel),
      category: isComptt ? 'COMPTT' : 'PYQ',
      categoryLabel: isComptt ? 'Compartment Paper' : 'Previous Year Board Paper',
      session: folder,
      year: yearNum,
      medium: 'English',
      source: 'CBSE Main Portal (cbse.gov.in)',
      sourceType: 'official_pyq',
      fileType,
      paperUrl: fullUrl,
      markingSchemeUrl: msMap.get(key) || null,
      modelAnswerUrl: maMap.get(`${classLevel}::${yearNum}::${subjectKey(subj)}`) || null,
      pageUrl: qpPage
    });
  }

  return { pyqItems, modelItems };
}

export async function syncAllOfficialCBSE() {
  const status = {};
  const allItems = [];

  const tasks = [
    ['sqp', () => scrapeAcademicSQPs()],
    ['apq', () => scrapeAdditionalPracticeQuestions()],
    ['qb', () => scrapeQuestionBanks()],
    ['skill', () => scrapeSkillSQPs()],
    ['pyq_and_models', () => scrapeBoardPYQsAndModels()],
    ['kvs', () => scrapeAllKVS()]
  ];

  const results = await Promise.allSettled(tasks.map(([, fn]) => fn()));

  for (let i = 0; i < tasks.length; i++) {
    const name = tasks[i][0];
    const res = results[i];
    if (res.status === 'fulfilled') {
      const val = res.value;
      if (name === 'sqp') {
        allItems.push(...val.items);
        status[name] = { ok: true, count: val.items.length, warnings: val.errors };
      } else if (name === 'pyq_and_models') {
        allItems.push(...val.pyqItems, ...val.modelItems);
        status.pyq = { ok: true, count: val.pyqItems.length };
        status.topper = { ok: true, count: val.modelItems.length };
      } else {
        allItems.push(...val);
        status[name] = { ok: true, count: val.length };
      }
    } else {
      status[name] = { ok: false, error: res.reason?.message || 'Unknown error', count: 0 };
    }
  }

  const catOrder = { SQP: 1, PYQ: 2, KVS: 3, APQ: 4, QB: 5, TOPPER: 6, COMPTT: 7 };
  allItems.sort((a, b) => {
    if (b.year !== a.year) return b.year - a.year;
    const ca = catOrder[a.category] || 9;
    const cb = catOrder[b.category] || 9;
    if (ca !== cb) return ca - cb;
    return a.subject.localeCompare(b.subject);
  });

  return {
    lastSyncedAt: new Date().toISOString(),
    sources: status,
    totalCount: allItems.length,
    items: allItems
  };
}
