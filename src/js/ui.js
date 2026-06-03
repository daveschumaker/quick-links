// ui.js — DOM manipulation for Quick Links

import * as db from './db.js';
import * as search from './search.js';

// ---- Constants ----
const AVATAR_COLORS = ['#43f08a', '#8affb8', '#2c7a4d', '#61afef', '#c678dd', '#e5c07b'];

function avatarColor(title) {
  return AVATAR_COLORS[(title || '?').toLowerCase().charCodeAt(0) % AVATAR_COLORS.length];
}

// ---- State ----
let results = [];
let selectedIndex = 0;
let searchActive = false;
let allLinksSort = 'createdAt'; // createdAt | lastVisited | visitCount | title
let allLinksDir = 'desc';   // desc | asc
let currentEditId = null;
let faviconRemoved = false;
let cropState = null;

// ---- DOM refs (set during render) ----
let inputEl, panelEl, fabEl, clearEl;
let termCaret, caretMirror;
let ghostHintEl;
let caretCtrl;
// True when we (not the user) appended the trailing space for a param hint;
// lets us strip it back off when the user navigates away.
let autoAppendedSpace = false;
// Active home-panel tab: 'favorites' | 'recent' | 'mostVisited'. Loaded
// from db.getSetting('homeTab') on first renderPanels and persisted on switch.
let activeHomeTab = null;
const HOME_TABS = [
  { id: 'favorites',   label: 'Favorites' },
  { id: 'recent',      label: 'Recent' },
  { id: 'mostVisited', label: 'Most Visited' },
  { id: 'tags',        label: 'Tags' },
  { id: 'all',         label: 'All' },
];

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

function showUndoToast(message, onUndo, duration = 4000) {
  document.querySelectorAll('.toast').forEach(t => t.remove());
  const toast = document.createElement('div');
  toast.className = 'toast undo-toast';
  const msg = document.createElement('span');
  msg.textContent = message;
  const btn = document.createElement('button');
  btn.className = 'undo-btn';
  btn.textContent = 'Undo';
  toast.appendChild(msg);
  toast.appendChild(btn);
  document.body.appendChild(toast);
  let undone = false;
  btn.addEventListener('click', () => {
    undone = true;
    toast.remove();
    onUndo();
  });
  setTimeout(() => {
    if (!undone) {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.3s';
      setTimeout(() => toast.remove(), 300);
    }
  }, duration);
}

// ---- Letter Avatar HTML ----

function letterAvatarHTML(title, size = 32) {
  const letter = (title || '?').charAt(0).toUpperCase();
  const accent = avatarColor(title || '');
  const fontSize = Math.round(size * 0.47);
  return `<div class="letter-avatar" style="width:${size}px;height:${size}px;font-size:${fontSize}px;--avatar-accent:${accent}">${letter}</div>`;
}

function faviconHTML(link, size = 32) {
  const url = db.getFaviconURL(link);
  if (url) {
    return `<img class="favicon" src="${url}" width="${size}" height="${size}" alt="" data-favicon-url="${url}">`;
  }
  return letterAvatarHTML(link.title, size);
}

// ---- Terminal Block Caret ----

function setupCaret(wrap, input) {
  termCaret = document.createElement('span');
  termCaret.className = 'term-caret';
  caretMirror = document.createElement('span');
  caretMirror.className = 'caret-mirror';
  wrap.appendChild(caretMirror);
  wrap.appendChild(termCaret);

  function updateCaret() {
    const cs = getComputedStyle(input);
    caretMirror.style.font = cs.font;
    caretMirror.style.letterSpacing = cs.letterSpacing;
    caretMirror.textContent = input.value;
    const p = parseFloat(cs.paddingLeft) || 0;
    const textW = caretMirror.getBoundingClientRect().width;
    termCaret.style.transform = `translateX(${p + textW - input.scrollLeft}px)`;
    // Keep the ghost hint glued to the caret on resize/scroll/font-load.
    if (ghostHintEl?.classList.contains('visible')) showGhostHint();
  }

  const showCaret = () => { termCaret.classList.add('visible'); updateCaret(); };
  const hideCaret = () => { termCaret.classList.remove('visible'); };

  input.addEventListener('input', updateCaret);
  input.addEventListener('scroll', updateCaret);
  input.addEventListener('focus', showCaret);
  input.addEventListener('blur', hideCaret);
  window.addEventListener('resize', updateCaret);

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(updateCaret);
  }

  return { showCaret, updateCaret };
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
      const srcX = Math.max(0, -offset.x / scale);
      const srcY = Math.max(0, -offset.y / scale);
      const srcW = CROP_SIZE / scale;
      const srcH = CROP_SIZE / scale;
      ctx.drawImage(img, srcX, srcY, srcW, srcH, 0, 0, CROP_SIZE, CROP_SIZE);
      canvas.toBlob(blob => {
        if (blob) resolve(blob);
        else reject(new Error('Canvas toBlob returned null'));
      }, 'image/webp', 0.80);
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
        img, objectURL, scale,
        offset: { x: ox, y: oy },
        dispW, dispH,
        minOffset: { x: CROP_SIZE - dispW, y: CROP_SIZE - dispH },
        canDrag,
      };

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

  // Page header
  const header = document.createElement('div');
  header.className = 'page-header';
  header.innerHTML = `
    <svg class="header-icon"><use href="#icon-link"/></svg>
    <h1>Quick <span class="logo-accent">Links</span></h1>
    <span class="hud-status">v1.0</span>
    <div class="header-actions">
      <button class="header-btn" id="btn-import">import</button>
      <button class="header-btn" id="btn-export">export<svg class="header-btn-warn-icon" aria-hidden="true"><use href="#icon-alert-triangle"/></svg></button>
      <input type="file" id="import-file" accept=".json" class="hidden">
    </div>
  `;

  // Search container
  const searchContainer = document.createElement('div');
  searchContainer.className = 'search-container';
  searchContainer.innerHTML = `
    <div class="search-wrap">
      <svg class="search-icon"><use href="#icon-search"/></svg>
      <input type="text" class="search-input" placeholder="Search links... #tag" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">
      <button class="search-clear" aria-label="Clear search"><svg><use href="#icon-x"/></svg></button>
    </div>
  `;
  inputEl = searchContainer.querySelector('.search-input');
  clearEl = searchContainer.querySelector('.search-clear');

  // Terminal block caret
  const searchWrap = searchContainer.querySelector('.search-wrap');
  caretCtrl = setupCaret(searchWrap, inputEl);

  // Ghost hint shown next to caret when a searchParam row is selected
  ghostHintEl = document.createElement('span');
  ghostHintEl.className = 'search-ghost-hint';
  ghostHintEl.textContent = '<search query>';
  searchWrap.appendChild(ghostHintEl);

  // Panel area (reused for search results + home panels)
  panelEl = document.createElement('div');
  panelEl.className = 'recent-section';

  // FAB — circle that expands into pill on hover
  fabEl = document.createElement('button');
  fabEl.className = 'fab pulse';
  fabEl.setAttribute('aria-label', 'Add link');
  fabEl.innerHTML = '<svg><use href="#icon-plus"/></svg><span class="fab-label" aria-hidden="true">Add link</span>';

  // Fixed footer
  const footer = document.createElement('footer');
  footer.className = 'app-footer';
  footer.innerHTML = `
    <div class="footer-inner">
      <button class="footer-link" id="btn-settings">settings</button>
      <span class="footer-sep">//</span>
      <button class="footer-link" id="btn-about">about</button>
      <span class="footer-sep">//</span>
      <span class="footer-note">local-first &middot; stored privately in your browser</span>
    </div>
  `;

  root.appendChild(header);
  root.appendChild(searchContainer);
  root.appendChild(panelEl);
  document.body.appendChild(fabEl);
  document.body.appendChild(footer);

  // Events
  inputEl.addEventListener('input', onSearchInput);
  inputEl.addEventListener('keydown', onSearchKeydown);
  clearEl.addEventListener('click', onClearSearch);
  fabEl.addEventListener('click', () => openModal(null));

  // Global Escape: close the topmost open modal overlay, if any. Per-modal
  // handlers still run for input-specific cleanup; they're idempotent.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const overlays = document.querySelectorAll('.modal-overlay');
    if (overlays.length === 0) return;
    const top = overlays[overlays.length - 1];
    const closeBtn = top.querySelector('.modal-close');
    if (closeBtn) closeBtn.click(); else top.remove();
  });

  // Import / Export
  const importFile = header.querySelector('#import-file');
  header.querySelector('#btn-export').addEventListener('click', onExport);
  header.querySelector('#btn-import').addEventListener('click', () => importFile.click());
  importFile.addEventListener('change', (e) => onImport(e));

  // Footer buttons
  footer.querySelector('#btn-settings').addEventListener('click', openSettingsModal);
  footer.querySelector('#btn-about').addEventListener('click', openAboutModal);


  // Focus on desktop
  const isMobile = window.matchMedia('(hover: none)').matches;
  if (!isMobile) {
    inputEl.focus();
    caretCtrl.showCaret();
  }

  // Cmd/Ctrl+K to focus search
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
      // Don't hijack if a modal is open
      if (document.querySelector('.modal-overlay')) return;
      e.preventDefault();
      inputEl.focus();
      if (caretCtrl) caretCtrl.showCaret();
    }
  });
}

