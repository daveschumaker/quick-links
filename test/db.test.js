import { describe, it, expect, beforeEach } from 'vitest';
import * as db from '../src/js/db.js';

beforeEach(async () => {
  const database = await db.openDB();
  const names = [...database.objectStoreNames];
  for (const name of names) {
    const tx = database.transaction(name, 'readwrite');
    tx.objectStore(name).clear();
    await new Promise(r => { tx.oncomplete = r; });
  }
});

describe('db — link CRUD', () => {
  it('adds a link and retrieves it', async () => {
    const link = await db.addLink({
      title: 'GitHub',
      url: 'https://github.com',
      keywords: 'git, code',
      description: 'Code hosting',
    });

    expect(link.id).toBeDefined();
    expect(link.title).toBe('GitHub');
    expect(link.keywords).toEqual(['git', 'code']);

    const fetched = await db.getLink(link.id);
    expect(fetched.title).toBe('GitHub');
  });

  it('updates a link', async () => {
    const link = await db.addLink({
      title: 'GitHub',
      url: 'https://github.com',
      keywords: 'git',
    });

    await db.updateLink(link.id, { title: 'GitHub Inc', keywords: 'git, hosting' });
    const updated = await db.getLink(link.id);
    expect(updated.title).toBe('GitHub Inc');
    expect(updated.keywords).toEqual(['git', 'hosting']);
  });

  it('deletes a link', async () => {
    const link = await db.addLink({
      title: 'GitHub',
      url: 'https://github.com',
    });

    await db.deleteLink(link.id);
    const fetched = await db.getLink(link.id);
    expect(fetched).toBeUndefined();
  });

  it('normalizes keywords', async () => {
    const link = await db.addLink({
      title: 'Test',
      url: 'https://example.com',
      keywords: '  Git ,  CODE , , git  ',
    });
    // Deduped, trimmed, lowered
    expect(link.keywords).toEqual(['git', 'code']);
  });
});

describe('db — visits', () => {
  it('records and retrieves recent visits', async () => {
    const link = await db.addLink({ title: 'GH', url: 'https://github.com', keywords: '' });

    await db.recordVisit(link.id);
    await db.recordVisit(link.id, 'react');

    const visits = await db.getRecentVisits(10);
    expect(visits.length).toBeGreaterThanOrEqual(1);
    expect(visits[0].link.id).toBe(link.id);
  });

  it('respects visit limit', async () => {
    const l1 = await db.addLink({ title: 'A', url: 'https://a.com', keywords: '' });
    const l2 = await db.addLink({ title: 'B', url: 'https://b.com', keywords: '' });
    const l3 = await db.addLink({ title: 'C', url: 'https://c.com', keywords: '' });

    await db.recordVisit(l1.id);
    await db.recordVisit(l2.id);
    await db.recordVisit(l3.id);

    const visits = await db.getRecentVisits(2);
    expect(visits).toHaveLength(2);
  });

  it('gets visits for a specific link', async () => {
    const link = await db.addLink({ title: 'GH', url: 'https://github.com', keywords: '' });
    await db.recordVisit(link.id, 'react');
    await db.recordVisit(link.id, 'vue');

    const visits = await db.getVisitsForLink(link.id);
    expect(visits).toHaveLength(2);
  });
});

describe('db — favorites', () => {
  it('toggles favorite on and off', async () => {
    const link = await db.addLink({ title: 'GH', url: 'https://github.com', keywords: '' });
    expect(link.favorite).toBe(false);

    const toggled = await db.toggleFavorite(link.id);
    expect(toggled.favorite).toBe(true);

    const toggledBack = await db.toggleFavorite(link.id);
    expect(toggledBack.favorite).toBe(false);
  });
});

describe('db — full export/import', () => {
  it('exports and replaces all data', async () => {
    const l1 = await db.addLink({ title: 'A', url: 'https://a.com', keywords: 'alpha' });
    const l2 = await db.addLink({ title: 'B', url: 'https://b.com', keywords: 'beta' });
    await db.recordVisit(l1.id);
    await db.recordVisit(l2.id);

    const exported = await db.exportData();
    expect(exported.version).toBe(2);
    expect(exported.type).toBe('backup');
    expect(exported.links).toHaveLength(2);
    expect(exported.visits).toHaveLength(2);

    // Clear and reimport
    const database = await db.openDB();
    for (const name of [...database.objectStoreNames]) {
      const tx = database.transaction(name, 'readwrite');
      tx.objectStore(name).clear();
      await new Promise(r => { tx.oncomplete = r; });
    }

    await db.importData(exported);
    const all = await db.getAllLinks();
    expect(all).toHaveLength(2);
  });
});

describe('db — partial export', () => {
  it('exports only selected links as share bundle', async () => {
    const l1 = await db.addLink({ title: 'A', url: 'https://a.com', keywords: '' });
    await db.addLink({ title: 'B', url: 'https://b.com', keywords: '' });
    await db.addLink({ title: 'C', url: 'https://c.com', keywords: '' });

    const exported = await db.exportLinks([l1.id]);
    expect(exported.version).toBe(2);
    expect(exported.type).toBe('share');
    expect(exported.links).toHaveLength(1);
    expect(exported.links[0].title).toBe('A');
    // Share bundles should not include visits
    expect(exported.visits).toBeUndefined();
  });
});

