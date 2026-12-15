# MADIBA price feed (direct Google Sheet)

Serves the Saudi Costing Sheet **Final Costing** catalogue as JSON for MADIBA SFA price sync.

- Jeddah wholesale = column **CJ**
- Jeddah retail = column **CL**
- `feedVersion`: `2026-12-15-jeddah-retail-cl`

## Secrets

Bind these Cursor App Secrets (values never reach the agent VM):

- `GOOGLE_APPS_SCRIPT_TOKEN` — Google OAuth access/refresh token or service-account JSON with Sheets read access
- `GOOGLE_APPS_SCRIPT_URL` — optional legacy Apps Script URL (not required for content)

Publish this app as **public** so Vercel `/api/admin/price-sync` can call it without Cursor auth. Then set MADIBA `PRICE_SOURCE_URL` to this app’s URL (or keep the Sheets token on Vercel and let price-sync enrich directly).

## Local

```bash
node server.mjs
curl http://127.0.0.1:8787/
```

Without a token, the server returns sample JSON (or `live-feed.json` if present; that file is gitignored).
