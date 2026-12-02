const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * Curated directory of alternative/other means to get Class 12 CBSE Question Papers,
 * Exemplar problems, chapter-wise PYQs, NCERT textbooks, and coaching pre-board papers.
 */
export function getAlternativeMeans(subject = '') {
  const q = encodeURIComponent(`CBSE Class 12 ${subject || 'board'} question paper pdf`.trim());

  return [
    {
      id: 'ncert-textbooks',
      name: 'NCERT Official Textbooks (Class XII)',
      description: 'Official NCERT e-Books and chapter PDFs for all Class 12 subjects.',
      type: 'Official Govt Portal',
      url: 'https://ncert.nic.in/textbook.php',
      searchUrl: 'https://ncert.nic.in/textbook.php'
    },
    {
      id: 'ncert-exemplar',
      name: 'NCERT Exemplar Problems (Class XII)',
      description: 'High-order thinking & board/competitive exemplar problems (Maths, Physics, Chemistry, Biology).',
      type: 'Official Govt Portal',
      url: 'https://ncert.nic.in/exemplar-problems.php?ln=en',
      searchUrl: 'https://ncert.nic.in/exemplar-problems.php?ln=en'
    },
    {
      id: 'diksha',
      name: 'DIKSHA Portal (Ministry of Education)',
      description: 'National digital repository with CBSE practice sets, QR-linked modules & worksheets.',
      type: 'Official Govt Portal',
      url: 'https://diksha.gov.in/',
      searchUrl: `https://diksha.gov.in/explore?key=${encodeURIComponent(`Class 12 ${subject}`.trim())}`
    },
    {
      id: 'epathshala',
      name: 'e-Pathshala (NCERT / MOE)',
      description: 'Official audio-visual and textbook/question supplements for Senior Secondary.',
      type: 'Official Govt Portal',
      url: 'https://epathshala.nic.in/',
      searchUrl: 'https://epathshala.nic.in/'
    },
    {
      id: 'selfstudys',
      name: 'SelfStudys Class 12 PYQ & Sample Papers',
      description: '10-year chapter-wise PYQs, Delhi/Outside-Delhi sets, and NCERT solutions.',
      type: 'Open Study Repository',
      url: 'https://www.selfstudys.com/books/cbse-prev-paper/english/class-12th',
      searchUrl: `https://www.google.com/search?q=${encodeURIComponent(`site:selfstudys.com class 12 ${subject} question paper pdf`)}`
    },
    {
      id: 'learncbse',
      name: 'LearnCBSE Class 12 Archive',
      description: 'Solved previous year question papers, compartment papers & sample papers.',
      type: 'Open Study Repository',
      url: 'https://www.learncbse.in/cbse-previous-year-question-papers-class-12/',
      searchUrl: `https://www.learncbse.in/?s=${encodeURIComponent(`class 12 ${subject} question paper`)}`
    },
    {
      id: 'mycbseguide',
      name: 'myCBSEguide Class 12 Resources',
      description: 'Chapter-wise test papers, blueprint mock tests, and important questions.',
      type: 'Open Study Repository',
      url: 'https://mycbseguide.com/course/cbse-class-12/',
      searchUrl: `https://mycbseguide.com/search/?q=${encodeURIComponent(`class 12 ${subject} question paper`)}`
    },
    {
      id: 'kvs-preboard',
      name: 'Kendriya Vidyalaya (KVS) Pre-Board & Study Material',
      description: 'Regional KVS Pre-Board papers and minimum learning study materials across India.',
      type: 'School Network Material',
      url: `https://www.google.com/search?q=${encodeURIComponent(`"KVS" "Class 12" "${subject || 'Physics'}" pre board question paper filetype:pdf`)}`,
      searchUrl: `https://www.google.com/search?q=${encodeURIComponent(`KVS Class 12 ${subject} pre board paper filetype:pdf`)}`
    },
    {
      id: 'google-pdf-dork',
      name: 'Deep Web PDF Finder',
      description: 'Search across educational websites directly for downloadable PDFs.',
      type: 'Meta PDF Search',
      url: `https://www.google.com/search?q=${q}+filetype:pdf`,
      searchUrl: `https://duckduckgo.com/?q=${q}+filetype:pdf`
    }
  ];
}

async function searchInternetArchive({ query, subject, kind }) {
  const parts = ['CBSE', 'Class 12'];
  if (subject) parts.push(subject);
  if (query) parts.push(query);
  if (kind === 'chapterwise') parts.push('chapter');
  else if (kind === 'preboard') parts.push('pre board');
  else parts.push('question paper');

  const q = parts.join(' ');
  const apiUrl = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}&fl[]=identifier,title,description,mediatype&rows=10&output=json`;
  const res = await fetch(apiUrl, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(12000) });
  if (!res.ok) return [];
  const data = await res.json();
  const docs = data?.response?.docs || [];

  // Resolve direct PDF file URLs for top items in parallel
  const enriched = await Promise.all(
    docs.slice(0, 6).map(async (doc) => {
      let pdfUrl = null;
      try {
        const meta = await fetch(`https://archive.org/metadata/${encodeURIComponent(doc.identifier)}/files`, {
          headers: { 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(8000)
        }).then((r) => r.json());
        const pdfFile = (meta?.result || []).find((f) => /\.pdf$/i.test(f.name || '') && !/_text\.pdf$/i.test(f.name || ''));
        if (pdfFile) {
          pdfUrl = `https://archive.org/download/${encodeURIComponent(doc.identifier)}/${encodeURIComponent(pdfFile.name)}`;
        }
      } catch {
        // fallback to item page
      }

      return {
        title: doc.title || doc.identifier,
        url: pdfUrl || `https://archive.org/details/${encodeURIComponent(doc.identifier)}`,
        snippet: String(doc.description || 'Open PDF / archive resource on Internet Archive').replace(/<[^>]+>/g, '').slice(0, 180),
        host: 'archive.org',
        isDirectPdf: Boolean(pdfUrl)
      };
    })
  );

  return enriched;
}

async function searchLearnCBSE({ query, subject }) {
  const q = ['class 12', subject, query, 'question paper'].filter(Boolean).join(' ');
  const apiUrl = `https://www.learncbse.in/wp-json/wp/v2/posts?search=${encodeURIComponent(q)}&per_page=8`;
  const res = await fetch(apiUrl, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(12000) });
  if (!res.ok) return [];
  const posts = await res.json();
  if (!Array.isArray(posts)) return [];

  return posts.map((p) => ({
    title: String(p.title?.rendered || 'LearnCBSE Resource').replace(/<[^>]+>/g, '').replace(/&#\d+;|&amp;/g, ' ').trim(),
    url: p.link,
    snippet: String(p.excerpt?.rendered || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 180),
    host: 'learncbse.in',
    isDirectPdf: false
  }));
}

/**
 * Queries open public educational APIs (Internet Archive + LearnCBSE)
 * to discover Class 12 papers & downloadable PDFs beyond official CBSE portals.
 */
export async function searchWebPapers({ query, subject = '', kind = 'all' }) {
  const settled = await Promise.allSettled([
    searchInternetArchive({ query, subject, kind }),
    searchLearnCBSE({ query, subject })
  ]);

  const results = [];
  for (const s of settled) {
    if (s.status === 'fulfilled' && Array.isArray(s.value)) {
      results.push(...s.value);
    }
  }

  return {
    ok: true,
    query: [subject, query].filter(Boolean).join(' '),
    results
  };
}
