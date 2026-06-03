# Quick Links

A client-side bookmark launcher with typeahead search. Static ES-module app — no bundler, no runtime server.

## Features

- **Typeahead search** — finds links by title and keywords with prefix matching
- **Keyboard navigation** — Arrow keys to navigate, Enter to open, Escape to dismiss
- **Favicon support** — Upload PNG/WEBP/JPG, auto-resized to 128×128
- **Visit tracking** — Recently used links shown when search is empty
- **Add/Edit/Delete** — Full CRUD via a mobile-friendly modal
- **Offline** — Everything stored in IndexedDB (works offline)

## Usage

```bash
# Any static file server works (ES modules require same-origin, so file:// is out):
python3 -m http.server 8000
# Then open http://localhost:8000
```

## Build for deployment

```bash
npm run build       # writes a clean ./dist with only the files the app loads
```

Copy the contents of `dist/` to any static host.

## Development

```bash
npm install         # installs vitest (for tests only — the app itself has no runtime deps)
npm test            # runs the vitest suite
```

## Tech Stack

- Vanilla HTML, CSS, JavaScript (ES modules) — no bundler, no transpilation
- IndexedDB for storage
- Vitest for tests (dev only)
