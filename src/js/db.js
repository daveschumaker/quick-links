// db.js — IndexedDB wrapper for Quick Links

const DB_NAME = 'quicklinks-db';
const DB_VERSION = 2;

let dbPromise = null;

export function openDB() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onblocked = () => {
      reject(new Error('Database is open in another tab. Close other Quick Links tabs and reload.'));
    };
    req.onupgradeneeded = (e) => {
      const db = e.target.result;

      if (!db.objectStoreNames.contains('links')) {
        const links = db.createObjectStore('links', { keyPath: 'id' });
        links.createIndex('title', 'title', { unique: false });
        links.createIndex('keywords', 'keywords', { unique: false, multiEntry: true });
      }

      if (!db.objectStoreNames.contains('visits')) {
        const visits = db.createObjectStore('visits', { keyPath: 'id' });
        visits.createIndex('linkId', 'linkId', { unique: false });
        visits.createIndex('visitedAt', 'visitedAt', { unique: false });
      }

      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }

      if (!db.objectStoreNames.contains('pinned')) {
        const pinned = db.createObjectStore('pinned', { keyPath: 'id' });
        pinned.createIndex('linkId', 'linkId', { unique: false });
      }

      // v2: add queryParam to visits
      if (e.oldVersion < 2 && db.objectStoreNames.contains('visits')) {
        // Can't add index in v2 upgrade without recreating, but queryParam
        // is just a field we read — no index needed.
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  return dbPromise;
}

// ---- Helpers ----

function txn(storeName, mode = 'readonly') {
  return openDB().then(db => {
    const t = db.transaction(storeName, mode);
    return t.objectStore(storeName);
  });
}

function promisify(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// ---- Import safety caps ----
// No per-file count cap is enforced — per-record sanitization and the
// favicon size cap bound the worst case, and a count cap would be arbitrary.
// File-size is gated upstream in ui.js's onImport handler.
const MAX_TITLE_LEN        = 500;
const MAX_DESC_LEN         = 140;
const MAX_URL_LEN          = 2048;
const MAX_KEYWORDS         = 32;
const MAX_KEYWORD_LEN      = 64;
const MAX_TAGS             = 32;
const MAX_TAG_LEN          = 64;
// 28 KB base64 caps the decoded binary at ~20 KB (base64 inflates ~33%,
// plus the "data:image/...;base64," prefix needs a small buffer).
const MAX_FAVICON_B64_LEN  = 28 * 1024;
const ALLOWED_URL_SCHEMES  = new Set(['http:', 'https:']);
const ALLOWED_FAVICON_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

// ---- Normalize keywords ----

export function normalizeKeywords(raw) {
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : raw.split(',');
  return [...new Set(
    arr.map(k => String(k).trim().toLowerCase()).filter(k => k.length > 0)
  )];
}

export function normalizeTags(raw) {
  if (!raw) return [];
  const arr = Array.isArray(raw) ? raw : raw.split(',');
  return [...new Set(
    arr.map(t => String(t).trim().toLowerCase().replace(/\s+/g, '-')).filter(t => t.length > 0)
  )];
}

// ---- Link CRUD ----

// Canonical form used for duplicate detection. Lowercases scheme + host,
// strips a trailing slash, and removes a `www.` prefix. Path/query/fragment
// case is preserved (some servers care). Falls back to raw trim on parse
// failures so non-URL strings (e.g. mid-edit) still compare deterministically.
export function normalizeURLForCompare(raw) {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, '');
    u.protocol = u.protocol.toLowerCase();
    let out = u.toString();
    if (out.endsWith('/') && u.pathname === '/' && !u.search && !u.hash) {
      out = out.slice(0, -1);
    }
    return out;
  } catch {
    return trimmed.toLowerCase();
  }
}

export class DuplicateURLError extends Error {
  constructor(existing) {
    super(`A link with this URL already exists: "${existing.title}"`);
    this.name = 'DuplicateURLError';
    this.existing = existing;
  }
}