// ---- Search Input Handlers ----

const debouncedSearch = search.debounce(performSearch, 150);

function onSearchInput() {
  const val = inputEl.value;
  clearEl.classList.toggle('visible', val.length > 0);
  // Any real typing means the user has taken over from any ghost hint;
  // forget our auto-appended space so we don't trim something they typed.
  autoAppendedSpace = false;
  hideGhostHint();
  if (val.trim() === '') {
    exitSearch();
    return;
  }
  debouncedSearch(val);
}

// ---- Ghost hint (faint "<search query>" placeholder next to caret) ----

function showGhostHint() {
  if (!ghostHintEl || !inputEl) return;
  const cs = getComputedStyle(inputEl);
  caretMirror.style.font = cs.font;
  caretMirror.style.letterSpacing = cs.letterSpacing;
  caretMirror.textContent = inputEl.value;
  const padLeft = parseFloat(cs.paddingLeft) || 0;
  const caretW = parseFloat(getComputedStyle(termCaret).width) || 0;
  const textW = caretMirror.getBoundingClientRect().width;
  ghostHintEl.style.font = cs.font;
  ghostHintEl.style.letterSpacing = cs.letterSpacing;
  ghostHintEl.style.transform = `translate(${padLeft + textW + caretW + 4 - inputEl.scrollLeft}px, -50%)`;
  ghostHintEl.classList.add('visible');
}

function hideGhostHint() {
  if (ghostHintEl) ghostHintEl.classList.remove('visible');
}

function syncGhostHint() {
  if (!searchActive || results.length === 0 || selectedIndex < 0) {
    if (autoAppendedSpace && inputEl.value.endsWith(' ')) {
      inputEl.value = inputEl.value.slice(0, -1);
      caretCtrl?.updateCaret?.();
    }
    autoAppendedSpace = false;
    hideGhostHint();
    return;
  }
  const sel = results[selectedIndex];
  const needsQuery = sel && sel.link.searchParam && !sel.queryParam;
  if (needsQuery) {
    if (!inputEl.value.endsWith(' ')) {
      inputEl.value += ' ';
      autoAppendedSpace = true;
      caretCtrl?.updateCaret?.();
    }
    showGhostHint();
  } else {
    if (autoAppendedSpace && inputEl.value.endsWith(' ')) {
      inputEl.value = inputEl.value.slice(0, -1);
      caretCtrl?.updateCaret?.();
    }
    autoAppendedSpace = false;
    hideGhostHint();
  }
}

function onClearSearch() {
  inputEl.value = ''; inputEl.dispatchEvent(new Event('input'));
  clearEl.classList.remove('visible');
  exitSearch();
  inputEl.focus();
}

function performSearch(query) {
  results = search.search(query);
  selectedIndex = 0;
  searchActive = true;
  renderSearchResults();
  // Don't auto-show hint on the *initial* result (user is still typing).
  // syncGhostHint runs on Arrow navigation via updateSelected().
}

function exitSearch() {
  if (!searchActive) return;
  searchActive = false;
  results = [];
  selectedIndex = 0;
  autoAppendedSpace = false;
  hideGhostHint();
  debouncedSearch.cancel?.();
  renderPanels();
}


function onSearchKeydown(e) {
  if (e.key === 'Escape') {
    inputEl.value = ''; inputEl.dispatchEvent(new Event('input'));
    clearEl.classList.remove('visible');
    inputEl.blur();
    exitSearch();
    renderPanels();
    return;
  }

  if (!searchActive || results.length === 0) {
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
      {
        const { link, queryParam } = results[selectedIndex];
        if (link.searchParam && !queryParam) {
          // Append a space so user can type the query term immediately
          if (!inputEl.value.endsWith(' ')) inputEl.value += ' ';
          inputEl.focus();
        } else {
          openLink(link, queryParam);
        }
      }
      break;
  }
}

// ---- Search Results Rendering (inline in panel) ----

