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
let faviconRemoved = false;
let cropState = null;
// cropState: { img, scale, offset:{x,y}, dispW, dispH, minOffset:{x,y}, canDrag }

// ---- DOM refs (set during render) ----
let inputEl, dropdownEl, recentEl, fabEl, clearEl;

// ---- Toast Notifications ----

function showToast(message, type = 'success', duration = 2500) {
  document.querySelectorAll('.toast').forEach(t => t.remove());
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transition = 'opacity 0.3s';
    setTimeout(() => toast.remove(), 300);
  }, duration);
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

// ---- Crop System ----

const CROP_SIZE = 128;

function renderCropToBlob(state) {
  return new Promise((resolve, reject) => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = CROP_SIZE;
      canvas.height = CROP_SIZE;
      const ctx = canvas.getContext('2d');
      const { img, scale, offset } = state;
      // Map viewport offset to source image coordinates
      const srcX = Math.max(0, -offset.x / scale);
      const srcY = Math.max(0, -offset.y / scale);
      const srcW = CROP_SIZE / scale;
      const srcH = CROP_SIZE / scale;
      ctx.drawImage(img, srcX, srcY, srcW, srcH, 0, 0, CROP_SIZE, CROP_SIZE);
      canvas.toBlob(blob => {
        if (blob) resolve(blob);
        else reject(new Error('Canvas toBlob returned null'));
      }, 'image/png', 0.9);
    } catch (err) {
      reject(err);
    }
  });
}

function setupCropPreview(previewEl, file) {
  return new Promise((resolve, reject) => {
    if (!['image/png', 'image/webp', 'image/jpeg'].includes(file.type)) {
      showToast('Invalid file type. Use PNG, WEBP, or JPG.', 'error');
      reject(new Error('Invalid file type'));
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      showToast('Image too large. Max 10 MB.', 'error');
      reject(new Error('File too large'));
      return;
    }

    const img = new Image();
    const objectURL = URL.createObjectURL(file);

    img.onload = () => {
      const scale = Math.max(CROP_SIZE / img.naturalWidth, CROP_SIZE / img.naturalHeight);
      const dispW = img.naturalWidth * scale;
      const dispH = img.naturalHeight * scale;
      const ox = (CROP_SIZE - dispW) / 2;
      const oy = (CROP_SIZE - dispH) / 2;
      const canDrag = Math.round(dispW) > CROP_SIZE || Math.round(dispH) > CROP_SIZE;

      cropState = {
        img,
        objectURL,
        scale,
        offset: { x: ox, y: oy },
        dispW,
        dispH,
        minOffset: { x: CROP_SIZE - dispW, y: CROP_SIZE - dispH },
        canDrag,
      };

      // Build crop UI
      previewEl.innerHTML = '';
      previewEl.classList.add('crop-active');
      previewEl.classList.remove('has-image');

      const cropImg = document.createElement('img');
      cropImg.src = objectURL;
      cropImg.style.width = dispW + 'px';
      cropImg.style.height = dispH + 'px';
      cropImg.style.left = ox + 'px';
      cropImg.style.top = oy + 'px';
      previewEl.appendChild(cropImg);

      if (canDrag) {
        const hint = document.createElement('div');
        hint.className = 'crop-hint';
        hint.textContent = 'Drag to adjust';
        previewEl.appendChild(hint);
        attachCropDrag(previewEl, cropImg, hint);
      }

      resolve();
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectURL);
      showToast('Failed to load image file.', 'error');
      reject(new Error('Failed to load image'));
    };

    img.src = objectURL;
  });
}