async function findByURL(url, excludeId = null) {
  const norm = normalizeURLForCompare(url);
  if (!norm) return null;
  const all = await getAllLinks();
  return all.find(l => l.id !== excludeId && normalizeURLForCompare(l.url) === norm) || null;
}

export async function addLink({ title, description, url, keywords, tags, favicon, searchParam }) {
  const dup = await findByURL(url);
  if (dup) throw new DuplicateURLError(dup);
  const store = await txn('links', 'readwrite');
  const link = {
    id: crypto.randomUUID(),
    title: title.trim(),
    description: (description || '').trim(),
    url: url.trim(),
    keywords: normalizeKeywords(keywords),
    tags: normalizeTags(tags),
    favicon: favicon || null,
    favorite: false,
    searchParam: !!searchParam,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  await promisify(store.add(link));
  await setSetting('lastModifiedAt', Date.now());
  return link;
}

export async function updateLink(id, changes) {
  if (changes.url !== undefined) {
    const dup = await findByURL(changes.url, id);
    if (dup) throw new DuplicateURLError(dup);
  }
  const store = await txn('links', 'readwrite');
  const existing = await promisify(store.get(id));
  if (!existing) throw new Error(`Link ${id} not found`);

  const updated = {
    ...existing,
    ...changes,
    id: existing.id,        // never overwrite id
    createdAt: existing.createdAt,
    updatedAt: Date.now(),
  };
  if (changes.keywords !== undefined) {
    updated.keywords = normalizeKeywords(changes.keywords);
  }
  if (changes.tags !== undefined) {
    updated.tags = normalizeTags(changes.tags);
  }
  await promisify(store.put(updated));
  await setSetting('lastModifiedAt', Date.now());
  return updated;
}

export async function addLinkDirect(link) {
  // Restore a link as-is (used by the undo-delete toast). The record was
  // already validated by addLink/updateLink/importData when it first
  // entered the DB, but we re-check the URL scheme here as a seam-level
  // guard so any future caller can't smuggle in a hostile URL.
  if (!link || typeof link !== 'object' || !isValidImportURL(link.url)) {
    throw new Error('Invalid link record');
  }
  const store = await txn('links', 'readwrite');
  await promisify(store.put(link));
  await setSetting('lastModifiedAt', Date.now());
  return link;
}

export async function getVisitsForLink(linkId) {
  const db = await openDB();
  const tx = db.transaction('visits', 'readonly');
  const index = tx.objectStore('visits').index('linkId');
  return new Promise((resolve) => {
    const results = [];
    const req = index.openCursor(IDBKeyRange.only(linkId));
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) { resolve(results); return; }
      results.push(cursor.value);
      cursor.continue();
    };
    req.onerror = () => resolve([]);
  });
}

export async function deleteLink(id) {
  const db = await openDB();

  // Delete the link
  const tx1 = db.transaction('links', 'readwrite');
  tx1.objectStore('links').delete(id);
  await new Promise((res, rej) => { tx1.oncomplete = res; tx1.onerror = rej; });

  // Delete associated visits
  const tx2 = db.transaction('visits', 'readwrite');
  const visitStore = tx2.objectStore('visits');
  const index = visitStore.index('linkId');
  const req = index.openCursor(IDBKeyRange.only(id));
  await new Promise((resolve, reject) => {
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      cursor.delete();
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
    tx2.oncomplete = resolve;
    tx2.onerror = () => reject(tx2.error);
  });
  await setSetting('lastModifiedAt', Date.now());
}

export async function getLink(id) {
  const store = await txn('links');
  return promisify(store.get(id));
}

export async function getAllLinks() {
  const store = await txn('links');
  return promisify(store.getAll());
}

// ---- Favicon ----

export async function saveFavicon(linkId, blob) {
  return updateLink(linkId, { favicon: blob });
}

export async function removeFavicon(linkId) {
  return updateLink(linkId, { favicon: null });
}

export function getFaviconURL(link) {
  if (link && link.favicon instanceof Blob) {
    return URL.createObjectURL(link.favicon);
  }
  return null;
}

// ---- Visits ----

