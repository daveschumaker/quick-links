// ui.js — DOM manipulation for Quick Links

import * as db from './db.js';
import * as search from './search.js';

// ---- Constants ----
const AVATAR_COLORS = ['#e06c75', '#98c379', '#e5c07b', '#61afef', '#c678dd', '#56b6c2'];

function avatarColor(title) {
  return AVATAR_COLORS[(title || '?').toLowerCase().charCodeAt(0) % AVATAR_COLORS.length];
}

// ---- State ----
let results = [];
let selectedIndex = 0;
let dropdownOpen = false;
let currentEditId = null;
let faviconBlob = null;       // pending favicon for add/edit modal
let faviconRemoved = false;

// ---- DOM refs (set during render) ----
let inputEl, dropdownEl, recentEl, fabEl, clearEl;

// ---- Favicon Processing ----

function processFaviconFile(file) {
  return new Promise((resolve, reject) => {
    if (!['image/png', 'image/webp', 'image/jpeg'].includes(file.type)) {
      reject(new Error('Invalid file type'));
      return;
    }
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const size = 128;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');

      // Center-crop to fill 128×128
      const scale = Math.max(size / img.width, size / img.height);
      const sw = img.width * scale;
      const sh = img.height * scale;
      const dx = (size - sw) / 2;
      const dy = (size - sh) / 2;
      ctx.drawImage(img, dx, dy, sw, sh);

      canvas.toBlob(blob => {
        URL.revokeObjectURL(url);
        resolve(blob);
      }, 'image/png', 0.9);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to load image'));
    };
    img.src = url;
  });
}

// ---- Letter Avatar HTML ----

function letterAvatarHTML(title, size = 32) {
  const letter = (title || '?').charAt(0).toUpperCase();
  const bg = avatarColor(title || '');
  const fontSize = Math.round(size * 0.47);
  return `<div class="letter-avatar" style="width:${size}px;height:${size}px;background:${bg};font-size:${fontSize}px">${letter}</div>`;
}

function faviconHTML(link, size = 32) {
  const url = db.getFaviconURL(link);
  if (url) {
    return `<img class="favicon" src="${url}" width="${size}" height="${size}" alt="" data-favicon-url="${url}">`;
  }
  return letterAvatarHTML(link.title, size);
}

// ---- Build the main page ----

export function renderApp(root) {
  root.innerHTML = '';

  // Page header (always visible)
  const header = document.createElement('div');
  header.className = 'page-header';
  header.innerHTML = `
    <svg class="header-icon"><use href="#icon-link"/></svg>
    <h1>Quick Links <span class="version">v1.0</span></h1>
    <div class="header-actions">
      <button class="header-btn" id="btn-import" title="Import links">Import</button>
      <button class="header-btn" id="btn-export" title="Export links">Export</button>
      <input type="file" id="import-file" accept=".json" class="hidden">
    </div>
  `;

  // Search container
  const searchContainer = document.createElement('div');
  searchContainer.className = 'search-container';
  searchContainer.innerHTML = `
    <div class="search-wrap">
      <svg class="search-icon"><use href="#icon-search"/></svg>
      <input type="text" class="search-input" placeholder="Search links..." autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">
      <button class="search-clear" aria-label="Clear search"><svg><use href="#icon-x"/></svg></button>
    </div>
    <div class="results-dropdown hidden"></div>
  `;
  inputEl = searchContainer.querySelector('.search-input');
  dropdownEl = searchContainer.querySelector('.results-dropdown');
  clearEl = searchContainer.querySelector('.search-clear');

  // Recent section
  recentEl = document.createElement('div');
  recentEl.className = 'recent-section';

  // FAB
  fabEl = document.createElement('button');
  fabEl.className = 'fab pulse';
  fabEl.setAttribute('aria-label', 'Add link');
  fabEl.innerHTML = '<svg><use href="#icon-plus"/></svg>';

  root.appendChild(header);
  root.appendChild(searchContainer);
  root.appendChild(recentEl);
  document.body.appendChild(fabEl);

  // Events
  inputEl.addEventListener('input', onSearchInput);
  inputEl.addEventListener('keydown', onSearchKeydown);
  inputEl.addEventListener('focus', onSearchFocus);
  clearEl.addEventListener('click', onClearSearch);
  fabEl.addEventListener('click', () => openModal(null));

  // Close dropdown on outside click
  document.addEventListener('click', (e) => {
    if (dropdownOpen && !e.target.closest('.search-container')) {
      closeDropdown();
    }
  });

  // Import / Export
  const importFile = header.querySelector('#import-file');
  header.querySelector('#btn-export').addEventListener('click', onExport);
  header.querySelector('#btn-import').addEventListener('click', () => importFile.click());
  importFile.addEventListener('change', (e) => onImport(e));
}

