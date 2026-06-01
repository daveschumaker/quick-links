# Quick Links — Implementation Plan

## Overview

A client-side-only, mobile-friendly bookmark launcher. A single search box with typeahead finds links by title or keyword. Results appear in a modal; pressing **Enter** opens the top match, **Arrow keys** navigate, **click** opens any result. Links are stored in IndexedDB with title, description, URL, keywords, optional favicon, and visit tracking.

---

## 1. File Structure

```
quick-links/
├── index.html            # Single page app entry point
├── src/
│   ├── css/
│   │   └── styles.css    # All styles (mobile-first)
│   ├── js/
│   │   ├── db.js         # IndexedDB wrapper (CRUD for links, visits)
│   │   ├── search.js     # Typeahead search engine
│   │   ├── ui.js         # DOM manipulation, modal, keyboard nav
│   │   └── app.js        # Entry point, wires everything together
│   └── assets/
│       └── (empty; favicons stored in IndexedDB)
├── PLAN.md
├── CLAUDE.md
└── README.md
```

No build tools, no frameworks, no server. Just open `index.html` in a browser.

---

## 2. IndexedDB Schema

**Database name:** `quicklinks-db`  
**Version:** `1`

### Object Store: `links`

| Field         | Type          | Index?              | Notes |
|---------------|---------------|---------------------|-------|
| `id`          | `string`      | Primary key (auto)  | UUID via `crypto.randomUUID()` |
| `title`       | `string`      | Yes (`title`)       | Display name |
| `description` | `string`      | No                  | Short blurb shown in results |
| `url`         | `string`      | No                  | Full URL |
| `keywords`    | `string[]`    | Yes (`keywords`, multiEntry) | Lowercased, trimmed, deduplicated |
| `favicon`     | `Blob\|null`  | No                  | PNG/WEBP/JPG stored as Blob |
| `createdAt`   | `number`      | No                  | `Date.now()` epoch ms |
| `updatedAt`   | `number`      | No                  | `Date.now()` epoch ms |

### Object Store: `visits`

| Field       | Type     | Index?             | Notes |
|-------------|----------|--------------------|-------|
| `id`        | `string` | Primary key (auto) | UUID |
| `linkId`    | `string` | Yes (`linkId`)     | FK → links.id |
| `visitedAt` | `number` | Yes (`visitedAt`)  | `Date.now()` epoch ms |

### Object Store: `settings`

| Field  | Type     | Index? | Notes |
|--------|----------|--------|-------|
| `key`  | `string` | PK     | e.g. `"lastOpen"` |
| `value`| `any`    | No     | Arbitrary JSON-safe value |

---

## 3. `db.js` — IndexedDB Wrapper

### 3.1 Initialization

```
openDB():
  - Return a promise that resolves to an IDBDatabase instance.
  - On `upgradeneeded` (version 1):
    - Create `links` store with keyPath "id", autoIncrement false.
    - Create index "title" on links (unique: false).
    - Create index "keywords" on links (unique: false, multiEntry: true).
    - Create `visits` store with keyPath "id".
    - Create index "linkId" on visits (unique: false).
    - Create index "visitedAt" on visits (unique: false).
    - Create `settings` store with keyPath "key".
  - Reuse a module-level `dbPromise` so openDB() is idempotent.
```

### 3.2 Link CRUD

```
addLink({ title, description, url, keywords, favicon? }):
  - Generate id = crypto.randomUUID().
  - Normalize keywords: split by comma, trim, toLowerCase, dedupe, filter empty.
  - Store as new record in `links`.
  - Return the saved link object.

updateLink(id, changes):
  - Open readwrite txn on `links`.
  - Get existing record by id.
  - Merge changes (re-normalize keywords if provided).
  - Put updated record back.
  - Return the updated link.

deleteLink(id):
  - Delete from `links` where key === id.
  - Also delete all visits from `visits` where index `linkId` === id.
  - Return void.

getLink(id):
  - Get from `links` by primary key.
  - Return link object or undefined.

getAllLinks():
  - Open readonly txn, get all records from `links`.
  - Return array of link objects.

searchLinks(query):
  - query = query.trim().toLowerCase().
  - If empty, return [].
  - Open readonly cursor on `links`.
  - Filter in JS (see search.js for algorithm).
  - Return scored + sorted results.
```

### 3.3 Favicon Helpers