export async function recordVisit(linkId, queryParam = null) {
  const store = await txn('visits', 'readwrite');
  const visit = {
    id: crypto.randomUUID(),
    linkId,
    queryParam,
    visitedAt: Date.now(),
  };
  await promisify(store.add(visit));
  return visit;
}

export async function getRecentVisits(limit = 10) {
  const db = await openDB();
  const tx = db.transaction(['visits', 'links'], 'readonly');
  const visitStore = tx.objectStore('visits');
  const index = visitStore.index('visitedAt');

  const results = [];

  return new Promise((resolve) => {
    const req = index.openCursor(null, 'prev');
    req.onsuccess = async () => {
      const cursor = req.result;
      if (!cursor || results.length >= limit) {
        // Resolve with links joined
        const final = [];
        for (const v of results) {
          const link = await new Promise(r => {
            const g = tx.objectStore('links').get(v.linkId);
            g.onsuccess = () => r(g.result);
            g.onerror = () => r(null);
          });
          if (link) {
            // Deduplicate: only keep the most recent visit per (link, queryParam) pair
            const key = link.id + '|' + (v.queryParam || '');
            if (!final.find(f => f._key === key)) {
              final.push({ link, visitedAt: v.visitedAt, queryParam: v.queryParam || null, _key: key });
            }
          }
        }
        resolve(final);
        return;
      }
      results.push(cursor.value);
      cursor.continue();
    };
    req.onerror = () => resolve([]);
  });
}

export async function getVisitStats() {
  const visits = await getAllVisits();
  const stats = new Map();
  for (const v of visits) {
    const existing = stats.get(v.linkId);
    if (!existing) {
      stats.set(v.linkId, { count: 1, lastVisited: v.visitedAt });
    } else {
      existing.count++;
      if (v.visitedAt > existing.lastVisited) existing.lastVisited = v.visitedAt;
    }
  }
  return stats;
}

export async function getVisitCount(linkId) {
  const db = await openDB();
  const tx = db.transaction('visits', 'readonly');
  const index = tx.objectStore('visits').index('linkId');
  return new Promise((resolve) => {
    const req = index.count(IDBKeyRange.only(linkId));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(0);
  });
}

// ---- Favorites ----

export async function toggleFavorite(linkId) {
  const store = await txn('links', 'readwrite');
  const link = await promisify(store.get(linkId));
  if (!link) throw new Error(`Link ${linkId} not found`);
  link.favorite = !link.favorite;
  link.updatedAt = Date.now();
  await promisify(store.put(link));
  return link;
}

// ---- Most Visited ----

export async function getMostVisited(limit = 10) {
  const [links, visits] = await Promise.all([getAllLinks(), getAllVisits()]);

  // Count visits per (linkId, queryParam) pair
  const counts = new Map();
  for (const v of visits) {
    const key = v.linkId + '|' + (v.queryParam || '');
    const existing = counts.get(key) || { linkId: v.linkId, queryParam: v.queryParam || null, count: 0 };
    existing.count++;
    counts.set(key, existing);
  }

  // Build sorted array with link data
  const linkMap = new Map(links.map(l => [l.id, l]));
  const result = [];
  for (const [, data] of counts) {
    const link = linkMap.get(data.linkId);
    if (link) {
      result.push({ link, visitCount: data.count, queryParam: data.queryParam });
    }
  }

  result.sort((a, b) => b.visitCount - a.visitCount);
  return result.slice(0, limit);
}

// ---- Pinned Queries ----

export async function pinQuery(linkId, queryParam) {
  const store = await txn('pinned', 'readwrite');
  const pinned = {
    id: crypto.randomUUID(),
    linkId,
    queryParam,
    createdAt: Date.now(),
  };
  await promisify(store.add(pinned));
  return pinned;
}

export async function unpinQuery(linkId, queryParam) {
  const db = await openDB();
  const tx = db.transaction('pinned', 'readwrite');
  const store = tx.objectStore('pinned');
  const req = store.openCursor();
  return new Promise((resolve) => {
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) { resolve(); return; }
      const val = cursor.value;
      if (val.linkId === linkId && val.queryParam === queryParam) {
        cursor.delete();
      }
      cursor.continue();
    };
    req.onerror = () => resolve();
  });
}

