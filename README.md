# Quick Links

A fast, local-first bookmark launcher that lives entirely in your browser.

Type a keyword, press Enter, and go. Everything — your links, favicons, visit history, settings — stays in IndexedDB. No account, no server, no telemetry. Install it as a PWA and it works offline.

<p align="center">
  <img src="images/screenshot.png" alt="Quick Links screenshot" width="600">
</p>

<p align="center">
  <a href="https://dave.ly/tools/quick-links/"><strong>See it in action →</strong></a>
</p>

## Search

The search bar is the whole app. Type a keyword or title fragment and results appear instantly. Arrow keys to navigate, Enter to open, Escape to back out.

```
docs          →  finds "React Docs", "MDN Web Docs", etc.
hn javascript →  opens Hacker News search for "javascript" (if you set up a search param link)
#news         →  shows all links tagged "news"
#news hack    →  tagged "news", ranked by "hack" match
```

Search scores by title match, keyword match, and description — with boosts for favorites and search-param links that have a query attached.

## Features

**Link management**
- Add, edit, delete links with title, URL, keywords, description, and tags
- Favicon upload with drag-to-crop (auto-resized to 128×128 WebP)
- Duplicate URL detection across additions and edits
- Letter-avatar fallback when no favicon is set

**Search parameters**
- Add `{query}` to any URL to create a parameterized search shortcut (e.g. `https://hn.algolia.com/?q={query}`)
- Type the keyword followed by your query and press Enter — the URL is constructed and opened
- Searches without a query are caught with a hint to type more

**Tags**
- Comma-separated tags on any link
- `#tag` syntax to filter by tag; `#tag filter` to rank tagged results by a filter term
- Tags shown as green pill badges

**Home panels**
- **Favorites** — links you've starred
- **Recently Visited** — automatic visit history with hide option
- **Most Visited** — ranked by visit count
- **Tags** — clickable tag chips to filter
- **All Links** — sortable table (date added, last visited, visit count, title)

**Sharing & backup**
- Per-link share button copies link JSON to clipboard
- Export modal with filterable checklist — export selected or all, includes visit history
- Import modal with filterable checklist — merge (skip duplicates) or replace all
- Periodic backup reminder (configurable: off / 7 / 14 / 30 days)

**Settings**
- Configurable limits for "Recently Visited" and "Most Visited" panels (1–50)
- Scan beam animation toggle
- Backup reminder interval

**PWA / offline**
- Service worker with cache-first strategy — precaches the full app shell
- `manifest.json` for install to home screen / dock
- iOS standalone mode with safe-area insets for notch/dynamic island
- Self-hosted fonts (Fraunces, Newsreader, JetBrains Mono) with metric-overridden fallbacks for zero layout shift

**Design**
- Green phosphor CRT terminal aesthetic with scan lines and sweeping beam
- Dark theme with automatic light theme via `prefers-color-scheme`
- Terminal-style blinking block caret
- Mobile-first responsive layout
- Keyboard shortcuts: `Cmd/Ctrl+K` to focus search, `Escape` to close modals

## Getting started

The app source lives in `./src`. Serve that directory directly with any
static file server (ES modules require same-origin):

```bash
cd src && python3 -m http.server 8000
# Open http://localhost:8000
```

Or just install it as a PWA from the deployed URL.

## Build

```bash
npm run build    # writes a clean ./dist with only runtime files
```

Copy `dist/` to any static host.

## Development

```bash
npm install      # vitest + fake-indexeddb (dev only — zero runtime deps)
npm test         # 46 tests covering search and db modules
```

## Tech stack

| Layer | Choice |
|---|---|
| Markup | Vanilla HTML |
| Style | Vanilla CSS with custom properties |
| Logic | Vanilla JavaScript (ES modules) |
| Storage | IndexedDB (via hand-rolled helpers) |
| Offline | Service Worker (cache-first) |
| Fonts | Self-hosted woff2 (Fraunces, Newsreader, JetBrains Mono) |
| Tests | Vitest + fake-indexeddb |
| Build | Shell script — no bundler |

No frameworks. No build tools in the runtime. No transpilation. ~4800 lines of vanilla code.

## License

MIT
