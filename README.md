# Flonce Manager (phone app)

Interface only (PWA). It holds **no data, no URL and no key**: each phone types the private API URL and its own
personal key once in ⚙️ Réglages. The numbers come live from a private Google Apps Script; the last answer is kept on
the phone so the app opens offline. A PIN can lock the app.

- `app/` — the app, no build step: `fmt.js` (pure formatting, tested), `app.js` (screens), `sw.js` (offline shell).
- `app/demo.json` — invented numbers for the demo mode (⚙️ › Mode démo).
- `tests/fmt.test.js` — `node tests/fmt.test.js` (also checks that no URL/key ever lands in `app/`).
- `tools/serve.js` — `node tools/serve.js 8788` → http://localhost:8788

Deploy: push to `main`, GitHub Actions publishes `app/` to GitHub Pages. Bump `VERSION` in `app/app.js` and `CACHE`
in `app/sw.js` on each release.