export async function getPinnedQueries() {
  const store = await txn('pinned');
  const all = await promisify(store.getAll());
  // Join with links
  const links = await getAllLinks();
  const linkMap = new Map(links.map(l => [l.id, l]));
  return all
    .map(p => ({ ...p, link: linkMap.get(p.linkId) }))
    .filter(p => p.link);
}

export async function isPinned(linkId, queryParam) {
  const all = await getPinnedQueries();
  return all.some(p => p.linkId === linkId && p.queryParam === queryParam);
}

// ---- Import / Export ----

// Schema version for exported files. Bump when adding/removing fields or
// changing semantics. Importer accepts any version between
// MIN_SUPPORTED_VERSION and CURRENT_EXPORT_VERSION (inclusive). When a
// future bump introduces breaking shape changes, add a per-version
// migration in `migrateImportData` below.
const CURRENT_EXPORT_VERSION = 2;
const MIN_SUPPORTED_VERSION = 1;

// Migrate an incoming export payload to the current schema shape. Today
// v1 and v2 are field-compatible (sanitizeImportRecord ignores unknown
// fields, so additive changes are absorbed automatically). Future
// schema bumps add their transforms here, applied in order.
function migrateImportData(data) {
  if (!data || typeof data !== 'object') return data;
  // Field-compatible upgrade: v1 → v2 is a no-op (no shape change).
  // When a future version changes shape, branch on `data.version` here
  // and produce a v_current payload.
  return data;
}

function isValidImportURL(raw) {
  if (typeof raw !== 'string') return false;
  if (raw.length === 0 || raw.length > MAX_URL_LEN) return false;
  // Reject embedded NUL / control chars
  if (/[\x00-\x1f]/.test(raw)) return false;
  try {
    const u = new URL(raw);
    return ALLOWED_URL_SCHEMES.has(u.protocol);
  } catch {
    return false;
  }
}

function sanitizeFaviconB64(raw) {
  if (!raw || typeof raw !== 'string') return null;
  if (raw.length > MAX_FAVICON_B64_LEN) return null;
  const match = raw.match(/^data:(image\/[a-z+]+);base64,/);
  if (!match) return null;
  if (!ALLOWED_FAVICON_MIME.has(match[1])) return null;
  return raw;
}

function sanitizeImportRecord(link) {
  if (!link || typeof link !== 'object') return null;
  const url = typeof link.url === 'string' ? link.url.trim() : '';
  if (!isValidImportURL(url)) return null;

  let title = typeof link.title === 'string' ? link.title.trim() : '';
  if (title.length > MAX_TITLE_LEN) title = title.slice(0, MAX_TITLE_LEN);

  let description = typeof link.description === 'string' ? link.description.trim() : '';
  if (description.length > MAX_DESC_LEN) description = description.slice(0, MAX_DESC_LEN);

  const rawKeywords = normalizeKeywords(link.keywords);
  const keywords = rawKeywords.slice(0, MAX_KEYWORDS).map(k => k.slice(0, MAX_KEYWORD_LEN));

  const rawTags = normalizeTags(link.tags);
  const tags = rawTags.slice(0, MAX_TAGS).map(t => t.slice(0, MAX_TAG_LEN));

  const favicon = sanitizeFaviconB64(link.faviconBase64);

  const now = Date.now();
  const validId = typeof link.id === 'string' && link.id.length > 0 && link.id.length <= 128;
  const validTs = (n) => (Number.isFinite(n) && n >= 0 ? n : now);

  return {
    id: validId ? link.id : crypto.randomUUID(),
    title,
    description,
    url,
    keywords,
    tags,
    favicon,
    favorite: link.favorite === true,
    searchParam: link.searchParam === true,
    createdAt: validTs(link.createdAt),
    updatedAt: validTs(link.updatedAt),
  };
}