// ---- Search Input Handlers ----

const debouncedSearch = search.debounce(performSearch, 150);

function onSearchInput() {
  const val = inputEl.value;
  clearEl.classList.toggle('visible', val.length > 0);
  if (val.trim() === '') {
    closeDropdown();
    return;
  }
  debouncedSearch(val);
}

function onClearSearch() {
  inputEl.value = '';
  clearEl.classList.remove('visible');
  closeDropdown();
  inputEl.focus();
}

function performSearch(query) {
  results = search.search(query);
  selectedIndex = 0;
  renderResults();
}

function onSearchKeydown(e) {
  if (!dropdownOpen || results.length === 0) {
    if (e.key === 'Escape') {
      inputEl.value = '';
      clearEl.classList.remove('visible');
      closeDropdown();
    }
    return;
  }

  switch (e.key) {
    case 'ArrowDown':
      e.preventDefault();
      selectedIndex = (selectedIndex + 1) % results.length;
      updateSelected();
      break;
    case 'ArrowUp':
      e.preventDefault();
      selectedIndex = (selectedIndex - 1 + results.length) % results.length;
      updateSelected();
      break;
    case 'Enter':
      e.preventDefault();
      openLink(results[selectedIndex].link);
      break;
    case 'Escape':
      closeDropdown();
      break;
  }
}

function onSearchFocus() {
  if (inputEl.value.trim() && !dropdownOpen) {
    performSearch(inputEl.value);
  }
}

// ---- Results Rendering ----

function renderResults() {
  if (results.length === 0) {
    dropdownEl.innerHTML = '<div class="no-results">No links found</div>';
    dropdownEl.classList.remove('hidden');
    dropdownOpen = true;
    return;
  }

  const html = results.map(({ link }, i) => {
    const sel = i === selectedIndex ? ' selected' : '';
    const domain = extractDomain(link.url);
    return `
      <div class="result-item${sel}" data-index="${i}" data-link-id="${link.id}">
        ${faviconHTML(link)}
        <div class="info">
          <div class="title">${esc(link.title)}</div>
          ${link.description ? `<div class="desc">${esc(link.description)}</div>` : ''}
          <div class="url-hint">${esc(domain)}</div>
        </div>
        <div class="actions">
          <button class="action-btn" data-edit-id="${link.id}" aria-label="Edit" title="Edit">
            <svg><use href="#icon-edit"/></svg>
          </button>
          <button class="action-btn" data-delete-id="${link.id}" aria-label="Delete" title="Delete">
            <svg><use href="#icon-trash"/></svg>
          </button>
        </div>
      </div>
    `;
  }).join('');

  dropdownEl.innerHTML = html;
  dropdownEl.classList.remove('hidden');
  dropdownOpen = true;

  // Click handlers — use event delegation
  dropdownEl.addEventListener('click', onResultClick);
}

function onResultClick(e) {
  // Edit button
  const editBtn = e.target.closest('[data-edit-id]');
  if (editBtn) {
    e.stopPropagation();
    openModal(editBtn.dataset.editId);
    return;
  }
  // Delete button
  const deleteBtn = e.target.closest('[data-delete-id]');
  if (deleteBtn) {
    e.stopPropagation();
    confirmDelete(deleteBtn.dataset.deleteId);
    return;
  }
  // Result item
  const item = e.target.closest('.result-item');
  if (item) {
    const idx = parseInt(item.dataset.index, 10);
    if (!isNaN(idx) && results[idx]) {
      openLink(results[idx].link);
    }
  }
}

function updateSelected() {
  dropdownEl.querySelectorAll('.result-item').forEach((el, i) => {
    el.classList.toggle('selected', i === selectedIndex);
  });
  const sel = dropdownEl.querySelector('.result-item.selected');
  if (sel) sel.scrollIntoView({ block: 'nearest' });
}

function closeDropdown() {
  dropdownOpen = false;
  dropdownEl.classList.add('hidden');
  // Remove event listener to avoid duplicates
  dropdownEl.removeEventListener('click', onResultClick);
  // Revoke any object URLs for favicons
  dropdownEl.querySelectorAll('[data-favicon-url]').forEach(img => {
    URL.revokeObjectURL(img.dataset.faviconUrl);
  });
}

// ---- Confirm Delete ----