function attachCropDrag(container, cropImg, hint) {
  let dragging = false;
  let startPointer = { x: 0, y: 0 };
  let startOffset = { x: 0, y: 0 };
  let hintHidden = false;

  container.addEventListener('pointerdown', (e) => {
    if (!cropState) return;
    e.preventDefault();
    dragging = true;
    startPointer = { x: e.clientX, y: e.clientY };
    startOffset = { x: cropState.offset.x, y: cropState.offset.y };
    container.setPointerCapture(e.pointerId);
    container.style.cursor = 'grabbing';
    if (!hintHidden && hint) {
      hint.style.opacity = '0';
      hintHidden = true;
    }
  });

  container.addEventListener('pointermove', (e) => {
    if (!dragging || !cropState) return;
    e.preventDefault();
    const dx = e.clientX - startPointer.x;
    const dy = e.clientY - startPointer.y;
    cropState.offset.x = Math.max(cropState.minOffset.x, Math.min(0, startOffset.x + dx));
    cropState.offset.y = Math.max(cropState.minOffset.y, Math.min(0, startOffset.y + dy));
    cropImg.style.left = cropState.offset.x + 'px';
    cropImg.style.top = cropState.offset.y + 'px';
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    container.style.cursor = 'grab';
  };
  container.addEventListener('pointerup', endDrag);
  container.addEventListener('pointercancel', endDrag);
}

function clearCropState() {
  if (cropState?.objectURL) {
    URL.revokeObjectURL(cropState.objectURL);
  }
  cropState = null;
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
    const query = inputEl.value.trim();
    dropdownEl.innerHTML = `<div class="no-results">No links found · <button class="no-results-add" data-add-query="${esc(query)}">Add it?</button></div>`;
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
          <div class="url-hint">${esc(domain)} · Added ${formatDate(link.createdAt)}</div>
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

  // "Add it?" button for no results
  const addBtn = dropdownEl.querySelector('.no-results-add');
  if (addBtn) {
    addBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeDropdown();
      openModal(null, addBtn.dataset.addQuery);
    });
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
  try {
    await db.deleteLink(linkId);
    await search.invalidateCache();
    await renderRecentLinks();
    closeDropdown();
    inputEl.value = '';
    clearEl.classList.remove('visible');
    showToast(`Deleted "${link.title}"`);
  } catch (err) {
    console.error('Delete failed:', err);
    showToast('Failed to delete link.', 'error');
  }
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

async function openModal(linkId, prefillTitle = '') {
  currentEditId = linkId;
  faviconRemoved = false;
  clearCropState();

  const isEdit = !!linkId;
  let link = null;
  if (isEdit) {
    link = await db.getLink(linkId);
    if (!link) return;
  }

  // Close dropdown if open
  closeDropdown();

  const hasExistingFavicon = isEdit && link.favicon;

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <button class="modal-back" aria-label="Close"><svg><use href="#icon-arrow-left"/></svg></button>
        <div class="modal-title">${isEdit ? 'Edit Link' : 'Add Link'}</div>
      </div>

      ${isEdit ? `<div class="modal-meta">Added ${formatDate(link.createdAt)}${link.updatedAt !== link.createdAt ? ` · Edited ${formatDate(link.updatedAt)}` : ''}</div>` : ''}

      <div class="form-group">
        <label for="field-title">Title</label>
        <input type="text" id="field-title" value="${isEdit ? esc(link.title) : esc(prefillTitle)}" placeholder="e.g. GitHub">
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
          <div class="favicon-preview${hasExistingFavicon ? ' has-image' : ''}" id="favicon-preview">
            ${hasExistingFavicon
              ? `<img src="${db.getFaviconURL(link)}" alt="favicon">`
              : '<span class="placeholder-text">No<br>icon</span>'}
          </div>
          <div class="favicon-actions">
            <button class="btn-sm" id="favicon-choose">Choose File</button>
            <button class="btn-danger-sm${hasExistingFavicon ? '' : ' hidden'}" id="favicon-remove">Remove</button>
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

  // Clear error borders on input
  const clearError = (el) => { el.classList.remove('field-error'); };
  titleInput.addEventListener('input', () => clearError(titleInput));
  urlInput.addEventListener('input', () => clearError(urlInput));

  // Close
  const closeModal = () => {
    overlay.remove();
    fabEl.classList.remove('hidden');
    // Clean up object URLs
    const img = previewEl.querySelector('img');
    if (img && img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
    clearCropState();
  };

  backBtn.addEventListener('click', closeModal);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal();
  });

  // ---- Favicon: choose file ----
  chooseBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    fileInput.value = '';

    // Clean up previous state
    const oldImg = previewEl.querySelector('img');
    if (oldImg && oldImg.src.startsWith('blob:')) URL.revokeObjectURL(oldImg.src);
    clearCropState();
    faviconRemoved = false;

    try {
      await setupCropPreview(previewEl, file);
      // Show remove button
      removeBtn.classList.remove('hidden');
    } catch (err) {
      // setupCropPreview already showed a toast
    }
  });

  // ---- Favicon: remove ----
  removeBtn.addEventListener('click', () => {
    faviconRemoved = true;
    clearCropState();
    const oldImg = previewEl.querySelector('img');
    if (oldImg && oldImg.src.startsWith('blob:')) URL.revokeObjectURL(oldImg.src);
    previewEl.innerHTML = '<span class="placeholder-text">No<br>icon</span>';
    previewEl.classList.remove('crop-active', 'has-image');
    removeBtn.classList.add('hidden');
  });

  // ---- Save ----
  saveBtn.addEventListener('click', async () => {
    const title = titleInput.value.trim();
    const url = urlInput.value.trim();

    // Validate
    let valid = true;
    if (!title) {
      titleInput.classList.add('field-error');
      valid = false;
    }
    if (!url) {
      urlInput.classList.add('field-error');
      showToast('URL is required.', 'error');
      valid = false;
    } else if (!/^https?:\/\/.+/i.test(url)) {
      urlInput.classList.add('field-error');
      showToast('URL must start with http:// or https://', 'error');
      valid = false;
    }
    if (!valid) return;

    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';

    try {
      // Render crop to blob if crop is active
      let faviconBlob = null;
      if (cropState) {
        faviconBlob = await renderCropToBlob(cropState);
      }

      if (isEdit) {
        const changes = {
          title,
          description: descInput.value.trim(),
          url,
          keywords: kwInput.value,
        };
        if (cropState) {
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
          favicon: faviconBlob,
        });
      }

      await search.invalidateCache();
      await renderRecentLinks();
      closeModal();
      showToast(isEdit ? 'Link updated!' : 'Link added!');
    } catch (err) {
      console.error('Save failed:', err);
      showToast('Save failed: ' + err.message, 'error');
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save';
    }
  });

  // ---- Delete (from modal) ----
  if (deleteBtn) {
    deleteBtn.addEventListener('click', async () => {
      if (!confirm(`Delete "${link.title}"?`)) return;
      deleteBtn.disabled = true;
      try {
        await db.deleteLink(currentEditId);
        await search.invalidateCache();
        await renderRecentLinks();
        closeModal();
        showToast(`Deleted "${link.title}"`);
      } catch (err) {
        console.error('Delete failed:', err);
        showToast('Delete failed: ' + err.message, 'error');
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
    showToast(`Exported ${data.links.length} link(s)`);
  } catch (err) {
    console.error('Export failed:', err);
    showToast('Export failed: ' + err.message, 'error');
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
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('File is not valid JSON.');
    }
    if (!data.version || !Array.isArray(data.links)) {
      throw new Error('Not a valid Quick Links export file.');
    }
    await db.importData(data);
    await search.invalidateCache();
    await renderRecentLinks();
    const count = search.getCache().length;
    showToast(`Imported ${count} link(s)!`);
  } catch (err) {
    console.error('Import failed:', err);
    showToast('Import failed: ' + err.message, 'error');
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

function formatDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const diffMs = now - d;
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  if (diffDays === 0) {
    return 'today';
  } else if (diffDays === 1) {
    return 'yesterday';
  } else if (diffDays < 7) {
    return `${diffDays}d ago`;
  } else if (d.getFullYear() === now.getFullYear()) {
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } else {
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }
}