describe('db — merge import', () => {
  it('adds new links without touching existing ones', async () => {
    await db.addLink({ title: 'Existing', url: 'https://existing.com', keywords: '' });

    const shareData = {
      version: 1,
      type: 'share',
      links: [
        { title: 'New A', url: 'https://new-a.com', keywords: [] },
        { title: 'New B', url: 'https://new-b.com', keywords: [] },
      ],
    };

    const result = await db.importDataMerge(shareData);
    expect(result.added).toBe(2);
    expect(result.skippedDup).toBe(0);
    expect(result.skippedMalformed).toBe(0);

    const all = await db.getAllLinks();
    expect(all).toHaveLength(3);
  });

  it('skips links with duplicate URLs', async () => {
    await db.addLink({ title: 'GitHub', url: 'https://github.com', keywords: '' });

    const shareData = {
      version: 1,
      type: 'share',
      links: [
        { title: 'GitHub', url: 'https://github.com', keywords: [] },
        { title: 'New', url: 'https://new.com', keywords: [] },
      ],
    };

    const result = await db.importDataMerge(shareData);
    expect(result.added).toBe(1);
    expect(result.skippedDup).toBe(1);

    const all = await db.getAllLinks();
    expect(all).toHaveLength(2);
    // Original should be preserved (not overwritten)
    const gh = all.find(l => l.url === 'https://github.com');
    expect(gh.title).toBe('GitHub');
  });

  it('generates fresh IDs to avoid collisions', async () => {
    const existing = await db.addLink({ title: 'A', url: 'https://a.com', keywords: '' });

    const shareData = {
      version: 1,
      type: 'share',
      links: [
        { id: existing.id, title: 'B', url: 'https://b.com', keywords: [] },
      ],
    };

    await db.importDataMerge(shareData);
    const all = await db.getAllLinks();
    const ids = all.map(l => l.id);
    // All IDs should be unique
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('rejects invalid format', async () => {
    await expect(db.importDataMerge(null)).rejects.toThrow();
    // Out-of-range schema versions are rejected; in-range (1, 2) are accepted.
    await expect(db.importDataMerge({ version: 3, links: [] })).rejects.toThrow();
    await expect(db.importDataMerge({ version: 0, links: [] })).rejects.toThrow();
    await expect(db.importDataMerge({ version: 1 })).rejects.toThrow(); // missing links array
  });

  it('accepts v1 and v2 schema versions', async () => {
    const r1 = await db.importDataMerge({ version: 1, links: [{ id: 'v1a', title: 'V1', url: 'https://v1.example.com', keywords: ['v1'] }] });
    expect(r1.added).toBe(1);
    const r2 = await db.importDataMerge({ version: 2, links: [{ id: 'v2a', title: 'V2', url: 'https://v2.example.com', keywords: ['v2'] }] });
    expect(r2.added).toBe(1);
  });
});

describe('db — settings', () => {
  it('gets and sets settings', async () => {
    const val = await db.getSetting('testKey', 'default');
    expect(val).toBe('default');

    await db.setSetting('testKey', 42);
    const updated = await db.getSetting('testKey');
    expect(updated).toBe(42);
  });
});

describe('db — import safety', () => {
  it('skips records with javascript: URLs', async () => {
    const data = {
      version: 1,
      type: 'share',
      links: [
        { title: 'Evil', url: 'javascript:alert(1)', keywords: [] },
        { title: 'Safe', url: 'https://safe.com', keywords: [] },
      ],
    };
    const result = await db.importDataMerge(data);
    expect(result.added).toBe(1);
    expect(result.skippedMalformed).toBe(1);
    const all = await db.getAllLinks();
    expect(all).toHaveLength(1);
    expect(all[0].title).toBe('Safe');
  });

  it('skips records with data: URLs', async () => {
    const data = {
      version: 1,
      type: 'share',
      links: [
        { title: 'Data', url: 'data:text/html,<h1>hi</h1>', keywords: [] },
      ],
    };
    const result = await db.importDataMerge(data);
    expect(result.added).toBe(0);
    expect(result.skippedMalformed).toBe(1);
  });

  it('skips records with file: URLs', async () => {
    const data = {
      version: 1,
      type: 'share',
      links: [
        { title: 'File', url: 'file:///etc/passwd', keywords: [] },
      ],
    };
    const result = await db.importDataMerge(data);
    expect(result.added).toBe(0);
    expect(result.skippedMalformed).toBe(1);
  });

  it('skips oversized favicon and keeps the link', async () => {
    // Build a base64 string longer than MAX_FAVICON_B64_LEN (28 KB)
    const hugeB64 = 'data:image/png;base64,' + 'A'.repeat(30 * 1024);
    const data = {
      version: 1,
      type: 'share',
      links: [
        { title: 'Big Icon', url: 'https://bigicon.com', keywords: [], faviconBase64: hugeB64 },
      ],
    };
    const result = await db.importDataMerge(data);
    expect(result.added).toBe(1);
    expect(result.skippedMalformed).toBe(0);
    const all = await db.getAllLinks();
    expect(all[0].favicon).toBeNull();
  });

  it('skips SVG favicon (disallowed MIME)', async () => {
    const svgB64 = 'data:image/svg+xml;base64,PHN2Zy8+';
    const data = {
      version: 1,
      type: 'share',
      links: [
        { title: 'SVG Icon', url: 'https://svgicon.com', keywords: [], faviconBase64: svgB64 },
      ],
    };
    const result = await db.importDataMerge(data);
    expect(result.added).toBe(1);
    expect(result.skippedMalformed).toBe(0);
    const all = await db.getAllLinks();
    expect(all[0].favicon).toBeNull();
  });

  it('importData (replace) also skips malformed records', async () => {
    const data = {
      version: 1,
      type: 'backup',
      links: [
        { title: 'OK', url: 'https://ok.com', keywords: [] },
        { title: 'Bad', url: 'javascript:alert(1)', keywords: [] },
      ],
      visits: [],
    };
    const result = await db.importData(data);
    expect(result.added).toBe(1);
    expect(result.skippedMalformed).toBe(1);
    const all = await db.getAllLinks();
    expect(all).toHaveLength(1);
    expect(all[0].title).toBe('OK');
  });
});
