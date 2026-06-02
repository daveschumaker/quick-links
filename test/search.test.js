import { describe, it, expect, beforeEach } from 'vitest';
import { search, loadCache, invalidateCache } from '../src/js/search.js';

// Build a fake link
function link(overrides) {
  return {
    id: crypto.randomUUID(),
    title: 'Test Link',
    description: '',
    url: 'https://example.com',
    keywords: [],
    favorite: false,
    searchParam: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

// We need to load the cache manually since we can't use real IndexedDB
// search.js exports getCache() but loadCache reads from IDB.
// Instead we'll test the pure scoring/ranking logic by patching the cache.

// The module uses an internal linkCache. We can access it via getCache()
// but can't set it directly. Let's import and use a different approach.

// Actually, search.js has getCache() but no setCache(). The cache is
// populated via loadCache() which reads from IDB. For unit tests of
// search(), we need the cache populated. Let's use fake-indexeddb.

import * as db from '../src/js/db.js';

async function seedLinks(links) {
  for (const l of links) {
    await db.addLink(l);
  }
  await loadCache();
}

beforeEach(async () => {
  // Clear the database
  const database = await db.openDB();
  const tx1 = database.transaction('links', 'readwrite');
  tx1.objectStore('links').clear();
  await new Promise(r => { tx1.oncomplete = r; });
  await invalidateCache();
});

describe('search — basic matching', () => {
  it('finds a link by exact title match', async () => {
    await seedLinks([
      link({ title: 'GitHub', url: 'https://github.com', keywords: ['git', 'code'] }),
      link({ title: 'Gmail', url: 'https://mail.google.com', keywords: ['email'] }),
    ]);

    const results = search('github');
    expect(results).toHaveLength(1);
    expect(results[0].link.title).toBe('GitHub');
  });

  it('finds a link by title prefix', async () => {
    await seedLinks([
      link({ title: 'GitHub', url: 'https://github.com' }),
      link({ title: 'GitLab', url: 'https://gitlab.com' }),
      link({ title: 'StackOverflow', url: 'https://stackoverflow.com' }),
    ]);

    const results = search('git');
    expect(results.length).toBe(2);
    const titles = results.map(r => r.link.title);
    expect(titles).toContain('GitHub');
    expect(titles).toContain('GitLab');
  });

  it('finds a link by keyword', async () => {
    await seedLinks([
      link({ title: 'HN Search', url: 'https://hn.algolia.com', keywords: ['hn', 'hacker', 'news'] }),
      link({ title: 'Reddit', url: 'https://reddit.com', keywords: ['social'] }),
    ]);

    const results = search('hn');
    expect(results).toHaveLength(1);
    expect(results[0].link.title).toBe('HN Search');
  });

  it('returns empty for no match', async () => {
    await seedLinks([
      link({ title: 'GitHub', url: 'https://github.com' }),
    ]);

    const results = search('xyz');
    expect(results).toHaveLength(0);
  });

  it('returns empty for empty query', async () => {
    await seedLinks([
      link({ title: 'GitHub', url: 'https://github.com' }),
    ]);

    expect(search('')).toHaveLength(0);
    expect(search('  ')).toHaveLength(0);
  });
});

describe('search — ranking', () => {
  it('ranks exact title match above prefix match', async () => {
    await seedLinks([
      link({ title: 'Git', url: 'https://git-scm.com' }),
      link({ title: 'GitHub', url: 'https://github.com' }),
    ]);

    const results = search('git');
    expect(results[0].link.title).toBe('Git');
  });

  it('ranks keyword match highly', async () => {
    await seedLinks([
      link({ title: 'News Aggregator', url: 'https://example.com/news', keywords: [] }),
      link({ title: 'HN', url: 'https://hn.algolia.com', keywords: ['hackernews'] }),
    ]);

    const results = search('hackernews');
    expect(results[0].link.title).toBe('HN');
  });
});

describe('search — searchParam links', () => {
  it('extracts query param after first word', async () => {
    await seedLinks([
      link({
        title: 'HN Search',
        url: 'https://hn.algolia.com/?q={query}',
        keywords: ['hn'],
        searchParam: true,
      }),
    ]);

    const results = search('hn javascript');
    expect(results).toHaveLength(1);
    expect(results[0].queryParam).toBe('javascript');
  });

  it('returns no queryParam without trailing content', async () => {
    await seedLinks([
      link({
        title: 'HN Search',
        url: 'https://hn.algolia.com/?q={query}',
        keywords: ['hn'],
        searchParam: true,
      }),
    ]);

    const results = search('hn');
    expect(results).toHaveLength(1);
    expect(results[0].queryParam).toBe('');
  });

  it('deprioritizes non-search links when trailing content present', async () => {
    await seedLinks([
      link({ title: 'GitHub', url: 'https://github.com', keywords: ['gh'] }),
      link({
        title: 'GH Search',
        url: 'https://github.com/search?q={query}',
        keywords: ['gh'],
        searchParam: true,
      }),
    ]);

    const results = search('gh react');
    // The searchParam link should rank higher because non-search gets -15
    expect(results[0].link.title).toBe('GH Search');
  });
});
