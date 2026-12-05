# polygon-netwatch

Polygon network charts of who funds, owns, sanctions, contracts with and sues whom, built only from free, public, non-paywalled sources, with a source link on every element.

Project rules: [AGENTS.md](AGENTS.md). Chart method: `/methodology` in the app.

## Architecture

| Piece | Where |
| --- | --- |
| Frontend (React + Vite) | Vercel static hosting |
| API (`server/app.ts`, Express) | One Vercel serverless function (`api/index.ts`) |
| Database | Supabase Postgres (`supabase/migrations/0001_schema.sql`) |
| Scheduler | GitHub Actions, every 15 min: `npm run ingest -- --due` |
| Live updates | Supabase Realtime on `change_events` (falls back to polling `/api/events`) |

Feeds (SEC EDGAR, GDELT, sanctions lists) run every 5–15 minutes; registries and bulk sources hourly to weekly, per `server/catalog.ts`.

## Local development

```bash
npm install
createdb netwatch
export DATABASE_URL=postgresql://localhost/netwatch
npm run ingest -- --migrate --sources=ofac,eu_sanctions,worldbank,ocha_fts --mode=seed
npm run api      # API on :3001
npm run dev      # Vite on :5173 (proxies /api)
```

## Secrets

Required: `DATABASE_URL` (Supabase pooler URL) in Vercel and GitHub Actions; `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in Vercel.

Optional free registration keys (sources show **NEEDS KEY** until set): `FEC_API_KEY`, `LDA_API_KEY`, `IATI_API_KEY`, `COMPANIES_HOUSE_API_KEY`, `ABN_LOOKUP_GUID`, `COURTLISTENER_TOKEN`. See `.env.example`.

## Ingestion CLI

```bash
npm run ingest -- --due                                  # whatever is due
npm run ingest -- --sources=wikidata,gleif --mode=seed --budget=40
npm run ingest -- --linkcheck=500                        # HEAD-check record URLs, Wayback fallback
```
