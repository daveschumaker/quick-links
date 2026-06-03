// search.js — Typeahead search engine for Quick Links

import { getAllLinks, getRecentVisits } from './db.js';

// ---- In-memory cache ----
let linkCache = [];
let visitMap = new Map(); // linkId → most recent visitedAt

export function getCache() {
  return linkCache;
}

export async function loadCache() {
  const [links, visits] = await Promise.all([getAllLinks(), getRecentVisits(100)]);

  linkCache = links;
  visitMap.clear();
  for (const v of visits) {
    const existing = visitMap.get(v.link.id);
    if (!existing || v.visitedAt > existing) {
      visitMap.set(v.link.id, v.visitedAt);
    }
  }
}

export async function invalidateCache() {
  return loadCache();
}

// ---- Scoring ----

function scoreLink(link, q) {
  let score = 0;

  const titleLower = link.title.toLowerCase();

  // Title scoring
  if (titleLower === q) {
    score += 20; // exact match
  } else if (titleLower.startsWith(q)) {
    score += 10;
  } else if (titleLower.includes(' ' + q)) {
    score += 5; // word-boundary prefix
  } else if (titleLower.includes(q)) {
    score += 2;
  }

  // Keyword scoring — use first word only for matching
  const firstWord = q.split(/\s+/)[0];
  for (const kw of link.keywords) {
    if (kw === firstWord) {
      score += 12;
    } else if (kw.startsWith(firstWord)) {
      score += 8;
    } else if (kw.includes(firstWord)) {
      score += 1;
    }
  }

  // Tag scoring
  const tags = link.tags || [];
  for (const tag of tags) {
    if (tag === q || tag === q.replace(/^#/, '')) {
      score += 15;
    } else if (tag.startsWith(q.replace(/^#/, ''))) {
      score += 10;
    }
  }

  return score;
}

/**
 * Extract the query parameter for a searchParam link.
 * Rule: everything after the first word is the parameter.
 * "hn javascript tutorials" → "javascript tutorials"
 * "hn" → "" (empty, needs query)
 */
function extractQueryParam(fullQuery) {
  const parts = fullQuery.trim().split(/\s+/);
  if (parts.length <= 1) return '';
  return parts.slice(1).join(' ');
}

// ---- Search ----

export function search(query) {
  const raw = query.trim().toLowerCase();
  if (!raw) return [];

  const isTagSearch = raw.startsWith('#');
  const q = isTagSearch ? raw.slice(1) : raw;
  if (!q) return [];

  const results = [];

  const hasTrailingContent = q.includes(' ');

  for (const link of linkCache) {
    // Tag search: #tag [filter]
    if (isTagSearch) {
      const parts = q.split(/\s+/);
      const tagQ = parts[0];
      const filterQ = parts.length > 1 ? parts.slice(1).join(' ') : null;

      const tags = link.tags || [];
      let tagScore = 0;
      for (const tag of tags) {
        if (tag === tagQ) tagScore = 20;
        else if (tag.startsWith(tagQ)) tagScore = Math.max(tagScore, 12);
        else if (tag.includes(tagQ)) tagScore = Math.max(tagScore, 5);
      }
      if (tagScore > 0) {
        // If there's a filter term, further score by title/keyword/description
        if (filterQ) {
          const f = filterQ;
          const titleLower = link.title.toLowerCase();
          if (titleLower.includes(f)) tagScore += 8;
          for (const kw of link.keywords) {
            if (kw.includes(f)) { tagScore += 5; break; }
          }
          if (link.description && link.description.toLowerCase().includes(f)) tagScore += 3;
        }
        let queryParam = null;
        if (link.searchParam) {
          queryParam = extractQueryParam(raw);
        }
        results.push({ link, score: tagScore, queryParam });
      }
      continue;
    }

    let s = scoreLink(link, q);
    if (s > 0) {
      let queryParam = null;
      if (link.searchParam) {
        queryParam = extractQueryParam(q);
        if (queryParam) {
          // Strong boost: user typed a query term, this link is ready to use
          s += 20;
        }
      } else if (hasTrailingContent) {
        // User typed "keyword something" — deprioritize non-search links
        s -= 15;
      }
      if (s > 0) results.push({ link, score: s, queryParam });
    }
  }

  // Sort: score desc, then recency, then title alpha
  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const ra = visitMap.get(a.link.id) || 0;
    const rb = visitMap.get(b.link.id) || 0;
    if (rb !== ra) return rb - ra;
    return a.link.title.localeCompare(b.link.title);
  });

  return results;
}

// ---- Debounce ----

export function debounce(fn, ms = 150) {
  let timer;
  const debounced = function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), ms);
  };
  debounced.cancel = () => clearTimeout(timer);
  return debounced;
}