async function confirmDelete(linkId) {
  const link = await db.getLink(linkId);
  if (!link) return;
  if (!confirm(`Delete "${link.title}"?`)) return;
  await db.deleteLink(linkId);
  await search.invalidateCache();
  await renderRecentLinks();
  closeDropdown();
  inputEl.value = '';
  clearEl.classList.remove('visible');
}

// ---- Open Link ----

async function openLink(link) {
  closeDropdown();
  inputEl.value = '';
  clearEl.classList.remove('visible');
  await db.recordVisit(link.id);
  search.invalidateCache();
  renderRecentLinks();
  window.open(link.url, '_blank', 'noopener');
}

// ---- Recent Links ----

export async function renderRecentLinks() {
  const visits = await db.getRecentVisits(10);
  const links = search.getCache();

  if (visits.length === 0) {
    recentEl.innerHTML = '';
    return;
  }

  let html = '<div class="recent-heading">Recently Used</div>';
  for (const { link } of visits) {
    const domain = extractDomain(link.url);
    html += `
      <div class="recent-item" data-link-id="${link.id}">
        ${faviconHTML(link, 28)}
        <div class="info">
          <div class="title">${esc(link.title)}</div>
          <div class="url-hint">${esc(domain)}</div>
        </div>
        <div class="actions">
          <button class="action-btn" data-edit-id="${link.id}" aria-label="Edit" title="Edit">
            <svg><use href="#icon-edit"/></svg>
          </button>
          <button class="action-btn" data-delete-id="${link.id}" aria-label="Delete" title="Delete">
            <svg><use href="#icon-trash"/></svg>
          </button>
        </div>
      </div>
    `;
  }
  recentEl.innerHTML = html;

  recentEl.querySelectorAll('.recent-item').forEach(el => {
    // Edit
    el.querySelector('[data-edit-id]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      openModal(el.dataset.linkId);
    });
    // Delete
    el.querySelector('[data-delete-id]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      confirmDelete(el.dataset.linkId);
    });
    // Open
    el.addEventListener('click', () => {
      const id = el.dataset.linkId;
      const link = links.find(l => l.id === id);
      if (link) openLink(link);
    });
  });
}

// ---- Add/Edit Modal ----

