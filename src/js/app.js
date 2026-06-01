// app.js — Entry point for Quick Links

import * as db from './db.js';
import * as search from './search.js';
import { renderApp, renderRecentLinks } from './ui.js';

async function init() {
  try {
    // Open IndexedDB
    await db.openDB();

    // Load search cache
    await search.loadCache();

    // Render the app
    const root = document.getElementById('app');
    renderApp(root);

    // Render recent links (and toggle empty state)
    await renderRecentLinks();

    // Focus search on desktop (skip on mobile to avoid keyboard popup)
    const isMobile = window.matchMedia('(hover: none)').matches;
    if (!isMobile) {
      const input = document.querySelector('.search-input');
      if (input) input.focus();
    }
  } catch (err) {
    console.error('Quick Links init failed:', err);
    document.getElementById('app').innerHTML = `
      <div class="empty-state" style="padding-top:120px">
        <div class="empty-icon">⚠️</div>
        <h2>Something went wrong</h2>
        <p>${err.message}</p>
      </div>
    `;
  }
}

// Boot
init();