```
saveFavicon(linkId, fileBlob):
  - Read existing link, set favicon = fileBlob, put back.

getFaviconURL(linkId):
  - Get link, if favicon exists, create object URL via URL.createObjectURL().
  - Caller must revoke when done.
  - Return the object URL string or null.

removeFavicon(linkId):
  - Read link, set favicon = null, put back.
```

> **Why Blob storage instead of base64?** Blobs avoid the 33% size overhead of base64 and keep the data out of JS heap for large images. A 128×128 PNG is typically 2–8 KB so either works, but Blob is cleaner.

### 3.4 Visit Tracking

```
recordVisit(linkId):
  - Insert { id: crypto.randomUUID(), linkId, visitedAt: Date.now() } into `visits`.

getRecentVisits(limit = 20):
  - Open cursor on `visits` index `visitedAt` in descending order.
  - Collect up to `limit` records.
  - Join with `links` to get full link data.
  - Return array of { link, visitedAt }.

getVisitCount(linkId):
  - Count records in `visits` where `linkId` === linkId.
  - Return number.
```

### 3.5 Settings

```
getSetting(key, defaultValue = null):
  - Get from `settings` by key. Return value or defaultValue.

setSetting(key, value):
  - Put { key, value } into `settings`.
```

---

## 4. `search.js` — Typeahead Search Engine

### 4.1 Matching Algorithm

The search must be fast even with thousands of links. Strategy: **prefix matching** on title and all keywords, with a simple relevance score.

```
search(query, allLinks):
  1. Normalize: q = query.trim().toLowerCase()
  2. If q === "", return []
  3. For each link in allLinks:
     score = 0

     a) Title match:
        - If link.title.toLowerCase() startsWith q → score += 10
        - Else if link.title.toLowerCase().includes (" " + q) → score += 5  (word-boundary prefix)
        - Else if link.title.toLowerCase().includes q → score += 2  (anywhere)

     b) Keyword match:
        - For each keyword in link.keywords:
          - If keyword startsWith q → score += 8
          - Else if keyword includes q → score += 1

     c) If score > 0, include link in results.

  4. Sort results by:
     a) score descending
     b) If tied, recently visited links first (check visits)
     c) If still tied, alphabetical by title

  5. Return sorted array of { link, score }
```

### 4.2 Debouncing

```
debounce(fn, ms = 150):
  - Standard debounce. Returns a function that, when called, resets a timer
    and only invokes fn after ms of silence.
  - The search input handler wraps its callback in debounce(performSearch, 150).
```

### 4.3 Caching / Optimization

```
- Maintain an in-memory cache of allLinks (refreshed on add/update/delete).
- search() operates on the cache; no IndexedDB reads per keystroke.
- invalidateCache() → re-reads allLinks from IndexedDB, updates the cache.
- On app load: populate cache. On CRUD: invalidate + repopulate.
```

---

## 5. `ui.js` — DOM & Interaction

### 5.1 Page Layout

```
┌──────────────────────────────────────┐
│  ┌────────────────────────────────┐  │
│  │  🔍  Search links...           │  │  ← Large, centered input
│  └────────────────────────────────┘  │
│                                      │
│  ┌────────────────────────────────┐  │
│  │  Recently Used                 │  │  ← Shown when search is empty
│  │  ┌──────────────────────────┐  │  │
│  │  │ 🌐 GitHub    github.com  │  │  │
│  │  ├──────────────────────────┤  │  │
│  │  │ 🌐 AWS       aws.amazon  │  │  │
│  │  └──────────────────────────┘  │  │
│  └────────────────────────────────┘  │
│                                      │
│  [ + Add Link ]                      │  ← Floating action button (bottom-right)
└──────────────────────────────────────┘
```

### 5.2 Search Results Dropdown

When the user types, a dropdown appears below the input:

```
┌──────────────────────────────────┐
│  🔍  bitbucket                    │
├──────────────────────────────────┤
│ ▶ [🌐] Bitbucket                  │  ← Selected (highlighted)
│        Git code hosting           │
│        bitbucket.org              │
├──────────────────────────────────┤
│   [🌐] Bitly                      │
│        URL shortener              │
│        bitly.com                  │
├──────────────────────────────────┤
│   [🌐] Bits                       │
│        JavaScript bit operations  │
│        bits.dev                   │
└──────────────────────────────────┘
```

- **Enter** → Open selected link (default: first), record visit, close dropdown.
- **ArrowDown** → Move selection down (wraps to top).
- **ArrowUp** → Move selection up (wraps to bottom).
- **Escape** → Close dropdown, clear input.
- **Click on item** → Open that link, record visit, close dropdown.

