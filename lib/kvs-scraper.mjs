import crypto from 'node:crypto';
import { cleanText, normalizeSubject, subjectKey, inferStreams } from './cbse-scraper.mjs';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function makeId(prefix, unique) {
  return `${prefix}-${crypto.createHash('sha1').update(unique).digest('hex').slice(0, 10)}`;
}

async function fetchHtml(url, timeoutMs = 20000) {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return await res.text();
}

function toDirectDriveDownload(href) {
  const m1 = href.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i);
  if (m1) return `https://drive.google.com/uc?export=download&id=${m1[1]}`;
  const m2 = href.match(/drive\.google\.com\/open\?id=([a-zA-Z0-9_-]+)/i);
  if (m2) return `https://drive.google.com/uc?export=download&id=${m2[1]}`;
  return href;
}

function extractSubjectFromText(text, fallbackSubject = 'General') {
  const cleaned = cleanText(text)
    .replace(/\b(Class|XII|X|PB|PT|UT|SQP|MS|Pre[- ]?Board|Periodic Test|Monthly Test|Half Yearly|Sample|Question Paper|20\d{2}-\d{2}|20\d{2}|Set\s*\d+|I{1,3})\b/gi, ' ')
    .replace(/[-_()[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (/^c\.?s\b/i.test(cleaned)) return 'Computer Science';
  if (/^i\.?p\b/i.test(cleaned)) return 'Informatics Practices';
  if (/^b\.?st|bus\.?\s*st/i.test(cleaned)) return 'Business Studies';
  if (/^sst\b/i.test(cleaned)) return 'Social Science';
  if (/^pol\.?\s*sc/i.test(cleaned)) return 'Political Science';
  if (/^maths?\s*\(basic\)/i.test(text)) return 'Mathematics Basic';
  if (/^maths?\s*\(stand/i.test(text)) return 'Mathematics Standard';
  if (/^ai\b|artif/i.test(cleaned)) return 'Artificial Intelligence';
  if (/english\s*comm/i.test(text)) return 'English';
  if (/hindi\s*a\b/i.test(text)) return 'Hindi Course A';
  if (/hindi\s*b\b/i.test(text)) return 'Hindi Course B';

  const norm = normalizeSubject(cleaned || fallbackSubject);
  return norm || fallbackSubject;
}

function extractYearAndSession(text) {
  const mSess = text.match(/(20\d{2}-\d{2})/);
  if (mSess) {
    return {
      session: mSess[1],
      year: parseInt(mSess[1].slice(0, 4), 10) + 1
    };
  }
  const mYr = text.match(/(20\d{2})/);
  if (mYr) {
    return { session: mYr[1], year: parseInt(mYr[1], 10) };
  }
  return { session: '2025-26', year: 2026 };
}

export async function scrapeKvsBhopalSupport() {
  const items = [];
  const seen = new Set();

  // 1. PYQP compilation page
  try {
    const pyqUrl = 'https://kvsbhopalesupport.in/pages/SM/PYQP.html';
    const html = await fetchHtml(pyqUrl);
    for (const m of html.matchAll(/href=["']([^"']+\.pdf)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      const url = new URL(m[1], pyqUrl).toString();
      const text = cleanText(m[2]);
      if (/^IX\b|\bClass IX\b/i.test(text) || seen.has(url)) continue;
      seen.add(url);
      const classLevel = /\bXII\b/i.test(text) ? '12' : /\bX\b/i.test(text) ? '10' : null;
      if (!classLevel) continue;

      items.push({
        id: makeId('kvs-bhopal', url),
        classLevel,
        title: `KVS ${text}`,
        subject: 'All Subjects Compilation',
        subjectKey: 'allsubjects',
        streams: classLevel === '10' ? ['core10'] : ['pcm', 'pcb', 'commerce', 'humanities'],
        category: 'KVS',
        categoryLabel: 'KVS Paper / Material',
        session: '2024-25',
        year: 2025,
        medium: 'English',
        source: 'KVS RO Bhopal (kvsbhopalesupport.in)',
        sourceType: 'kvs_material',
        fileType: 'pdf',
        paperUrl: url,
        markingSchemeUrl: null,
        modelAnswerUrl: null,
        pageUrl: pyqUrl
      });
    }
  } catch {
    // ignore
  }

  // 2. Subject study material & question bank pages for Class XII & Class X
  const hubs = [
    { classLevel: '12', url: 'https://kvsbhopalesupport.in/pages/SM/xixiismsubjects.html' },
    { classLevel: '10', url: 'https://kvsbhopalesupport.in/pages/SM/ixxsmsubjects.html' }
  ];

  for (const hub of hubs) {
    try {
      const html = await fetchHtml(hub.url);
      const subPages = new Map();
      for (const m of html.matchAll(/href=["']([^"']+\.html)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
        const abs = new URL(m[1], hub.url).toString();
        const label = cleanText(m[2]).replace(/^Study Material for\s*/i, '');
        if (/xixiismsubjects|ixxsmsubjects|index\.html|PYQP\.html/i.test(abs)) continue;
        if (!subPages.has(abs) || label) subPages.set(abs, label || subPages.get(abs) || '');
      }

      await Promise.all([...subPages.entries()].map(async ([spUrl, subjLabel]) => {
        try {
          const sh = await fetchHtml(spUrl);
          const fallbackSubj = normalizeSubject(subjLabel || spUrl.split('/').pop().replace(/x?\.html$/i, ''));
          for (const m of sh.matchAll(/href=["']([^"']+\.pdf)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
            const pdfUrl = new URL(m[1], spUrl).toString();
            const linkText = cleanText(m[2]);
            // Skip Class XI or Class IX materials when scraping X & XII
            if (/\/XI\b|\bClass XI\b|^XI\s|\/IX\b|\bClass IX\b|^IX\s/i.test(decodeURIComponent(pdfUrl) + ' ' + linkText)) continue;
            if (seen.has(pdfUrl)) continue;
            seen.add(pdfUrl);

            const subject = fallbackSubj;
            const { session, year } = extractYearAndSession(linkText + ' ' + pdfUrl);

            items.push({
              id: makeId('kvs-sm', `${hub.classLevel}-${pdfUrl}`),
              classLevel: hub.classLevel,
              title: `KVS ${subject} — ${linkText || 'Question Bank & Support Material'}`,
              subject,
              subjectKey: subjectKey(subject),
              streams: inferStreams(subject, hub.classLevel),
              category: 'KVS',
              categoryLabel: 'KVS Support & QB',
              session,
              year,
              medium: /hindi version/i.test(linkText) ? 'Hindi' : 'English',
              source: 'KVS RO Bhopal (kvsbhopalesupport.in)',
              sourceType: 'kvs_material',
              fileType: 'pdf',
              paperUrl: pdfUrl,
              markingSchemeUrl: null,
              modelAnswerUrl: null,
              pageUrl: spUrl
            });
          }
        } catch {
          // ignore subpage error
        }
      }));
    } catch {
      // ignore hub error
    }
  }

  return items;
}

export async function scrapeKvsSitapurArchives() {
  const pages = [
    { classLevel: '12', url: 'https://sharadkvs11.wordpress.com/paper-class-xii/', tag: 'KVS Pre-Board / UT' },
    { classLevel: '10', url: 'https://sharadkvs11.wordpress.com/paper-class-x/', tag: 'KVS Pre-Board / PT' },
    { classLevel: '12', url: 'https://sharadkvs11.wordpress.com/cbse-sample-papers/', tag: 'KVS / CBSE Sample Paper' },
    { classLevel: '10', url: 'https://sharadkvs11.wordpress.com/cbse-sample-paper-x/', tag: 'KVS / CBSE Sample Paper' }
  ];

  const items = [];
  const seen = new Set();

  for (const pg of pages) {
    try {
      const html = await fetchHtml(pg.url);
      const links = [...html.matchAll(/href=["']([^"']*(?:\.pdf|drive\.google\.com)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)]
        .map((m) => ({
          rawUrl: m[1],
          directUrl: toDirectDriveDownload(m[1]),
          text: cleanText(m[2])
        }));

      for (let i = 0; i < links.length; i++) {
        const cur = links[i];
        if (!cur.text || /^(answer|उत्तर|उत्तर\/answer|ms|marking scheme)$/i.test(cur.text)) continue;
        if (seen.has(cur.directUrl)) continue;
        seen.add(cur.directUrl);

        // Check if immediately following link is the matching Answer / Marking Scheme
        const next = links[i + 1];
        const hasAnswerNext = next && /^(answer|उत्तर|उत्तर\/answer|ms|marking scheme)$/i.test(next.text);
        const msUrl = hasAnswerNext ? next.directUrl : null;

        const subject = extractSubjectFromText(cur.text);
        const { session, year } = extractYearAndSession(cur.text);

        items.push({
          id: makeId('kvs-st', `${pg.classLevel}-${cur.directUrl}`),
          classLevel: pg.classLevel,
          title: `KVS ${cur.text}`,
          subject,
          subjectKey: subjectKey(subject),
          streams: inferStreams(subject, pg.classLevel),
          category: 'KVS',
          categoryLabel: pg.tag,
          session,
          year,
          medium: /hindi/i.test(cur.text) && !/hindi\s*(course|core|elective|a|b)/i.test(cur.text) ? 'Hindi' : 'English',
          source: 'KVS Library Archive (Sitapur)',
          sourceType: 'kvs_preboard',
          fileType: 'pdf',
          paperUrl: cur.directUrl,
          markingSchemeUrl: msUrl,
          modelAnswerUrl: null,
          pageUrl: pg.url
        });
      }
    } catch {
      // skip page if unreachable
    }
  }

  return items;
}

export async function scrapeAllKVS() {
  const [bhopal, sitapur] = await Promise.allSettled([
    scrapeKvsBhopalSupport(),
    scrapeKvsSitapurArchives()
  ]);

  const items = [];
  if (bhopal.status === 'fulfilled') items.push(...bhopal.value);
  if (sitapur.status === 'fulfilled') items.push(...sitapur.value);
  return items;
}
