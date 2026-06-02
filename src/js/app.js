// app.js — Entry point for Quick Links

import * as db from './db.js';
import * as search from './search.js';
import { renderApp, renderPanels } from './ui.js';

async function init() {
  try {
    // Open IndexedDB
    await db.openDB();

    // Apply scan setting before render
    const scanEnabled = await db.getSetting('scanEnabled', true);
    if (!scanEnabled) document.body.classList.add('no-scan');

    // Load search cache
    await search.loadCache();

    // Render the app
    const root = document.getElementById('app');
    renderApp(root);

    // Render recent links (and toggle empty state)
    await renderPanels();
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