### 5.3 Add/Edit Link Modal

A full-screen modal (mobile-friendly) with a form:

```
┌──────────────────────────────────────┐
│  ← Back                              │
│                                      │
│  Title                               │
│  ┌────────────────────────────────┐  │
│  │  Bitbucket                     │  │
│  └────────────────────────────────┘  │
│                                      │
│  Description                         │
│  ┌────────────────────────────────┐  │
│  │  Git code hosting by Atlassian │  │
│  └────────────────────────────────┘  │
│                                      │
│  URL                                 │
│  ┌────────────────────────────────┐  │
│  │  https://bitbucket.org         │  │
│  └────────────────────────────────┘  │
│                                      │
│  Keywords (comma separated)          │
│  ┌────────────────────────────────┐  │
│  │  git, hosting, bitbucket, code │  │
│  └────────────────────────────────┘  │
│                                      │
│  Favicon                             │
│  ┌──────────┐  [Choose File]         │
│  │   🌐     │  Accepts: png,webp,jpg │
│  │  (prev)  │  Auto-resize to 128×128│
│  └──────────┘                        │
│                                      │
│  [ Delete ]            [ Save ]      │
│                                      │
└──────────────────────────────────────┘
```

**Favicon handling:**
- User selects a file via `<input type="file" accept="image/png,image/webp,image/jpeg">`.
- In JS: load into an `<img>`, draw onto a `<canvas>` sized 128×128 (using `object-fit: cover` logic to crop-center), then `canvas.toBlob()` to produce a resized Blob.
- Store the Blob in IndexedDB.
- Display using `URL.createObjectURL(blob)`.

**Edit mode:** Same modal pre-populated. Shows existing favicon with a "Remove" button. Delete button shown only in edit mode.

### 5.4 Recently Used Section

When search input is empty and focused (or always visible below):
- Show the 10 most recently visited links.
- Rendered as a compact list with favicon, title, and domain.
- Clicking opens the link (same as search result click).

### 5.5 Keyboard Navigation State

```
State variables:
  - results: []           // Current search results array
  - selectedIndex: 0      // Currently highlighted index (0-based)
  - dropdownOpen: false   // Whether dropdown is visible

Event handlers on the search input:
  - onInput → debounced search → update results, reset selectedIndex to 0, show dropdown
  - onKeydown:
    - ArrowDown → selectedIndex = (selectedIndex + 1) % results.length, scrollIntoView
    - ArrowUp → selectedIndex = (selectedIndex - 1 + results.length) % results.length, scrollIntoView
    - Enter → open results[selectedIndex], record visit
    - Escape → close dropdown, blur input
  - onFocus → if input has text, re-show dropdown; else show recent links
  - onBlur → setTimeout(() => closeDropdown(), 200) to allow click events to fire
```

### 5.6 URL Opening

```
openLink(link):
  - Call recordVisit(link.id).
  - Open link.url in a new tab: window.open(link.url, '_blank', 'noopener').
  - Close dropdown.
  - Refresh "recently used" section.
```

---

## 6. `app.js` — Entry Point

### 6.1 Initialization Sequence

```
async init():
  1. await openDB() — ensure IndexedDB is ready.
  2. await search.loadCache() — populate in-memory link cache.
  3. renderSearchBox() — create and insert the main search input.
  4. renderRecentLinks() — load and display recent visits.
  5. renderAddButton() — floating "+" button.
  6. Attach global event listeners.
  7. Focus the search input on desktop (not on mobile to avoid keyboard pop-up).
```

### 6.2 Mobile Considerations

- **Viewport meta:** `<meta name="viewport" content="width=device-width, initial-scale=1.0">`
- **Touch-friendly:** All interactive elements ≥ 44px tap targets.
- **No keyboard auto-focus on mobile:** Detect mobile via `matchMedia('(hover: none)')` or screen width.
- **Responsive:** Max-width container (e.g., 600px) centered. Full-width on mobile.
- **Safe areas:** Use `env(safe-area-inset-*)` for notched devices.

---

## 7. `styles.css` — Design System

### 7.1 Design Tokens (CSS Custom Properties)

