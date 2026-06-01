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

  // Keyword scoring
  for (const kw of link.keywords) {
    if (kw === q) {
      score += 12;
    } else if (kw.startsWith(q)) {
      score += 8;
    } else if (kw.includes(q)) {
      score += 1;
    }
  }

  return score;
}

// ---- Search ----

export function search(query) {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const results = [];

  for (const link of linkCache) {
    const s = scoreLink(link, q);
    if (s > 0) {
      results.push({ link, score: s });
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
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), ms);
  };
}