function renderSearchResults() {
  // Revoke any previous favicon URLs
  panelEl.querySelectorAll('[data-favicon-url]').forEach(img => {
    URL.revokeObjectURL(img.dataset.faviconUrl);
  });

  if (results.length === 0) {
    const query = inputEl.value.trim();
    panelEl.innerHTML = `
      <div class="recent-heading">Search Results</div>
      <div class="no-results">No links found · <button class="no-results-add" data-add-query="${esc(query)}">Add it?</button></div>
    `;
    panelEl.querySelector('.no-results-add')?.addEventListener('click', (e) => {
      e.stopPropagation();
      openModal(null, e.target.dataset.addQuery);
    });
    return;
  }

  const html = results.map(({ link, queryParam }, i) => {
    const sel = i === selectedIndex ? ' selected' : '';
    const domain = extractDomain(link.url);
    // Show parameterized URL preview or "needs query" hint
    let paramHint = '';
    if (link.searchParam) {
      if (queryParam) {
        const preview = link.url.replace('{query}', queryParam);
        paramHint = `<div class="param-preview">${esc(preview)}</div>`;
      } else {
        paramHint = `<div class="param-missing">needs query &mdash; type search term after keyword</div>`;
      }
    }
    return `
      <div class="result-item${sel}${link.searchParam && !queryParam ? ' param-warn' : ''}" data-index="${i}" data-link-id="${link.id}">
        <button class="action-btn star-btn${link.favorite ? ' favorited' : ''}" data-star-id="${link.id}" aria-label="${link.favorite ? 'Remove from favorites' : 'Add to favorites'}" title="${link.favorite ? 'Remove from favorites' : 'Add to favorites'}">
          <svg class="icon-star"><use href="#icon-star"/></svg>
        </button>
        ${faviconHTML(link)}
        <div class="info">
          <div class="title">${link.searchParam ? '<svg class="title-search-icon" aria-hidden="true"><use href="#icon-search"/></svg>' : ''}${highlightMatch(link.title, inputEl.value)}${link.searchParam ? '<span class="param-badge">{...}</span>' : ''}${(link.tags || []).map(t => `<span class="tag-badge">#${t}</span>`).join('')}</div>
          ${link.description ? `<div class="desc">${highlightMatch(link.description, inputEl.value)}</div>` : ''}
          <div class="url-hint">${esc(domain)} &middot; Added ${formatDate(link.createdAt)}</div>
          ${paramHint}
        </div>
        <div class="actions">
          <button class="action-btn" data-share-id="${link.id}" aria-label="Copy" title="Copy">
            <svg><use href="#icon-copy"/></svg>
          </button>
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

  panelEl.innerHTML = `<div class="recent-heading">Search Results</div>${html}`;
  panelEl.addEventListener('click', onResultClick);
}

function onResultClick(e) {
  const shareBtn = e.target.closest('[data-share-id]');
  if (shareBtn) {
    e.stopPropagation();
    shareLink(shareBtn.dataset.shareId);
    return;
  }
  const starBtn = e.target.closest('[data-star-id]');
  if (starBtn) {
    e.stopPropagation();
    toggleFavorite(starBtn.dataset.starId, starBtn);
    return;
  }
  const editBtn = e.target.closest('[data-edit-id]');
  if (editBtn) {
    e.stopPropagation();
    openModal(editBtn.dataset.editId);
    return;
  }
  const deleteBtn = e.target.closest('[data-delete-id]');
  if (deleteBtn) {
    e.stopPropagation();
    confirmDelete(deleteBtn.dataset.deleteId);
    return;
  }
  const item = e.target.closest('.result-item');
  if (item) {
    const idx = parseInt(item.dataset.index, 10);
    if (!isNaN(idx) && results[idx]) {
      const { link, queryParam } = results[idx];
      if (link.searchParam && !queryParam) {
        selectedIndex = idx;
        updateSelected();
        inputEl.focus();
      } else {
        openLink(link, queryParam);
      }
    }
  }
}

function updateSelected() {
  panelEl.querySelectorAll('.result-item').forEach((el, i) => {
    el.classList.toggle('selected', i === selectedIndex);
  });
  const sel = panelEl.querySelector('.result-item.selected');
  if (sel) sel.scrollIntoView({ block: 'nearest' });
  syncGhostHint();
}

// ---- Confirm Delete ----

async function confirmDelete(linkId) {
  const link = await db.getLink(linkId);
  if (!link) return;
  if (!confirm(`Delete "${link.title}"?`)) return;
  const visits = await db.getVisitsForLink(linkId);
  try {
    await db.deleteLink(linkId);
    await search.invalidateCache();
    inputEl.value = ''; inputEl.dispatchEvent(new Event('input'));
    clearEl.classList.remove('visible');
    exitSearch();
    showUndoToast(`Deleted "${link.title}"`, async () => {
      try {
        await db.addLinkDirect(link);
        for (const v of visits) {
          await db.recordVisit(linkId, v.queryParam);
        }
        await search.invalidateCache();
        renderPanels();
        showToast('Restored!');
      } catch (err) {
        console.error('Undo restore failed:', err);
        showToast('Failed to restore link.', 'error');
      }
    });
  } catch (err) {
    console.error('Delete failed:', err);
    showToast('Failed to delete link.', 'error');
  }
}

// ---- Hide from Recent ----

async function hideFromRecent(linkId) {
  try {
    await db.deleteVisitsForLink(linkId);
    await search.invalidateCache();
    await renderPanels();
    showToast('Hidden from recent');
  } catch (err) {
    console.error('Hide failed:', err);
    showToast('Failed to hide from recent.', 'error');
  }
}

async function toggleFavorite(linkId, btnEl) {
  try {
    await db.toggleFavorite(linkId);
    await search.invalidateCache();
    const isFav = btnEl.classList.toggle('favorited');
    btnEl.setAttribute('aria-label', isFav ? 'Remove from favorites' : 'Add to favorites');
    btnEl.setAttribute('title', isFav ? 'Remove from favorites' : 'Add to favorites');
    // Re-render panels underneath (won't replace search results)
    showToast(isFav ? 'Added to favorites' : 'Removed from favorites');
  } catch (err) {
    console.error('Toggle favorite failed:', err);
    showToast('Failed to update favorite.', 'error');
  }
}

// ---- Open Link ----

async function openLink(link, queryParam = null) {
  let url = link.url;
  if (link.searchParam && queryParam) {
    url = url.replace('{query}', encodeURIComponent(queryParam));
  }
  // Defense-in-depth: reject dangerous schemes even if a record slipped
  // through validation in some future write path.
  try {
    const scheme = new URL(url).protocol;
    if (scheme !== 'http:' && scheme !== 'https:') {
      showToast('Blocked unsafe URL scheme.', 'error');
      return;
    }
  } catch {
    showToast('Invalid URL.', 'error');
    return;
  }
  inputEl.value = ''; inputEl.dispatchEvent(new Event('input'));
  clearEl.classList.remove('visible');
  await db.recordVisit(link.id, (link.searchParam && queryParam) ? queryParam : null);
  search.invalidateCache();
  exitSearch();
  window.open(url, '_blank', 'noopener');
}

// ---- Home Panels ----

export async function renderPanels() {
  if (searchActive) return; // Don't overwrite search results

  // Stamp install time on first ever boot so the backup warning has a
  // baseline to compare against and doesn't fire on day 1.
  const installed = await db.getSetting('installedAt', null);
  if (installed === null) {
    await db.setSetting('installedAt', Date.now());
  }

  const links = search.getCache();
  updateExportWarning();
  const [limitRecent, limitMostVisited] = await Promise.all([
    db.getSetting('limitRecent', 10),
    db.getSetting('limitMostVisited', 10),
  ]);
  const [pinned, visits, mostVisited] = await Promise.all([
    db.getPinnedQueries(),
    db.getRecentVisits(limitRecent),
    db.getMostVisited(limitMostVisited),
  ]);

  // Revoke any previous favicon URLs
  panelEl.querySelectorAll('[data-favicon-url]').forEach(img => {
    URL.revokeObjectURL(img.dataset.faviconUrl);
  });

  if (pinned.length === 0 && visits.length === 0 && mostVisited.length === 0 && links.length === 0) {
    panelEl.innerHTML = `
      <div class="empty-state">
        <svg class="empty-icon"><use href="#icon-plus"/></svg>
        <div class="empty-title">No links yet</div>
        <div class="empty-hint">Click <strong>Add link</strong> to save your first link and get started.</div>
      </div>
    `;
    return;
  }
  const favLinks = links.filter(l => l.favorite);
  if (favLinks.length === 0 && pinned.length === 0 && visits.length === 0 && mostVisited.length === 0) {
    panelEl.innerHTML = '';
    return;
  }

  if (activeHomeTab === null) {
    activeHomeTab = await db.getSetting('homeTab', 'favorites');
    if (!HOME_TABS.some(t => t.id === activeHomeTab)) activeHomeTab = 'favorites';
  }

  const tabStrip = HOME_TABS.map(t =>
    `<button class="home-tab${t.id === activeHomeTab ? ' active' : ''}" data-tab="${t.id}">${t.label}</button>`
  ).join('');

  let body = '';
  if (activeHomeTab === 'favorites') {
    if (favLinks.length === 0 && pinned.length === 0) {
      body = '<div class="tab-empty">No favorites yet &mdash; star a link to add one.</div>';
    } else {
      for (const link of favLinks) body += buildPanelItem(link);
      for (const p of pinned) body += buildPanelItem(p.link, false, null, p.queryParam);
    }
  } else if (activeHomeTab === 'recent') {
    if (visits.length === 0) {
      body = '<div class="tab-empty">No recent visits &mdash; open a link to start.</div>';
    } else {
      for (const { link, queryParam } of visits) body += buildPanelItem(link, true, null, queryParam);
    }
  } else if (activeHomeTab === 'mostVisited') {
    if (mostVisited.length === 0) {
      body = '<div class="tab-empty">No visit history yet.</div>';
    } else {
      for (const { link, visitCount, queryParam } of mostVisited) body += buildPanelItem(link, false, visitCount, queryParam);
    }
  } else if (activeHomeTab === 'all') {
    body = await renderAllLinksTabBody();
  } else if (activeHomeTab === 'tags') {
    const tagCounts = new Map();
    for (const l of links) {
      for (const t of (l.tags || [])) tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
    }
    if (tagCounts.size === 0) {
      body = '<div class="tab-empty">No tags yet &mdash; add #tags to your links when editing.</div>';
    } else {
      const sorted = [...tagCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
      body = `<div class="tag-chip-grid">${
        sorted.map(([tag]) =>
          `<button class="tag-chip" data-tag="${esc(tag)}">#${esc(tag)}</button>`
        ).join('')
      }</div>`;
    }
  }

  panelEl.innerHTML = `<div class="home-tabs">${tabStrip}</div><div class="home-tab-body">${body}</div>`;

  panelEl.querySelectorAll('.tag-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const tag = chip.dataset.tag;
      inputEl.value = '#' + tag;
      clearEl.classList.add('visible');
      performSearch(inputEl.value);
      inputEl.focus();
      caretCtrl?.updateCaret?.();
    });
  });

  panelEl.querySelectorAll('.home-tab').forEach(btn => {
    btn.addEventListener('click', async () => {
      const next = btn.dataset.tab;
      if (next === activeHomeTab) return;
      activeHomeTab = next;
      await db.setSetting('homeTab', next);
      renderPanels();
    });
  });

  panelEl.querySelectorAll('.sort-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const key = btn.dataset.sort;
      if (allLinksSort === key) {
        allLinksDir = allLinksDir === 'desc' ? 'asc' : 'desc';
      } else {
        allLinksSort = key;
        allLinksDir = 'desc';
      }
      renderPanels();
    });
  });

  attachPanelEvents(panelEl, links);
}

// ---- All Links View ----

async function renderAllLinksTabBody() {
  const links = search.getCache();
  if (links.length === 0) {
    return '<div class="tab-empty">No links yet.</div>';
  }

  const stats = await db.getVisitStats();

  // Decorate links with sort data
  const decorated = links.map(link => ({
    link,
    visitCount: stats.get(link.id)?.count || 0,
    lastVisited: stats.get(link.id)?.lastVisited || 0,
  }));

  // Sort
  decorated.sort((a, b) => {
    let cmp = 0;
    switch (allLinksSort) {
      case 'createdAt':
        cmp = a.link.createdAt - b.link.createdAt;
        break;
      case 'lastVisited':
        cmp = a.lastVisited - b.lastVisited;
        break;
      case 'visitCount':
        cmp = a.visitCount - b.visitCount;
        break;
      case 'title':
        cmp = a.link.title.localeCompare(b.link.title);
        break;
    }
    return allLinksDir === 'desc' ? -cmp : cmp;
  });

  const dirIcon = allLinksDir === 'desc' ? '▼' : '▲';
  const sortButtons = [
    { key: 'createdAt', label: 'Date Added' },
    { key: 'lastVisited', label: 'Last Visited' },
    { key: 'visitCount', label: 'Visits' },
    { key: 'title', label: 'Title' },
  ];

  let html = `<div class="sort-bar">${sortButtons.map(s => {
    const active = allLinksSort === s.key;
    return `<button class="sort-btn${active ? ' active' : ''}" data-sort="${s.key}">${active ? dirIcon + ' ' : ''}${s.label}</button>`;
  }).join('')}</div>`;

  for (const { link, visitCount, lastVisited } of decorated) {
    const domain = extractDomain(link.url);
    const badge = visitCount > 0 ? ` <span class="visit-count">${visitCount}×</span>` : '';
    const last = lastVisited > 0 ? ` · Visited ${formatDate(lastVisited)}` : '';
    html += `
      <div class="recent-item" data-link-id="${link.id}">
        <button class="action-btn star-btn${link.favorite ? ' favorited' : ''}" data-panel-star-id="${link.id}" aria-label="${link.favorite ? 'Remove from favorites' : 'Add to favorites'}" title="${link.favorite ? 'Remove from favorites' : 'Add to favorites'}">
          <svg class="icon-star"><use href="#icon-star"/></svg>
        </button>
        ${faviconHTML(link, 32)}
        <div class="info">
          <div class="title">${link.searchParam ? '<svg class="title-search-icon" aria-hidden="true"><use href="#icon-search"/></svg>' : ''}${esc(link.title)}${link.searchParam ? '<span class="param-badge">{...}</span>' : ''}${(link.tags || []).map(t => `<span class="tag-badge">#${t}</span>`).join('')}</div>
          <div class="url-hint">${esc(domain)}${badge}${last}</div>
        </div>
        <div class="actions">
          <button class="action-btn" data-panel-share-id="${link.id}" aria-label="Copy" title="Copy">
            <svg><use href="#icon-copy"/></svg>
          </button>
          <button class="action-btn" data-edit-id="${link.id}" aria-label="Edit" title="Edit">
            <svg><use href="#icon-edit"/></svg>
          </button>
        </div>
      </div>
    `;
  }

  return html;
}

function buildPanelItem(link, showHide = false, visitCount = null, queryParam = null) {
  const domain = extractDomain(link.url);
  const visitBadge = visitCount !== null ? ` <span class="visit-count">${visitCount}×</span>` : '';
  const isQuery = !!queryParam;
  const queryDisplay = isQuery ? `: <span class="query-param">${esc(queryParam)}</span>` : '';
  return `
    <div class="recent-item" data-link-id="${link.id}"${isQuery ? ` data-query-param="${esc(queryParam)}"` : ''}>
      <button class="action-btn star-btn${link.favorite || isQuery ? ' favorited' : ''}" data-panel-star-id="${link.id}"${isQuery ? ` data-query="${esc(queryParam)}"` : ''} aria-label="Favorite" title="Favorite">
        <svg class="icon-star"><use href="#icon-star"/></svg>
      </button>
      ${faviconHTML(link, 32)}
      <div class="info">
        <div class="title">${link.searchParam ? '<svg class="title-search-icon" aria-hidden="true"><use href="#icon-search"/></svg>' : ''}${esc(link.title)}${link.searchParam ? '<span class="param-badge">{...}</span>' : ''}${queryDisplay}${(link.tags || []).map(t => `<span class="tag-badge">#${t}</span>`).join('')}</div>
        <div class="url-hint">${esc(domain)}${visitBadge}</div>
      </div>
      <div class="actions">
        <button class="action-btn" data-panel-share-id="${link.id}" aria-label="Copy" title="Copy">
          <svg><use href="#icon-copy"/></svg>
        </button>
        <button class="action-btn" data-edit-id="${link.id}" aria-label="Edit" title="Edit">
          <svg><use href="#icon-edit"/></svg>
        </button>
        ${showHide ? `<button class="action-btn" data-hide-id="${link.id}" aria-label="Hide from recent" title="Hide from recent">
          <svg><use href="#icon-hide"/></svg>
        </button>` : ''}
      </div>
    </div>
  `;
}

function attachPanelEvents(container, links) {
  container.querySelectorAll('.recent-item').forEach(el => {
    const queryParam = el.dataset.queryParam || null;
    el.querySelector('[data-panel-star-id]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const btn = e.currentTarget;
      const btnQuery = btn.dataset.query || null;
      toggleFavoritePanel(btn.dataset.panelStarId, btn, btnQuery);
    });
    el.querySelector('[data-panel-share-id]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      shareLink(el.dataset.linkId);
    });
    el.querySelector('[data-edit-id]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      openModal(el.dataset.linkId);
    });
    el.querySelector('[data-hide-id]')?.addEventListener('click', (e) => {
      e.stopPropagation();
      hideFromRecent(el.dataset.linkId, queryParam);
    });
    el.addEventListener('click', () => {
      const id = el.dataset.linkId;
      const link = links.find(l => l.id === id);
      if (link) {
        if (link.searchParam && !queryParam) {
          // Needs a search term — focus input with keyword pre-filled and
          // show the ghost-hint behavior used in arrow navigation.
          const keyword = link.keywords[0] || link.title.split(' ')[0].toLowerCase();
          inputEl.value = keyword + ' ';
          autoAppendedSpace = true;
          clearEl.classList.add('visible');
          performSearch(inputEl.value);
          // Pick this specific link as the selected result, if it's present.
          const idx = results.findIndex(r => r.link.id === link.id && !r.queryParam);
          if (idx >= 0) {
            selectedIndex = idx;
            updateSelected();
          } else {
            syncGhostHint();
          }
          inputEl.focus();
          caretCtrl?.updateCaret?.();
        } else if (link.searchParam && queryParam) {
          openLink(link, queryParam);
        } else {
          openLink(link);
        }
      }
    });
  });
}

async function toggleFavoritePanel(linkId, _btnEl, queryParam = null) {
  try {
    if (queryParam) {
      // Toggle pinned query
      const pinned = await db.isPinned(linkId, queryParam);
      if (pinned) {
        await db.unpinQuery(linkId, queryParam);
        showToast('Removed from favorites');
      } else {
        await db.pinQuery(linkId, queryParam);
        showToast('Added to favorites');
      }
    } else {
      // Toggle link favorite
      await db.toggleFavorite(linkId);
      const link = search.getCache().find(l => l.id === linkId);
      showToast(link?.favorite ? 'Removed from favorites' : 'Added to favorites');
    }
    await search.invalidateCache();
    await renderPanels();
  } catch (err) {
    console.error('Toggle favorite failed:', err);
    showToast('Failed to update favorite.', 'error');
  }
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

  const hasExistingFavicon = isEdit && link.favicon;

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <div class="modal-title">${isEdit ? 'Edit Link' : 'Add Link'}</div>
        <button class="modal-close" aria-label="Close"><svg><use href="#icon-x"/></svg></button>
      </div>

      ${isEdit ? `<div class="modal-meta">Added ${formatDate(link.createdAt)}${link.updatedAt !== link.createdAt ? ` · Edited ${formatDate(link.updatedAt)}` : ''}</div>` : ''}

      <div class="form-group">
        <label for="field-title" class="required">Title</label>
        <input type="text" id="field-title" maxlength="500" value="${isEdit ? esc(link.title) : esc(prefillTitle)}" placeholder="e.g. GitHub">
      </div>

      <div class="form-group">
        <label for="field-desc">Description</label>
        <textarea id="field-desc" maxlength="140" placeholder="Short description (optional)">${isEdit ? esc(link.description) : ''}</textarea>
        <div class="char-counter" id="desc-counter" aria-live="polite"></div>
      </div>

      <div class="form-group">
        <label for="field-url" class="required">URL</label>
        <input type="url" id="field-url" maxlength="2048" value="${isEdit ? esc(link.url) : ''}" placeholder="https://example.com">
      </div>

      <div class="form-group">
        <label for="field-keywords" class="required">Keywords (comma separated)</label>
        <input type="text" id="field-keywords" maxlength="1024" value="${isEdit ? esc(link.keywords.join(', ')) : ''}" placeholder="git, hosting, code">
      </div>

      <div class="form-group">
        <label for="field-tags">Tags (comma separated, no spaces)</label>
        <input type="text" id="field-tags" maxlength="1024" value="${isEdit ? esc((link.tags || []).join(', ')) : ''}" placeholder="dev, social, work">
      </div>

      <div class="form-group form-row">
        <label class="toggle-label">
          <input type="checkbox" id="field-searchparam"${isEdit && link.searchParam ? ' checked' : ''}>
          <span>Requires search parameter</span>
        </label>
        <div class="toggle-hint" id="searchparam-hint"${(!isEdit || !link.searchParam) ? ' style="display:none"' : ''}>
          Put <code>{query}</code> in the URL where the search term should go.
          <br>Example: <code>https://hn.algolia.com/?q=<strong>{query}</strong></code>
        </div>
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

  const titleInput = overlay.querySelector('#field-title');
  const descInput = overlay.querySelector('#field-desc');
  const urlInput = overlay.querySelector('#field-url');
  const kwInput = overlay.querySelector('#field-keywords');
  const tagsInput = overlay.querySelector('#field-tags');
  const searchParamInput = overlay.querySelector('#field-searchparam');
  const searchParamHint = overlay.querySelector('#searchparam-hint');
  const previewEl = overlay.querySelector('#favicon-preview');
  const fileInput = overlay.querySelector('#favicon-file');
  const chooseBtn = overlay.querySelector('#favicon-choose');
  const removeBtn = overlay.querySelector('#favicon-remove');
  const saveBtn = overlay.querySelector('#btn-save');
  const deleteBtn = overlay.querySelector('#btn-delete');
  const backBtn = overlay.querySelector('.modal-close');

  titleInput.focus();

  const clearError = (el) => { el.classList.remove('field-error'); };
  titleInput.addEventListener('input', () => clearError(titleInput));
  urlInput.addEventListener('input', () => clearError(urlInput));
  kwInput.addEventListener('input', () => clearError(kwInput));

  const descCounter = overlay.querySelector('#desc-counter');
  const DESC_LIMIT = 140;
  const updateDescCounter = () => {
    const n = descInput.value.length;
    descCounter.textContent = `${n} / ${DESC_LIMIT}`;
    descCounter.classList.toggle('warn', n >= DESC_LIMIT - 20 && n < DESC_LIMIT);
    descCounter.classList.toggle('over', n >= DESC_LIMIT);
  };
  descInput.addEventListener('input', updateDescCounter);
  updateDescCounter();

  // Toggle search param hint
  searchParamInput.addEventListener('change', () => {
    searchParamHint.style.display = searchParamInput.checked ? '' : 'none';
  });

  const closeModal = () => {
    overlay.remove();
    fabEl.classList.remove('hidden');
    const img = previewEl.querySelector('img');
    if (img && img.src.startsWith('blob:')) URL.revokeObjectURL(img.src);
    clearCropState();
  };

  backBtn.addEventListener('click', closeModal);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal();
  });

  chooseBtn.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    fileInput.value = '';
    const oldImg = previewEl.querySelector('img');
    if (oldImg && oldImg.src.startsWith('blob:')) URL.revokeObjectURL(oldImg.src);
    clearCropState();
    faviconRemoved = false;
    try {
      await setupCropPreview(previewEl, file);
      removeBtn.classList.remove('hidden');
    } catch (_) {}
  });

  removeBtn.addEventListener('click', () => {
    faviconRemoved = true;
    clearCropState();
    const oldImg = previewEl.querySelector('img');
    if (oldImg && oldImg.src.startsWith('blob:')) URL.revokeObjectURL(oldImg.src);
    previewEl.innerHTML = '<span class="placeholder-text">No<br>icon</span>';
    previewEl.classList.remove('crop-active', 'has-image');
    removeBtn.classList.add('hidden');
  });

  saveBtn.addEventListener('click', async () => {
    const title = titleInput.value.trim();
    const url = urlInput.value.trim();
    let valid = true;
    if (!title) { titleInput.classList.add('field-error'); valid = false; }
    if (!url) {
      urlInput.classList.add('field-error');
      showToast('URL is required.', 'error');
      valid = false;
    } else if (!/^https?:\/\/.+/i.test(url)) {
      urlInput.classList.add('field-error');
      showToast('URL must start with http:// or https://', 'error');
      valid = false;
    } else if (searchParamInput.checked && !url.includes('{query}')) {
      urlInput.classList.add('field-error');
      showToast('URL must contain {query} where the search term goes.', 'error');
      valid = false;
    }
    if (db.normalizeKeywords(kwInput.value).length === 0) {
      kwInput.classList.add('field-error');
      showToast('At least one keyword is required.', 'error');
      valid = false;
    }
    // Belt-and-suspenders length caps (mirror the import-side limits).
    // maxlength attrs gate normal typing/pasting; this catches paste-via-script
    // and the rare browsers that don't enforce maxlength on programmatic input.
    if (title.length > 500) {
      titleInput.classList.add('field-error');
      showToast('Title must be 500 characters or fewer.', 'error');
      valid = false;
    }
    if (url.length > 2048) {
      urlInput.classList.add('field-error');
      showToast('URL must be 2048 characters or fewer.', 'error');
      valid = false;
    }
    if (descInput.value.length > DESC_LIMIT) {
      descInput.classList.add('field-error');
      showToast(`Description must be ${DESC_LIMIT} characters or fewer.`, 'error');
      valid = false;
    }
    if (!valid) return;

    // Check for duplicate URL (skip self when editing). Uses the same
    // normalization as the db layer, so www./case/trailing-slash variants
    // are caught instantly without a round-trip.
    const normUrl = db.normalizeURLForCompare(url);
    const existing = search.getCache().find(l =>
      db.normalizeURLForCompare(l.url) === normUrl && (!isEdit || l.id !== currentEditId)
    );
    if (existing) {
      urlInput.classList.add('field-error');
      showToast(`Duplicate URL — already saved as "${existing.title}"`, 'error');
      return;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';

    try {
      let faviconBlob = null;
      if (cropState) faviconBlob = await renderCropToBlob(cropState);

      if (isEdit) {
        const changes = { title, description: descInput.value.trim(), url, keywords: kwInput.value, tags: tagsInput.value, searchParam: searchParamInput.checked };
        if (cropState) changes.favicon = faviconBlob;
        else if (faviconRemoved) changes.favicon = null;
        await db.updateLink(currentEditId, changes);
      } else {
        await db.addLink({
          title, description: descInput.value.trim(), url,
          keywords: kwInput.value, tags: tagsInput.value, favicon: faviconBlob, searchParam: searchParamInput.checked,
        });
      }

      await search.invalidateCache();
      await renderPanels();
      closeModal();
      showToast(isEdit ? 'Link updated!' : 'Link added!');
    } catch (err) {
      if (err.name === 'DuplicateURLError') {
        urlInput.classList.add('field-error');
        showToast(`Duplicate URL — already saved as "${err.existing.title}"`, 'error');
      } else {
        console.error('Save failed:', err);
        showToast('Save failed: ' + err.message, 'error');
      }
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save';
    }
  });

  if (deleteBtn) {
    deleteBtn.addEventListener('click', async () => {
      if (!confirm(`Delete "${link.title}"?`)) return;
      deleteBtn.disabled = true;
      try {
        await db.deleteLink(currentEditId);
        await search.invalidateCache();
        await renderPanels();
        closeModal();
        showToast(`Deleted "${link.title}"`);
      } catch (err) {
        console.error('Delete failed:', err);
        showToast('Delete failed: ' + err.message, 'error');
        deleteBtn.disabled = false;
      }
    });
  }

  const onKey = (e) => {
    if (e.key === 'Escape') { closeModal(); document.removeEventListener('keydown', onKey); }
  };
  document.addEventListener('keydown', onKey);
}

// ---- Settings Modal ----

async function openSettingsModal() {
  const [limitRecent, limitMostVisited, scanEnabled, backupReminderDays] = await Promise.all([
    db.getSetting('limitRecent', 10),
    db.getSetting('limitMostVisited', 10),
    db.getSetting('scanEnabled', true),
    db.getSetting('backupReminderDays', EXPORT_WARN_DEFAULT_DAYS),
  ]);

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal">
      <div class="modal-header">
        <div class="modal-title">Settings</div>
        <button class="modal-close" aria-label="Close"><svg><use href="#icon-x"/></svg></button>
      </div>

      <div class="form-group">
        <label>Recent Visits &mdash; items shown</label>
        <div class="stepper">
          <button class="stepper-btn" data-target="field-limit-recent" data-dir="-1" aria-label="Decrease"><svg><use href="#icon-minus"/></svg></button>
          <input type="number" id="field-limit-recent" value="${limitRecent}" min="1" max="50" readonly>
          <button class="stepper-btn" data-target="field-limit-recent" data-dir="1" aria-label="Increase"><svg><use href="#icon-plus"/></svg></button>
        </div>
      </div>

      <div class="form-group">
        <label>Most Visited &mdash; items shown</label>
        <div class="stepper">
          <button class="stepper-btn" data-target="field-limit-most-visited" data-dir="-1" aria-label="Decrease"><svg><use href="#icon-minus"/></svg></button>
          <input type="number" id="field-limit-most-visited" value="${limitMostVisited}" min="1" max="50" readonly>
          <button class="stepper-btn" data-target="field-limit-most-visited" data-dir="1" aria-label="Increase"><svg><use href="#icon-plus"/></svg></button>
        </div>
      </div>

      <div class="form-group form-row">
        <label class="toggle-label">
          <input type="checkbox" id="field-scan"${scanEnabled ? ' checked' : ''}>
          <span>Scan beam animation</span>
        </label>
      </div>

      <div class="form-group">
        <label>Backup reminder</label>
        <select id="field-backup-interval" class="select-input">
          <option value="0"${backupReminderDays === 0 ? ' selected' : ''}>Off (muted)</option>
          <option value="7"${backupReminderDays === 7 ? ' selected' : ''}>Every 7 days</option>
          <option value="14"${backupReminderDays === 14 ? ' selected' : ''}>Every 14 days</option>
          <option value="30"${backupReminderDays === 30 ? ' selected' : ''}>Every 30 days</option>
        </select>
      </div>

      <div class="modal-footer">
        <span></span>
        <button class="btn-save" id="settings-save">Save</button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  fabEl.classList.add('hidden');

  const close = () => { overlay.remove(); fabEl.classList.remove('hidden'); };
  overlay.querySelector('.modal-close').addEventListener('click', close);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

  // Stepper button logic
  overlay.querySelectorAll('.stepper-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const input = overlay.querySelector('#' + btn.dataset.target);
      const dir = parseInt(btn.dataset.dir, 10);
      const step = parseInt(input.value, 10) + dir;
      const clamped = Math.max(1, Math.min(50, step));
      input.value = clamped;
      input.classList.remove('field-error');
    });
  });

  const saveBtn = overlay.querySelector('#settings-save');
  const recentInput = overlay.querySelector('#field-limit-recent');
  const mostInput = overlay.querySelector('#field-limit-most-visited');
  const scanInput = overlay.querySelector('#field-scan');
  const intervalInput = overlay.querySelector('#field-backup-interval');

  saveBtn.addEventListener('click', async () => {
    const recent = parseInt(recentInput.value, 10);
    const most = parseInt(mostInput.value, 10);
    let valid = true;
    if (!recent || recent < 1 || recent > 50) { recentInput.classList.add('field-error'); valid = false; }
    if (!most || most < 1 || most > 50) { mostInput.classList.add('field-error'); valid = false; }
    if (!valid) return;

    await db.setSetting('limitRecent', recent);
    await db.setSetting('limitMostVisited', most);
    await db.setSetting('scanEnabled', scanInput.checked);
    await db.setSetting('backupReminderDays', parseInt(intervalInput.value, 10));
    document.body.classList.toggle('no-scan', !scanInput.checked);
    await renderPanels();
    await updateExportWarning();
    close();
    showToast('Settings saved');
  });

  const onKey = (e) => {
    if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onKey); }
  };
  document.addEventListener('keydown', onKey);
}

// ---- About Modal ----

function openAboutModal() {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal about-modal">
      <div class="modal-header">
        <div class="modal-title">About</div>
        <button class="modal-close" aria-label="Close"><svg><use href="#icon-x"/></svg></button>
      </div>
      <div class="about-body">
        <p>Quick Links is a local-first bookmark launcher &mdash; a fast, keyboard-driven way to find and open the sites you reach for most.</p>
        <p>Start typing to match links by title or keyword, then press Enter to open the top hit. Everything lives privately in your browser; nothing is sent to a server. Use Import / Export to back up your links or carry them to another browser.</p>
        <div class="about-keys">
          <span><kbd>Enter</kbd> open top hit</span>
          <span><kbd>&uarr;</kbd><kbd>&darr;</kbd> navigate</span>
          <span><kbd>Esc</kbd> clear</span>
        </div>
        <p class="about-meta">Quick Links v1.0 &middot; data stored locally via IndexedDB</p>
      </div>
      <div class="modal-footer">
        <span></span>
        <button class="btn-save" id="about-close">Close</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  fabEl.classList.add('hidden');

  const close = () => { overlay.remove(); fabEl.classList.remove('hidden'); };
  overlay.querySelector('.modal-close').addEventListener('click', close);
  overlay.querySelector('#about-close').addEventListener('click', close);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
}

// ---- Share ----

async function shareLink(linkId) {
  try {
    const data = await db.exportLinks([linkId]);
    const json = JSON.stringify(data, null, 2);
    await navigator.clipboard.writeText(json);
    showToast('Link copied to clipboard');
  } catch (err) {
    console.error('Share failed:', err);
    showToast('Failed to share link.', 'error');
  }
}

// ---- Export Modal ----

async function onExport() {
  const links = search.getCache();
  if (links.length === 0) {
    showToast('No links to export.', 'error');
    return;
  }

  const selectedIds = new Set(links.map(l => l.id)); // all selected by default

  // Read the "is warning active right now?" signal BEFORE we snooze, so we
  // can show the in-modal notice on this open.
  const wasWarningActive = await isExportWarningActive();
  // Snooze: opening the export modal counts as the user acknowledging the
  // backup reminder, whether or not they actually download. Bumps both the
  // snooze marker (lastExported) and clears the badge.
  await db.setSetting('lastExported', Date.now());
  await updateExportWarning();

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal export-modal">
      <div class="modal-header">
        <div class="modal-title">Export</div>
        <button class="modal-close" aria-label="Close"><svg><use href="#icon-x"/></svg></button>
      </div>
      ${wasWarningActive ? `
      <div class="export-warning-banner">
        <svg class="export-warning-banner-icon"><use href="#icon-alert-triangle"/></svg>
        <span>It's been a while since your last backup. Export your links to keep a copy &mdash; browsers can clear IndexedDB storage without warning.</span>
      </div>
      ` : ''}
      <div class="export-filter-wrap">
        <svg class="export-filter-icon"><use href="#icon-search"/></svg>
        <input type="text" class="export-filter-input" id="export-filter" placeholder="Filter links... #tag" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">
      </div>
      <div class="export-toolbar">
        <button class="sort-btn" id="export-toggle-all" title="Toggle all"><svg style="width:14px;height:14px"><use href="#icon-check-square"/></svg>Toggle all</button>
        <span class="export-count" id="export-count"></span>
      </div>
      <div class="export-list" id="export-list"></div>
      <div class="modal-footer">
        <span class="export-hint">Selected links won't include visit history</span>
        <button class="btn-save" id="export-download">Export</button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  fabEl.classList.add('hidden');

  const close = () => { overlay.remove(); fabEl.classList.remove('hidden'); };
  overlay.querySelector('.modal-close').addEventListener('click', close);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

  const countEl = overlay.querySelector('#export-count');
  const toggleAllBtn = overlay.querySelector('#export-toggle-all');
  const downloadBtn = overlay.querySelector('#export-download');
  const listEl = overlay.querySelector('#export-list');
  const filterInput = overlay.querySelector('#export-filter');

  let visibleLinks = links;

  function renderList() {
    if (visibleLinks.length === 0) {
      listEl.innerHTML = '<div class="export-empty">No links match.</div>';
      return;
    }
    listEl.innerHTML = visibleLinks.map(link => {
      const isSel = selectedIds.has(link.id);
      return `
        <div class="export-list-item${isSel ? ' selected' : ''}" data-link-id="${link.id}">
          <button class="action-btn check-btn" data-check-id="${link.id}" aria-label="Select">
            <svg><use href="#icon-${isSel ? 'check-square' : 'square'}"/></svg>
          </button>
          ${faviconHTML(link, 24)}
          <div class="info">
            <div class="title">${esc(link.title)}${(link.tags || []).map(t => `<span class="tag-badge">#${t}</span>`).join('')}</div>
            <div class="url-hint">${esc(extractDomain(link.url))}</div>
          </div>
        </div>
      `;
    }).join('');
  }

  function updateCount() {
    const total = selectedIds.size;
    const filtered = filterInput.value.trim().length > 0;
    countEl.textContent = filtered
      ? `${total} selected · ${visibleLinks.length} shown`
      : `${total} selected`;
    downloadBtn.disabled = total === 0;
    let label;
    if (total === 0) label = 'Export';
    else if (total === links.length) label = `Export all (${total})`;
    else label = `Export ${total} link${total === 1 ? '' : 's'}`;
    downloadBtn.textContent = label;
  }

  function applyFilter() {
    const q = filterInput.value.trim();
    if (q === '') {
      visibleLinks = links;
    } else {
      visibleLinks = search.search(q).map(r => r.link);
    }
    renderList();
    updateCount();
  }

  // Initial render
  renderList();
  updateCount();

  // Filter input
  filterInput.addEventListener('input', applyFilter);

  // Delegated click on list — toggle individual selection
  listEl.addEventListener('click', (e) => {
    const item = e.target.closest('.export-list-item');
    if (!item) return;
    const id = item.dataset.linkId;
    if (selectedIds.has(id)) {
      selectedIds.delete(id);
      item.classList.remove('selected');
      item.querySelector('use').setAttribute('href', '#icon-square');
    } else {
      selectedIds.add(id);
      item.classList.add('selected');
      item.querySelector('use').setAttribute('href', '#icon-check-square');
    }
    updateCount();
  });

  // Toggle all — operates on the currently-visible subset only
  toggleAllBtn.addEventListener('click', () => {
    const allVisibleSelected = visibleLinks.length > 0 && visibleLinks.every(l => selectedIds.has(l.id));
    for (const link of visibleLinks) {
      if (allVisibleSelected) selectedIds.delete(link.id);
      else selectedIds.add(link.id);
    }
    renderList();
    updateCount();
  });

  // Download
  downloadBtn.addEventListener('click', async () => {
    try {
      const ids = [...selectedIds];
      const isFullExport = ids.length === links.length;
      let data;
      if (isFullExport) {
        data = await db.exportData();
      } else {
        data = await db.exportLinks(ids);
      }
      const json = JSON.stringify(data, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const date = new Date().toISOString().slice(0, 10);
      a.download = isFullExport
        ? `quick-links-export-${date}.json`
        : `quick-links-share-${date}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      await db.setSetting('lastExported', Date.now());
      updateExportWarning();
      close();
      showToast(`Exported ${data.links.length} link(s)`);
    } catch (err) {
      console.error('Export failed:', err);
      showToast('Export failed: ' + err.message, 'error');
    }
  });

  const onKey = (e) => {
    if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onKey); }
  };
  document.addEventListener('keydown', onKey);
}

