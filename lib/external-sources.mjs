const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function getAlternativeMeans(subject = '', classLevel = '12') {
  const cls = classLevel === '10' ? '10' : '12';
  const roman = cls === '10' ? 'X' : 'XII';
  const q = encodeURIComponent(`CBSE Class ${cls} ${subject || 'board'} question paper pdf`.trim());

  return [
    {
      id: 'ncert-textbooks',
      name: `NCERT Official Textbooks (Class ${roman})`,
      description: `Official NCERT e-Books and chapter PDFs for all Class ${cls} subjects.`,
      type: 'Official Govt Portal',
      url: 'https://ncert.nic.in/textbook.php',
      searchUrl: 'https://ncert.nic.in/textbook.php'
    },
    {
      id: 'ncert-exemplar',
      name: `NCERT Exemplar Problems (Class ${roman})`,
      description: `High-order thinking & board exemplar problems for Class ${cls}.`,
      type: 'Official Govt Portal',
      url: 'https://ncert.nic.in/exemplar-problems.php?ln=en',
      searchUrl: 'https://ncert.nic.in/exemplar-problems.php?ln=en'
    },
    {
      id: 'diksha',
      name: 'DIKSHA Portal (Ministry of Education)',
      description: `National digital repository with CBSE Class ${cls} practice sets, QR modules & worksheets.`,
      type: 'Official Govt Portal',
      url: 'https://diksha.gov.in/',
      searchUrl: `https://diksha.gov.in/explore?key=${encodeURIComponent(`Class ${cls} ${subject}`.trim())}`
    },
    {
      id: 'epathshala',
      name: 'e-Pathshala (NCERT / MOE)',
      description: `Official textbook & question supplements for Class ${cls}.`,
      type: 'Official Govt Portal',
      url: 'https://epathshala.nic.in/',
      searchUrl: 'https://epathshala.nic.in/'
    },
    {
      id: 'selfstudys',
      name: `SelfStudys Class ${cls} PYQ & Sample Papers`,
      description: '10-year chapter-wise PYQs, Delhi/Outside-Delhi sets, and NCERT solutions.',
      type: 'Open Study Repository',
      url: `https://www.selfstudys.com/books/cbse-prev-paper/english/class-${cls}th`,
      searchUrl: `https://www.google.com/search?q=${encodeURIComponent(`site:selfstudys.com class ${cls} ${subject} question paper pdf`)}`
    },
    {
      id: 'learncbse',
      name: `LearnCBSE Class ${cls} Archive`,
      description: 'Solved previous year question papers, compartment papers & sample papers.',
      type: 'Open Study Repository',
      url: `https://www.learncbse.in/cbse-previous-year-question-papers-class-${cls}/`,
      searchUrl: `https://www.learncbse.in/?s=${encodeURIComponent(`class ${cls} ${subject} question paper`)}`
    },
    {
      id: 'mycbseguide',
      name: `myCBSEguide Class ${cls} Resources`,
      description: 'Chapter-wise test papers, blueprint mock tests, and important questions.',
      type: 'Open Study Repository',
      url: `https://mycbseguide.com/course/cbse-class-${cls}/`,
      searchUrl: `https://mycbseguide.com/search/?q=${encodeURIComponent(`class ${cls} ${subject} question paper`)}`
    },
    {
      id: 'kvs-preboard',
      name: `Kendriya Vidyalaya (KVS) Class ${cls} Pre-Boards`,
      description: 'Regional KVS Pre-Board papers and minimum learning study materials across India.',
      type: 'School Network Material',
      url: `https://www.google.com/search?q=${encodeURIComponent(`"KVS" "Class ${cls}" "${subject || ''}" pre board question paper filetype:pdf`)}`,
      searchUrl: `https://www.google.com/search?q=${encodeURIComponent(`KVS Class ${cls} ${subject} pre board paper filetype:pdf`)}`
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

async function searchInternetArchive({ query, subject, kind, classLevel }) {
  const cls = classLevel === '10' ? '10' : '12';
  const parts = ['CBSE', `Class ${cls}`];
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

async function searchLearnCBSE({ query, subject, classLevel }) {
  const cls = classLevel === '10' ? '10' : '12';
  const q = [`class ${cls}`, subject, query, 'question paper'].filter(Boolean).join(' ');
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

export async function searchWebPapers({ query, subject = '', kind = 'all', classLevel = '12' }) {
  const settled = await Promise.allSettled([
    searchInternetArchive({ query, subject, kind, classLevel }),
    searchLearnCBSE({ query, subject, classLevel })
  ]);

  const results = [];
  for (const s of settled) {
    if (s.status === 'fulfilled' && Array.isArray(s.value)) {
      results.push(...s.value);
    }
  }

  return {
    ok: true,
    classLevel,
    query: [subject, query].filter(Boolean).join(' '),
    results
  };
}
