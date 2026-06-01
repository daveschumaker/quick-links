# Quick Links

A client-side bookmark launcher with typeahead search. No server, no build tools — just open `index.html`.

## Features

- **Typeahead search** — finds links by title and keywords with prefix matching
- **Keyboard navigation** — Arrow keys to navigate, Enter to open, Escape to dismiss
- **Favicon support** — Upload PNG/WEBP/JPG, auto-resized to 128×128
- **Visit tracking** — Recently used links shown when search is empty
- **Add/Edit/Delete** — Full CRUD via a mobile-friendly modal
- **Offline** — Everything stored in IndexedDB (works offline)

## Usage

```bash
# Any static file server works:
python3 -m http.server 8000
# Then open http://localhost:8000
```

Or just open `index.html` directly in your browser (ES modules require same-origin).

## Tech Stack

- Vanilla HTML, CSS, JavaScript (ES modules)
- IndexedDB for storage
- No dependencies
