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

// Register the service worker for offline support. Relative path so it
// works at the site root or under a subpath like /tools/quick-links/.
// On a new version, reload once the new SW activates so users get the
// fresh assets without having to close every tab first.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      reg.addEventListener('updatefound', () => {
        const newWorker = reg.installing;
        if (!newWorker) return;
        newWorker.addEventListener('statechange', () => {
          if (newWorker.state === 'activated' && navigator.serviceWorker.controller) {
            // Only reload if there's an existing controller — on a
            // brand-new install there's no "old version" to swap out.
            window.location.reload();
          }
        });
      });
    }).catch((err) => {
      console.warn('SW registration failed:', err);
    });
  });
}