function sanitizeImportedVisit(v, validLinkIds) {
  if (!v || typeof v !== 'object') return null;
  if (typeof v.linkId !== 'string' || !validLinkIds.has(v.linkId)) return null;
  const now = Date.now();
  const visitedAt = Number.isFinite(v.visitedAt) && v.visitedAt >= 0 ? v.visitedAt : now;
  return { id: crypto.randomUUID(), linkId: v.linkId, visitedAt };
}

function blobToBase64(blob) {
  return new Promise((resolve) => {
    if (!blob) { resolve(null); return; }
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.readAsDataURL(blob);
  });
}

function base64ToBlob(dataUrl) {
  if (!dataUrl) return null;
  const [meta, data] = dataUrl.split(',');
  const mime = meta.match(/:(.*?);/)?.[1] || 'image/png';
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function exportData() {
  const [links, visits] = await Promise.all([getAllLinks(), getAllVisits()]);

  const exportLinks = await Promise.all(links.map(async (link) => ({
    id: link.id,
    title: link.title,
    description: link.description,
    url: link.url,
    keywords: link.keywords,
    tags: link.tags || [],
    faviconBase64: await blobToBase64(link.favicon),
    favorite: link.favorite || false,
    searchParam: link.searchParam || false,
    createdAt: link.createdAt,
    updatedAt: link.updatedAt,
  })));

  return {
    version: CURRENT_EXPORT_VERSION,
    type: 'backup',
    exportedAt: new Date().toISOString(),
    links: exportLinks,
    visits: visits.map(v => ({ linkId: v.linkId, visitedAt: v.visitedAt })),
  };
}

export async function exportLinks(linkIds) {
  const links = await getAllLinks();
  const selected = links.filter(l => linkIds.includes(l.id));

  const exportLinks = await Promise.all(selected.map(async (link) => ({
    id: link.id,
    title: link.title,
    description: link.description,
    url: link.url,
    keywords: link.keywords,
    tags: link.tags || [],
    faviconBase64: await blobToBase64(link.favicon),
    favorite: link.favorite || false,
    searchParam: link.searchParam || false,
    createdAt: link.createdAt,
    updatedAt: link.updatedAt,
  })));

  return {
    version: CURRENT_EXPORT_VERSION,
    type: 'share',
    exportedAt: new Date().toISOString(),
    links: exportLinks,
  };
}

/**
 * Replace-all import: wipe existing data and write the imported payload.
 *
 * @param {object} data Export payload (version, type, links[], visits[]?).
 * @returns {Promise<{added: number, skippedMalformed: number, skippedVisits: number}>}
 *   - `added`: number of links written.
 *   - `skippedMalformed`: links dropped because of bad URL / missing fields.
 *   - `skippedVisits`: visit records dropped because they referenced a malformed link.
 */
export async function importData(data) {
  if (!data || typeof data.version !== 'number' || data.version < MIN_SUPPORTED_VERSION || data.version > CURRENT_EXPORT_VERSION) {
    throw new Error('Invalid or unsupported export format');
  }
  data = migrateImportData(data);

  const db = await openDB();

  // Clear existing data
  await clearStore(db, 'links');
  await clearStore(db, 'visits');

  // Sanitize records — skip malformed ones
  const records = [];
  let skippedMalformed = 0;
  for (const link of data.links) {
    const rec = sanitizeImportRecord(link);
    if (!rec) { skippedMalformed++; continue; }
    records.push({
      ...rec,
      favicon: base64ToBlob(rec.favicon),
    });
  }

  // Import links
  const linkStore = db.transaction('links', 'readwrite').objectStore('links');
  for (const record of records) {
    linkStore.put(record);
  }
  await new Promise((res, rej) => {
    const tx = linkStore.transaction;
    tx.oncomplete = res;
    tx.onerror = rej;
  });

  // Import visits — only those referencing a link we actually kept, with
  // validated timestamps and freshly minted ids.
  const validLinkIds = new Set(records.map(r => r.id));
  let skippedVisits = 0;
  const sanitizedVisits = [];
  for (const v of (Array.isArray(data.visits) ? data.visits : [])) {
    const sv = sanitizeImportedVisit(v, validLinkIds);
    if (!sv) { skippedVisits++; continue; }
    sanitizedVisits.push(sv);
  }
  const visitStore = db.transaction('visits', 'readwrite').objectStore('visits');
  for (const sv of sanitizedVisits) visitStore.put(sv);
  await new Promise((res, rej) => {
    const tx = visitStore.transaction;
    tx.oncomplete = res;
    tx.onerror = rej;
  });
  await setSetting('lastModifiedAt', Date.now());

  return { added: records.length, skippedMalformed, skippedVisits };
}

/**
 * Merge imported links into the existing DB, deduping against existing
 * URLs and within the import batch.
 *
 * @param {object} data Export payload (version, type, links[], ...).
 * @returns {Promise<{added: number, skippedDup: number, skippedMalformed: number}>}
 *   - `added`: number of links written.
 *   - `skippedDup`: skipped because URL collided with an existing or already-batched link.
 *   - `skippedMalformed`: skipped because the URL was missing or unparseable.
 */
export async function importDataMerge(data) {
  if (!data || typeof data.version !== 'number' || data.version < MIN_SUPPORTED_VERSION || data.version > CURRENT_EXPORT_VERSION || !Array.isArray(data.links)) {
    throw new Error('Invalid or unsupported export format');
  }
  data = migrateImportData(data);

  // Normalize existing URLs once so the dup check matches the rest of the app
  // (handles www./case/trailing-slash variants).
  const existing = await getAllLinks();
  const existingNorm = new Set(existing.map(l => normalizeURLForCompare(l.url)));
  // Also dedup within the imported batch itself — two records that normalize
  // to the same URL shouldn't both be added.
  const importedNorm = new Set();

  // Pre-build records and decide skip vs add up-front. This keeps the
  // IndexedDB transaction tight — once it's opened we only do .add() calls.
  const recordsToAdd = [];
  let skippedDup = 0;
  let skippedMalformed = 0;
  const now = Date.now();
  for (const link of data.links) {
    const rec = sanitizeImportRecord(link);
    if (!rec) { skippedMalformed++; continue; }

    const norm = normalizeURLForCompare(rec.url);
    if (!norm || existingNorm.has(norm) || importedNorm.has(norm)) {
      skippedDup++;
      continue;
    }
    importedNorm.add(norm);
    recordsToAdd.push({
      ...rec,
      id: crypto.randomUUID(),
      favicon: base64ToBlob(rec.favicon),
      createdAt: now,
      updatedAt: now,
    });
  }

  if (recordsToAdd.length === 0) {
    return { added: 0, skippedDup, skippedMalformed };
  }

  // Single readwrite transaction for all the adds. We do NOT await each
  // request individually — IndexedDB batches them inside one transaction
  // and we just wait for `tx.oncomplete`.
  const db = await openDB();
  const tx = db.transaction('links', 'readwrite');
  const store = tx.objectStore('links');
  for (const record of recordsToAdd) {
    store.add(record);
  }
  await new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Import transaction aborted'));
  });
  await setSetting('lastModifiedAt', Date.now());

  return { added: recordsToAdd.length, skippedDup, skippedMalformed };
}

async function clearStore(db, storeName) {
  const tx = db.transaction(storeName, 'readwrite');
  tx.objectStore(storeName).clear();
  await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = rej; });
}

async function getAllVisits() {
  const store = await txn('visits');
  return promisify(store.getAll());
}

export async function deleteVisitsForLink(linkId) {
  const db = await openDB();
  const tx = db.transaction('visits', 'readwrite');
  const store = tx.objectStore('visits');
  const index = store.index('linkId');
  const req = index.openCursor(IDBKeyRange.only(linkId));
  await new Promise((resolve, reject) => {
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      cursor.delete();
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

// ---- Settings ----

export async function getSetting(key, defaultValue = null) {
  const store = await txn('settings');
  const result = await promisify(store.get(key));
  return result ? result.value : defaultValue;
}

export async function setSetting(key, value) {
  const store = await txn('settings', 'readwrite');
  await promisify(store.put({ key, value }));
}
