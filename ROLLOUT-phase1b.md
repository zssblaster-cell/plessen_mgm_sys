# Phase 1 + 1b — scripts in their own files, Inventory by feature (2026-12-18)

This replaces BOTH plessen-update-2026-12-18.zip (ping removal) and plessen-phase1-split.zip.

## Deploy — ONE commit
- Repo root: `index.html`, `portal.js`, `config-tool.html`, `config-tool.js`
- `equipment/`: `index.html`, `equipment.js`
- `inventory/`: `index.html`, `auth.js`, `data.js`, `core.js`, `nav.js`, `list.js`, `lots.js`, `search.js`, `items.js`, `transactions.js`, `pins.js`, `undo.js`, `history.js`, `analytics.js`, `export.js`, `settings.js`, `state.js`, `app.js`
- `credentialing/`: `index.html`, `credentialing.js`, `credentialing-admin.js`
- If you deployed phase1-split already: delete `inventory/inventory-auth.js`, `inventory-globals.js`, `inventory-data.js`, `inventory-app.js` from the repo (unused now).
Keep your own `config.js` and `crypto.js`. No rules to publish.

## Test (hard-refresh each page)
1. Portal: sign in; gear → User Management, Security, Activity Log open.
2. Equipment: list loads, open a device; gear has Export / Migration Tool / Sign Out (no Ping).
3. Inventory: list, search, Lots panel, New Transaction → remove 1 with a PIN, staff Undo, Analytics tabs + Excel export, Settings (admin).
4. Credentialing: search box and filters update the list (newly fixed).
5. Config tool: signs in and lists the systems.
Blank page? F12 → Console: a 404 on a .js file means it wasn't uploaded (or the vercel.json catch-all is rewriting it).