async function onImport(e) {
  const file = e.target.files[0];
  if (!file) return;
  e.target.value = '';

  // Gate on .json extension / MIME and 50 MB file-size cap.
  // Empty MIME is common for .json files on macOS, so the filename check
  // is the primary gate.
  const isJSON =
    /\.json$/i.test(file.name) ||
    file.type === 'application/json' ||
    file.type === 'text/json' ||
    file.type === '';
  if (!isJSON) {
    showToast('Only .json files can be imported.', 'error');
    return;
  }
  const MAX_IMPORT_SIZE = 50 * 1024 * 1024; // 50 MB
  if (file.size > MAX_IMPORT_SIZE) {
    showToast('File too large. Maximum size is 50 MB.', 'error');
    return;
  }

  let data;
  try {
    const text = await file.text();
    data = JSON.parse(text);
  } catch {
    showToast('File is not valid JSON.', 'error');
    return;
  }
  if (!data.version || !Array.isArray(data.links)) {
    showToast('Not a valid Quick Links export file.', 'error');
    return;
  }

  const isShare = data.type === 'share';
  const existingCount = search.getCache().length;

  openImportModal(data, isShare, existingCount);
}

function openImportModal(data, isShare, existingCount) {
  const selectedIds = new Set(data.links.map(l => l.id));
  let visibleLinks = data.links;

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal export-modal">
      <div class="modal-header">
        <div class="modal-title">Import</div>
        <button class="modal-close" aria-label="Close"><svg><use href="#icon-x"/></svg></button>
      </div>
      <div class="import-info">
        <p>This file contains <strong>${data.links.length} link(s)</strong>${isShare ? ' (shared bundle)' : ' (full backup)'}.</p>
        <p>You currently have <strong>${existingCount} link(s)</strong>.</p>
      </div>
      <div class="export-filter-wrap">
        <svg class="export-filter-icon"><use href="#icon-search"/></svg>
        <input type="text" class="export-filter-input" id="import-filter" placeholder="Filter links... #tag" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">
      </div>
      <div class="export-toolbar">
        <button class="sort-btn" id="import-toggle-all" title="Toggle all"><svg style="width:14px;height:14px"><use href="#icon-check-square"/></svg>Toggle all</button>
        <span class="export-count" id="import-count"></span>
      </div>
      <div class="export-list" id="import-list"></div>
      <div class="modal-footer import-footer">
        <button class="import-option" id="import-merge">
          <div class="import-option-title">Merge</div>
          <div class="import-option-desc">Add selected links alongside your existing ones. Duplicates (same URL) are skipped.</div>
        </button>
        <button class="import-option import-option-danger" id="import-replace">
          <div class="import-option-title">Replace All</div>
          <div class="import-option-desc">Delete all current links and replace with only the selected imported links.</div>
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  fabEl.classList.add('hidden');

  const close = () => { overlay.remove(); fabEl.classList.remove('hidden'); };
  overlay.querySelector('.modal-close').addEventListener('click', close);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

  const countEl = overlay.querySelector('#import-count');
  const toggleAllBtn = overlay.querySelector('#import-toggle-all');
  const mergeBtn = overlay.querySelector('#import-merge');
  const replaceBtn = overlay.querySelector('#import-replace');
  const listEl = overlay.querySelector('#import-list');
  const filterInput = overlay.querySelector('#import-filter');

  function renderList() {
    if (visibleLinks.length === 0) {
      listEl.innerHTML = '<div class="export-empty">No links match.</div>';
      return;
    }
    listEl.innerHTML = visibleLinks.map(link => {
      const isSel = selectedIds.has(link.id);
      const faviconImg = link.faviconBase64
        ? `<img class="favicon" width="24" height="24" src="data:image/png;base64,${link.faviconBase64}" alt="">`
        : '<div class="favicon-placeholder" style="width:24px;height:24px"></div>';
      return `
        <div class="export-list-item${isSel ? ' selected' : ''}" data-link-id="${link.id}">
          <button class="action-btn check-btn" data-check-id="${link.id}" aria-label="Select">
            <svg><use href="#icon-${isSel ? 'check-square' : 'square'}"/></svg>
          </button>
          ${faviconImg}
          <div class="info">
            <div class="title">${esc(link.title)}${(link.tags || []).map(t => `<span class="tag-badge">#${esc(t)}</span>`).join('')}</div>
            <div class="url-hint">${esc(extractDomain(link.url))}</div>
          </div>
        </div>
      `;
    }).join('');
  }

  function updateCount() {
    const total = selectedIds.size;
    const filtered = filterInput.value.trim().length > 0;
    countEl.textContent = filtered
      ? `${total} selected · ${visibleLinks.length} shown`
      : `${total} selected`;
    mergeBtn.disabled = total === 0;
    replaceBtn.disabled = total === 0;
  }

  function applyFilter() {
    const q = filterInput.value.trim().toLowerCase();
    if (!q) {
      visibleLinks = data.links;
    } else {
      const isTag = q.startsWith('#');
      const needle = isTag ? q.slice(1) : q;
      visibleLinks = data.links.filter(l => {
        if (isTag) return (l.tags || []).some(t => t.toLowerCase().includes(needle));
        const hay = [l.title, l.description, l.url, l.keywords, ...(l.tags || [])].filter(Boolean).join(' ').toLowerCase();
        return hay.includes(needle);
      });
    }
    renderList();
    updateCount();
  }

  // Initial render
  renderList();
  updateCount();

  // Filter input
  filterInput.addEventListener('input', applyFilter);

  // Delegated click on list — toggle individual selection
  listEl.addEventListener('click', (e) => {
    const item = e.target.closest('.export-list-item');
    if (!item) return;
    const id = item.dataset.linkId;
    if (selectedIds.has(id)) {
      selectedIds.delete(id);
      item.classList.remove('selected');
      item.querySelector('use').setAttribute('href', '#icon-square');
    } else {
      selectedIds.add(id);
      item.classList.add('selected');
      item.querySelector('use').setAttribute('href', '#icon-check-square');
    }
    updateCount();
  });

  // Toggle all — operates on the currently-visible subset only
  toggleAllBtn.addEventListener('click', () => {
    const allVisibleSelected = visibleLinks.length > 0 && visibleLinks.every(l => selectedIds.has(l.id));
    for (const link of visibleLinks) {
      if (allVisibleSelected) selectedIds.delete(link.id);
      else selectedIds.add(link.id);
    }
    renderList();
    updateCount();
  });

  // Merge
  mergeBtn.addEventListener('click', async () => {
    if (selectedIds.size === 0) return;
    const filteredLinks = data.links.filter(l => selectedIds.has(l.id));
    const filteredData = { ...data, links: filteredLinks };
    close();
    showToast(`Importing ${filteredLinks.length} link(s)…`, 'success', 10000);
    try {
      const result = await db.importDataMerge(filteredData);
      await search.invalidateCache();
      await renderPanels();
      const parts = [`Added ${result.added} link(s)`];
      if (result.skippedDup > 0) parts.push(`skipped ${result.skippedDup} duplicate(s)`);
      if (result.skippedMalformed > 0) parts.push(`skipped ${result.skippedMalformed} malformed`);
      showToast(parts.join(', '));
    } catch (err) {
      console.error('Merge import failed:', err);
      showToast('Import failed: ' + err.message, 'error');
    }
  });

  // Replace All
  replaceBtn.addEventListener('click', async () => {
    if (selectedIds.size === 0) return;
    const filteredLinks = data.links.filter(l => selectedIds.has(l.id));
    if (!confirm(`Replace all ${existingCount} existing link(s) with ${filteredLinks.length} selected link(s)? This cannot be undone.`)) return;
    const filteredData = { ...data, links: filteredLinks };
    if (Array.isArray(data.visits)) {
      const selSet = new Set(filteredLinks.map(l => l.id));
      filteredData.visits = data.visits.filter(v => selSet.has(v.linkId));
    }
    close();
    showToast(`Importing ${filteredLinks.length} link(s)…`, 'success', 10000);
    try {
      const result = await db.importData(filteredData);
      await search.invalidateCache();
      await renderPanels();
      const count = search.getCache().length;
      const parts = [`Imported ${count} link(s)`];
      if (result.skippedMalformed > 0) parts.push(`${result.skippedMalformed} malformed record(s) dropped`);
      showToast(parts.join(', '));
    } catch (err) {
      console.error('Import failed:', err);
      showToast('Import failed: ' + err.message, 'error');
    }
  });

  const onKey = (e) => {
    if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onKey); }
  };
  document.addEventListener('keydown', onKey);
}

// ---- Export Backup Warning ----

const EXPORT_WARN_DEFAULT_DAYS = 7;
// Sentinel used by the Settings UI to mean "muted / never warn"
const EXPORT_WARN_MUTED = 0;

export async function updateExportWarning() {
  const btn = document.getElementById('btn-export');
  if (!btn) return;

  const intervalDays = await db.getSetting('backupReminderDays', EXPORT_WARN_DEFAULT_DAYS);
  const links = search.getCache();

  // Muted, or no links at all → never warn
  if (intervalDays === EXPORT_WARN_MUTED || links.length === 0) {
    btn.classList.remove('is-warn');
    return;
  }

  // Use lastExported as the "snooze marker". It's bumped on actual exports AND
  // when the user opens the Export modal (whether or not they download). On
  // first run we treat the install date as the snooze marker so new users
  // aren't warned immediately.
  let snoozeMarker = await db.getSetting('lastExported', null);
  if (snoozeMarker === null) {
    snoozeMarker = await db.getSetting('installedAt', null);
    if (snoozeMarker === null) {
      snoozeMarker = Date.now();
      await db.setSetting('installedAt', snoozeMarker);
    }
  }

  const intervalMs = intervalDays * 86400000;
  const intervalElapsed = (Date.now() - snoozeMarker) > intervalMs;

  const lastModifiedAt = await db.getSetting('lastModifiedAt', null);
  const modifiedSinceSnooze = lastModifiedAt !== null && lastModifiedAt > snoozeMarker;

  if (intervalElapsed && modifiedSinceSnooze) {
    btn.classList.add('is-warn');
  } else {
    btn.classList.remove('is-warn');
  }
}

// Exported so onExport() can read it before bumping lastExported (the bump
// would otherwise erase the "are we warning right now?" signal).
export async function isExportWarningActive() {
  const btn = document.getElementById('btn-export');
  return !!btn?.classList.contains('is-warn');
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

function highlightMatch(text, query) {
  if (!text || !query) return esc(text);
  const escaped = esc(text);
  const q = query.trim().split(/\s+/)[0].toLowerCase(); // first word only
  if (!q) return escaped;
  const lower = escaped.toLowerCase();
  const idx = lower.indexOf(q);
  if (idx === -1) return escaped;
  return escaped.slice(0, idx) + '<mark>' + escaped.slice(idx, idx + q.length) + '</mark>' + escaped.slice(idx + q.length);
}

function formatDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const diffDays = Math.floor((now - d) / (1000 * 60 * 60 * 24));
  if (diffDays === 0) return 'today';
  if (diffDays === 1) return 'yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  if (d.getFullYear() === now.getFullYear()) {
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
