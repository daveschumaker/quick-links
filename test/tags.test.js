import { describe, it, expect, beforeEach } from 'vitest';
import { search, loadCache, invalidateCache } from '../src/js/search.js';
import 'fake-indexeddb';
import * as db from '../src/js/db.js';

function link(overrides) {
  return {
    title: 'Test Link',
    description: '',
    url: 'https://example.com',
    keywords: '',
    tags: '',
    ...overrides,
  };
}

async function seedLinks(links) {
  for (const l of links) {
    await db.addLink(l);
  }
  await loadCache();
}

beforeEach(async () => {
  const database = await db.openDB();
  const names = [...database.objectStoreNames];
  for (const name of names) {
    const tx = database.transaction(name, 'readwrite');
    tx.objectStore(name).clear();
    await new Promise(r => { tx.oncomplete = r; });
  }
  await invalidateCache();
});

describe('tags — normalization', () => {
  it('normalizes tags to lowercase with hyphens', async () => {
    const l = await db.addLink(link({ title: 'A', url: 'https://a.com', tags: 'Dev Tools, Social Media, WORK' }));
    expect(l.tags).toEqual(['dev-tools', 'social-media', 'work']);
  });

  it('deduplicates tags', async () => {
    const l = await db.addLink(link({ title: 'A', url: 'https://a.com', tags: 'dev, Dev, DEV' }));
    expect(l.tags).toEqual(['dev']);
  });

  it('handles empty tags', async () => {
    const l = await db.addLink(link({ title: 'A', url: 'https://a.com', tags: '' }));
    expect(l.tags).toEqual([]);
  });
});

describe('tags — search with #', () => {
  it('finds links by exact tag with # prefix', async () => {
    await seedLinks([
      link({ title: 'GitHub', url: 'https://github.com', tags: 'dev, code' }),
      link({ title: 'Twitter', url: 'https://twitter.com', tags: 'social' }),
    ]);

    const results = search('#dev');
    expect(results).toHaveLength(1);
    expect(results[0].link.title).toBe('GitHub');
  });

  it('finds links by tag prefix with #', async () => {
    await seedLinks([
      link({ title: 'GitHub', url: 'https://github.com', tags: 'dev-tools' }),
      link({ title: 'Twitter', url: 'https://twitter.com', tags: 'social' }),
    ]);

    const results = search('#dev');
    expect(results).toHaveLength(1);
    expect(results[0].link.title).toBe('GitHub');
  });

  it('does not match title/keyword when using #', async () => {
    await seedLinks([
      link({ title: 'Developer News', url: 'https://dev.news', keywords: 'dev', tags: '' }),
      link({ title: 'GitHub', url: 'https://github.com', tags: 'dev' }),
    ]);

    const results = search('#dev');
    // Should only match the tagged link, not the one with "dev" in title/keywords
    expect(results).toHaveLength(1);
    expect(results[0].link.title).toBe('GitHub');
  });

  it('returns empty for unmatched tag', async () => {
    await seedLinks([
      link({ title: 'GitHub', url: 'https://github.com', tags: 'dev' }),
    ]);

    expect(search('#social')).toHaveLength(0);
  });

  it('# with no text returns empty', async () => {
    await seedLinks([
      link({ title: 'GitHub', url: 'https://github.com', tags: 'dev' }),
    ]);

    expect(search('#')).toHaveLength(0);
  });
});

describe('tags — score boost in normal search', () => {
  it('tag match boosts score in normal search', async () => {
    await seedLinks([
      link({ title: 'My Site', url: 'https://a.com', keywords: '', tags: 'dev' }),
      link({ title: 'Dev Tools', url: 'https://b.com', keywords: '', tags: '' }),
    ]);

    const results = search('dev');
    // Both match by title/keyword, but the tagged one should rank higher
    expect(results[0].link.title).toBe('My Site');
  });
});

describe('tags — export/import', () => {
  it('exports and imports tags', async () => {
    await db.addLink(link({ title: 'GH', url: 'https://github.com', keywords: '', tags: 'dev, code' }));

    const exported = await db.exportData();
    expect(exported.links[0].tags).toEqual(['dev', 'code']);

    // Reimport
    const database = await db.openDB();
    for (const name of [...database.objectStoreNames]) {
      const tx = database.transaction(name, 'readwrite');
      tx.objectStore(name).clear();
      await new Promise(r => { tx.oncomplete = r; });
    }

    await db.importData(exported);
    const all = await db.getAllLinks();
    expect(all[0].tags).toEqual(['dev', 'code']);
  });

  it('merge import preserves tags', async () => {
    await db.addLink(link({ title: 'A', url: 'https://a.com', keywords: '', tags: 'existing' }));

    const result = await db.importDataMerge({
      version: 1,
      links: [{ title: 'B', url: 'https://b.com', keywords: [], tags: ['new', 'stuff'] }],
    });

    expect(result.added).toBe(1);
    const all = await db.getAllLinks();
    const b = all.find(l => l.url === 'https://b.com');
    expect(b.tags).toEqual(['new', 'stuff']);
  });
});

describe('tags — #tag with filter', () => {
  it('#news hack filters to tag+keyword matches', async () => {
    await seedLinks([
      link({ title: 'Hacker News', url: 'https://hn.com', tags: 'news', keywords: 'hack' }),
      link({ title: 'CNN', url: 'https://cnn.com', tags: 'news' }),
      link({ title: 'Reddit', url: 'https://reddit.com', tags: 'social', keywords: 'hack' }),
    ]);

    const results = search('#news hack');
    expect(results).toHaveLength(2); // Both #news links, but Hacker News ranked higher
    expect(results[0].link.title).toBe('Hacker News');
    expect(results[1].link.title).toBe('CNN');
  });

  it('#news with filter excludes non-matching tags', async () => {
    await seedLinks([
      link({ title: 'Hacker News', url: 'https://hn.com', tags: 'news' }),
      link({ title: 'Reddit', url: 'https://reddit.com', tags: 'social' }),
    ]);

    const results = search('#news');
    expect(results).toHaveLength(1);
    expect(results[0].link.title).toBe('Hacker News');
  });

  it('#news hack does not show results from other tags', async () => {
    await seedLinks([
      link({ title: 'Hacker News', url: 'https://hn.com', tags: 'news' }),
      link({ title: 'Hack The Box', url: 'https://htb.com', tags: 'security', keywords: 'hack' }),
    ]);

    const results = search('#news hack');
    expect(results).toHaveLength(1);
    expect(results[0].link.title).toBe('Hacker News');
  });
});