async function openModal(linkId) {
  currentEditId = linkId;
  faviconBlob = null;
  faviconRemoved = false;

  const isEdit = !!linkId;
  let link = null;
  if (isEdit) {
    link = await db.getLink(linkId);
    if (!link) return;
  }

  // Close dropdown if open
  closeDropdown();

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <button class="modal-back" aria-label="Close"><svg><use href="#icon-arrow-left"/></svg></button>
        <div class="modal-title">${isEdit ? 'Edit Link' : 'Add Link'}</div>
      </div>

      <div class="form-group">
        <label for="field-title">Title</label>
        <input type="text" id="field-title" value="${isEdit ? esc(link.title) : ''}" placeholder="e.g. GitHub">
      </div>

      <div class="form-group">
        <label for="field-desc">Description</label>
        <textarea id="field-desc" placeholder="Short description (optional)">${isEdit ? esc(link.description) : ''}</textarea>
      </div>

      <div class="form-group">
        <label for="field-url">URL</label>
        <input type="url" id="field-url" value="${isEdit ? esc(link.url) : ''}" placeholder="https://example.com">
      </div>

      <div class="form-group">
        <label for="field-keywords">Keywords (comma separated)</label>
        <input type="text" id="field-keywords" value="${isEdit ? esc(link.keywords.join(', ')) : ''}" placeholder="git, hosting, code">
      </div>

      <div class="form-group">
        <label>Favicon</label>
        <div class="favicon-group">
          <div class="favicon-preview" id="favicon-preview">
            ${isEdit && link.favicon
              ? `<img src="${db.getFaviconURL(link)}" alt="favicon">`
              : '<span class="placeholder-text">No<br>icon</span>'}
          </div>
          <div class="favicon-actions">
            <button class="btn-sm" id="favicon-choose">Choose File</button>
            ${isEdit && link.favicon ? '<button class="btn-danger-sm" id="favicon-remove">Remove</button>' : ''}
            <input type="file" id="favicon-file" accept="image/png,image/webp,image/jpeg" class="hidden">
          </div>
        </div>
      </div>

      <div class="modal-footer">
        ${isEdit ? `<button class="btn-delete" id="btn-delete"><svg><use href="#icon-trash"/></svg> Delete</button>` : '<span></span>'}
        <button class="btn-save" id="btn-save">Save</button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  fabEl.classList.add('hidden');

  // Elements
  const titleInput = overlay.querySelector('#field-title');
  const descInput = overlay.querySelector('#field-desc');
  const urlInput = overlay.querySelector('#field-url');
  const kwInput = overlay.querySelector('#field-keywords');
  const previewEl = overlay.querySelector('#favicon-preview');
  const fileInput = overlay.querySelector('#favicon-file');
  const chooseBtn = overlay.querySelector('#favicon-choose');
  const removeBtn = overlay.querySelector('#favicon-remove');
  const saveBtn = overlay.querySelector('#btn-save');
  const deleteBtn = overlay.querySelector('#btn-delete');
  const backBtn = overlay.querySelector('.modal-back');

  // Focus title
  titleInput.focus();

  // Close
  const closeModal = () => {
    overlay.remove();
    fabEl.classList.remove('hidden');
    // Revoke any object URL in preview
    const img = previewEl.querySelector('img');
    if (img && img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
  };

  backBtn.addEventListener('click', closeModal);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal();
  });

  // Favicon choose
  chooseBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    try {
      faviconBlob = await processFaviconFile(file);
      faviconRemoved = false;
      const url = URL.createObjectURL(faviconBlob);
      const old = previewEl.querySelector('img');
      if (old && old.src.startsWith('blob:')) URL.revokeObjectURL(old.src);
      previewEl.innerHTML = `<img src="${url}" alt="favicon">`;
    } catch (err) {
      console.error('Favicon processing failed:', err);
    }
    fileInput.value = '';
  });

  // Favicon remove
  if (removeBtn) {
    removeBtn.addEventListener('click', () => {
      faviconRemoved = true;
      faviconBlob = null;
      const old = previewEl.querySelector('img');
      if (old && old.src.startsWith('blob:')) URL.revokeObjectURL(old.src);
      previewEl.innerHTML = '<span class="placeholder-text">No<br>icon</span>';
    });
  }

  // Save
  saveBtn.addEventListener('click', async () => {
    const title = titleInput.value.trim();
    const url = urlInput.value.trim();
    if (!title || !url) {
      if (!title) titleInput.style.borderColor = 'var(--color-danger)';
      if (!url) urlInput.style.borderColor = 'var(--color-danger)';
      return;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';

    try {
      if (isEdit) {
        const changes = {
          title,
          description: descInput.value.trim(),
          url,
          keywords: kwInput.value,
        };
        if (faviconBlob) {
          changes.favicon = faviconBlob;
        } else if (faviconRemoved) {
          changes.favicon = null;
        }
        await db.updateLink(currentEditId, changes);
      } else {
        await db.addLink({
          title,
          description: descInput.value.trim(),
          url,
          keywords: kwInput.value,
          favicon: faviconBlob || null,
        });
      }

      await search.invalidateCache();
      await renderRecentLinks();
      closeModal();
    } catch (err) {
      console.error('Save failed:', err);
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save';
    }
  });

  // Delete (from modal)
  if (deleteBtn) {
    deleteBtn.addEventListener('click', async () => {
      if (!confirm(`Delete "${link.title}"?`)) return;
      deleteBtn.disabled = true;
      try {
        await db.deleteLink(currentEditId);
        await search.invalidateCache();
        await renderRecentLinks();
        closeModal();
      } catch (err) {
        console.error('Delete failed:', err);
        deleteBtn.disabled = false;
      }
    });
  }

  // Escape to close
  const onKey = (e) => {
    if (e.key === 'Escape') {
      closeModal();
      document.removeEventListener('keydown', onKey);
    }
  };
  document.addEventListener('keydown', onKey);
}

// ---- Import / Export Handlers ----

async function onExport() {
  try {
    const data = await db.exportData();
    const json = JSON.stringify(data, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const date = new Date().toISOString().slice(0, 10);
    a.download = `quick-links-export-${date}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch (err) {
    console.error('Export failed:', err);
    alert('Export failed: ' + err.message);
  }
}

async function onImport(e) {
  const file = e.target.files[0];
  if (!file) return;

  const links = search.getCache();
  const msg = links.length > 0
    ? `This will replace all ${links.length} existing link(s) with the imported data. Continue?`
    : 'Import links from this file?';

  if (!confirm(msg)) {
    e.target.value = '';
    return;
  }

  try {
    const text = await file.text();
    const data = JSON.parse(text);
    await db.importData(data);
    await search.invalidateCache();
    await renderRecentLinks();
    const count = search.getCache().length;
    alert(`Imported ${count} link(s) successfully.`);
  } catch (err) {
    console.error('Import failed:', err);
    alert('Import failed: ' + err.message);
  }
  e.target.value = '';
}

// ---- Helpers ----

function extractDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function esc(str) {
  const d = document.createElement('div');
  d.textContent = str || '';
  return d.innerHTML;
}