```css
:root {
  --color-bg: #0f0f0f;            /* Dark background */
  --color-surface: #1a1a1a;       /* Card/surface */
  --color-surface-hover: #252525; /* Hover state */
  --color-border: #333;           /* Subtle borders */
  --color-text: #e8e8e8;          /* Primary text */
  --color-text-dim: #888;         /* Secondary text */
  --color-accent: #6c9eff;        /* Highlight / focus ring */
  --color-selected: #1e3a5f;      /* Selected item bg */
  --radius: 12px;                 /* Border radius */
  --radius-sm: 8px;
  --font: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
  --max-width: 640px;
}
```

> **Note:** This is a dark theme by default. A future enhancement could add a light theme toggle, but dark is recommended for a personal launcher tool.

### 7.2 Key Styles

```
body:
  - margin 0, padding 0
  - background var(--color-bg)
  - color var(--color-text)
  - font-family var(--font)
  - min-height 100vh
  - -webkit-font-smoothing antialiased

.search-container:
  - max-width var(--max-width)
  - margin 0 auto
  - padding 80px 16px 16px  (top padding for breathing room)

.search-input:
  - width 100%
  - padding 16px 20px 16px 48px  (left space for magnifying glass icon)
  - font-size 18px
  - background var(--color-surface)
  - color var(--color-text)
  - border 1px solid var(--color-border)
  - border-radius var(--radius)
  - outline none
  - transition border-color 0.2s
  - &:focus → border-color var(--color-accent)

.results-dropdown:
  - position absolute (or fixed on mobile for full-width)
  - width same as input
  - max-height 60vh
  - overflow-y auto
  - background var(--color-surface)
  - border 1px solid var(--color-border)
  - border-radius var(--radius)
  - margin-top 4px
  - box-shadow 0 8px 32px rgba(0,0,0,0.4)
  - z-index 100

.result-item:
  - display flex, align-items center, gap 12px
  - padding 12px 16px
  - cursor pointer
  - border-bottom 1px solid var(--color-border)
  - &:last-child → border-bottom none
  - &:hover, &.selected → background var(--color-selected)

.result-item .favicon:
  - width 32px, height 32px
  - border-radius 6px
  - object-fit cover
  - flex-shrink 0

.result-item .info:
  - flex 1, min-width 0  (truncate long text)

.result-item .title:
  - font-size 15px, font-weight 600
  - white-space nowrap, overflow hidden, text-overflow ellipsis

.result-item .description:
  - font-size 13px, color var(--color-text-dim)
  - white-space nowrap, overflow hidden, text-overflow ellipsis

.result-item .url:
  - font-size 12px, color var(--color-text-dim)
  - opacity 0.7

.modal-overlay:
  - position fixed, inset 0
  - background rgba(0,0,0,0.7)
  - z-index 200
  - display flex, align-items flex-end (mobile) or center (desktop)
  - @media (min-width: 640px) → align-items center

.modal:
  - background var(--color-surface)
  - border-radius var(--radius) var(--radius) 0 0 (mobile)
  - @media (min-width: 640px) → border-radius var(--radius)
  - width 100%, max-width var(--max-width)
  - max-height 90vh, overflow-y auto
  - padding 24px

.modal input, .modal textarea:
  - width 100%
  - padding 12px
  - font-size 16px  (prevents iOS zoom)
  - background var(--color-bg)
  - color var(--color-text)
  - border 1px solid var(--color-border)
  - border-radius var(--radius-sm)

.fab (floating action button):
  - position fixed, bottom 24px, right 24px
  - width 56px, height 56px
  - border-radius 50%
  - background var(--color-accent)
  - color white
  - font-size 28px
  - display flex, align-items center, justify-content center
  - box-shadow 0 4px 16px rgba(0,0,0,0.3)
  - z-index 50
  - transition transform 0.2s
  - &:active → transform scale(0.92)

.recent-section:
  - margin-top 32px

.recent-heading:
  - font-size 13px, text-transform uppercase, letter-spacing 1px
  - color var(--color-text-dim)
  - margin-bottom 12px

.recent-item:
  - same as result-item but without selected states
```

### 7.3 Animations

```css
/* Dropdown fade in */
@keyframes slideDown {
  from { opacity: 0; transform: translateY(-8px); }
  to   { opacity: 1; transform: translateY(0); }
}
.results-dropdown { animation: slideDown 0.15s ease-out; }

/* Modal slide up (mobile) */
@keyframes slideUp {
  from { transform: translateY(100%); }
  to   { transform: translateY(0); }
}
.modal { animation: slideUp 0.25s ease-out; }

/* FAB pulse hint on first visit */
@keyframes pulse {
  0%, 100% { box-shadow: 0 4px 16px rgba(0,0,0,0.3); }
  50% { box-shadow: 0 4px 24px rgba(108,158,255,0.5); }
}
```

