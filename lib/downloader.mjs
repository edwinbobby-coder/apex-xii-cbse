import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { DOWNLOADS_DIR, ensureDirs, safeFileName } from './storage.mjs';

const execFileAsync = promisify(execFile);
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function getUrlHash(url) {
  return crypto.createHash('sha1').update(String(url)).digest('hex').slice(0, 14);
}

export function isAllowedPublicHttpUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return false;
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.local') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    return false;
  }
  return true;
}

function listPdfsRecursive(dir, baseDir = dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listPdfsRecursive(full, baseDir));
    } else if (/\.pdf$/i.test(entry.name)) {
      const rel = path.relative(baseDir, full).replace(/\\/g, '/');
      results.push({
        name: entry.name,
        relativePath: rel,
        size: fs.statSync(full).size
      });
    }
  }
  results.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  return results;
}

export function getCachedAssetInfo(url) {
  ensureDirs();
  const hash = getUrlHash(url);
  const folder = path.join(DOWNLOADS_DIR, hash);
  if (!fs.existsSync(folder)) return { cached: false, files: [] };

  const files = listPdfsRecursive(folder);
  return {
    cached: files.length > 0,
    hash,
    folder,
    files: files.map((f) => ({
      ...f,
      serveUrl: `/api/file/${hash}/${f.relativePath.split('/').map(encodeURIComponent).join('/')}`
    }))
  };
}

/**
 * Downloads a remote PDF or ZIP into downloads/<hash>/ and extracts ZIPs automatically.
 */
export async function fetchAndCacheAsset(url) {
  if (!isAllowedPublicHttpUrl(url)) {
    throw new Error('Only public http/https URLs are allowed.');
  }

  ensureDirs();
  const existing = getCachedAssetInfo(url);
  if (existing.cached) {
    return existing;
  }

  const hash = getUrlHash(url);
  const folder = path.join(DOWNLOADS_DIR, hash);
  fs.mkdirSync(folder, { recursive: true });

  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(45000)
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch remote file (HTTP ${res.status})`);
  }

  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const cdHeader = res.headers.get('content-disposition') || '';
  const cdMatch = cdHeader.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
  const urlPath = new URL(url).pathname;
  const rawName = safeFileName(cdMatch ? decodeURIComponent(cdMatch[1]) : (path.basename(urlPath) || 'document.pdf'));
  const buf = Buffer.from(await res.arrayBuffer());

  const isZip = rawName.toLowerCase().endsWith('.zip') || contentType.includes('zip') || (buf[0] === 0x50 && buf[1] === 0x4b);

  if (isZip) {
    const zipPath = path.join(folder, rawName.toLowerCase().endsWith('.zip') ? rawName : `${rawName}.zip`);
    fs.writeFileSync(zipPath, buf);
    const extractDir = path.join(folder, 'extracted');
    fs.mkdirSync(extractDir, { recursive: true });

    try {
      if (process.platform === 'win32') {
        await execFileAsync('powershell.exe', [
          '-NoProfile',
          '-Command',
          `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`
        ]);
      } else {
        await execFileAsync('unzip', ['-o', zipPath, '-d', extractDir]);
      }
    } catch (err) {
      throw new Error(`Downloaded ZIP but could not extract files: ${err.message}`);
    }
  } else {
    // Verify it is actually a PDF (or save as .pdf if server returns PDF bytes)
    const isPdfHeader = buf.slice(0, 5).toString('ascii') === '%PDF-';
    if (!isPdfHeader && contentType.includes('text/html')) {
      throw new Error('Remote URL returned an HTML webpage instead of a PDF file.');
    }
    const pdfName = rawName.toLowerCase().endsWith('.pdf') ? rawName : `${rawName}.pdf`;
    fs.writeFileSync(path.join(folder, pdfName), buf);
  }

  return getCachedAssetInfo(url);
}

export function resolveSafeDownloadedFile(hash, relSegments) {
  if (!/^[a-f0-9]{14}$/i.test(hash)) return null;
  const baseFolder = path.resolve(DOWNLOADS_DIR, hash);
  const target = path.resolve(baseFolder, ...relSegments);
  if (!target.startsWith(baseFolder + path.sep)) return null;
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return null;
  return target;
}

export function listAllOfflineBundles() {
  ensureDirs();
  const entries = fs.readdirSync(DOWNLOADS_DIR, { withFileTypes: true });
  const bundles = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const folder = path.join(DOWNLOADS_DIR, e.name);
    const pdfs = listPdfsRecursive(folder);
    if (pdfs.length) {
      bundles.push({
        hash: e.name,
        fileCount: pdfs.length,
        totalBytes: pdfs.reduce((sum, f) => sum + f.size, 0),
        files: pdfs.map((f) => ({
          ...f,
          serveUrl: `/api/file/${e.name}/${f.relativePath.split('/').map(encodeURIComponent).join('/')}`
        }))
      });
    }
  }
  return bundles;
}