---

## 8. Favicon Processing Pipeline

```
processFaviconFile(file):
  1. Validate: file.type in ['image/png', 'image/webp', 'image/jpeg']
  2. Create an Image element, set src = URL.createObjectURL(file).
  3. On load:
     a. Create canvas 128×128.
     b. Calculate crop (center-crop to fill 128×128):
        - scale = max(128/srcW, 128/srcH)
        - dx = (srcW * scale - 128) / 2
        - dy = (srcH * scale - 128) / 2
        - ctx.drawImage(img, -dx, -dy, srcW * scale, srcH * scale)
     c. canvas.toBlob(blob => ..., 'image/png', 0.9)
  4. Return the Blob.
  5. Revoke the object URL.
```

> **Edge case:** If no favicon is provided, show a styled default: first letter of the title on a colored circle. Color is derived from `title.charCodeAt(0) % 6` mapped to a palette of 6 pleasant colors.

---

## 9. Default Favicon (Letter Avatar)

When a link has no favicon blob:

```
renderDefaultAvatar(title):
  - letter = title.charAt(0).toUpperCase()
  - colors = ['#e06c75', '#98c379', '#e5c07b', '#61afef', '#c678dd', '#56b6c2']
  - colorIndex = title.toLowerCase().charCodeAt(0) % colors.length
  - bg = colors[colorIndex]
  - Render a 32×32 div with border-radius 50%, background bg,
    centered white bold letter, font-size 16px.
```

---

## 10. Data Flow Summary

```
User types in search box
  → debounce(150ms)
  → search.search(query, cachedLinks)
  → returns [{ link, score }]
  → ui.renderResults(results)
  → dropdown appears

User presses Enter / clicks result
  → ui.openLink(link)
  → db.recordVisit(link.id)
  → window.open(link.url, '_blank')
  → refresh recent section

User clicks FAB "+" / edit button
  → ui.openModal(linkId?)
  → form pre-populated if editing
  → on save:
    → processFaviconFile(file) → Blob
    → db.addLink(...) or db.updateLink(id, ...)
    → search.invalidateCache()
    → refresh UI
  → on delete:
    → db.deleteLink(id)
    → search.invalidateCache()
    → close modal, refresh UI
```

---

## 11. Empty State

When there are no links and no search results:

```
┌──────────────────────────────────────┐
│                                      │
│         🔗                           │
│    Quick Links                       │
│                                      │
│    No links yet. Tap + to add one.   │
│                                      │
│  ┌────────────────────────────────┐  │
│  │  🔍  Search links...           │  │
│  └────────────────────────────────┘  │
│                                      │
└──────────────────────────────────────┘
```

---

## 12. Implementation Order

Follow this sequence for clean, testable builds:

| Step | File(s) | Description |
|------|---------|-------------|
| 1 | `index.html` | Shell page: viewport meta, CSS link, JS module script tags, root `<div id="app">`. Include a `<link>` for a simple inline SVG search icon. |
| 2 | `src/css/styles.css` | Full stylesheet as described in §7. Mobile-first, dark theme. |
| 3 | `src/js/db.js` | IndexedDB wrapper. Test by opening console and calling `db.getAllLinks()`. |
| 4 | `src/js/search.js` | Search engine with scoring, debounce, and in-memory cache. |
| 5 | `src/js/ui.js` | All DOM rendering: search box, results dropdown, modal, recent links, FAB, letter avatars. |
| 6 | `src/js/app.js` | Entry point wiring `db` + `search` + `ui`. |
| 7 | Manual testing | Add links, search, keyboard nav, favicon upload, visit tracking. |

---

## 13. Future Enhancements (Out of Scope for V1)

- **Import/export:** JSON backup of all links and visits.
- **Tags or categories:** Group links beyond flat keywords.
- **Browser extension:** Detect current tab URL, pre-fill the add form.
- **Light theme toggle:** CSS custom property swap.
- **Keyboard shortcut:** Global `Cmd+K` / `Ctrl+K` to focus search (needs browser extension or PWA).
- **PWA installability:** Service worker for offline caching of the app shell.
- **Drag-and-drop reorder** of pinned links.
- **Full-text search** with flexsearch or lunr.js for fuzzy matching.
