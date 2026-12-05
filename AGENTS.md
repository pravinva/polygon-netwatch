# polygon-netwatch — permanent project rules

These rules apply to every change in this repository, by any person or agent.

## Stack
- Frontend: React + TypeScript + Vite (`src/`), deployed as static assets on Vercel.
- API: Express app (`server/app.ts`) exported as one Vercel serverless function (`api/index.ts`).
- Database: Supabase Postgres (`supabase/migrations/`). Live updates: Supabase Realtime on `change_events` (polling fallback).
- Scheduler: GitHub Actions (`.github/workflows/ingest.yml`) runs `npm run ingest -- --due` every 15 minutes.

## Visual design
- Strict black / white / gray palette only: `#000000`, `#FFFFFF`, `#808080`, `#B3B3B3`, `#E6E6E6`.
- The only exceptions are the 17 interaction-line colours (`shared/interactionTypes.ts`) and their legend swatches. Never introduce any other colour.
- Links are underlined black (white in dark mode), never blue. IBM Plex Mono for labels, Inter for body text.
- Logos are shown in grayscale only.

## Sources
- Free, public, non-paywalled sources only.
- Never use Reddit, Discord, forums, chatrooms or social media of any kind.
- Never use paid or subscription sources (e.g. Crunchbase, PitchBook, Bloomberg, Reuters, Orbis, OpenCorporates API, OpenSanctions bulk).
- The blocklist in `shared/policy.ts` is enforced in code for every source and every record URL. Extend it; never weaken it.
- Sources that need a free registration key read it from environment secrets (Vercel env vars / GitHub Actions secrets). Never hard-code keys.

## Provenance: no source, no draw
- Every entity, attribute, logo and interaction must have at least one record URL from a free source in `provenance`.
- Elements without a live (or web.archive.org archived) source are never drawn. Charts read from `drawable_entities` / `drawable_interactions`.
- Every chart element links to the page(s) it was sourced from; links open in a new tab with `rel="noopener noreferrer"`.

## Honesty about coverage
- Never claim the data is complete. Every page shows coverage (counts, contributing sources, queried-but-empty sources, last updated).
- Sources that are pending, blocked, failing or missing a key are shown as such on `/sources`, not hidden.
- Dissolved entities are marked, never deleted.

## Chart geometry (do not change without updating /methodology)
- Outer regular n-gon, 3 ≤ n ≤ 1000, R = max(2000, n·64/2π).
- Inner polygon at radius 0.5R, rotated by π/n.
- Parallel lines are offset perpendicular to the chord and never overlap; lines between adjacent vertices bow inward.
- One line per entity pair and interaction type (multiple records of that type are bundled, with every record still linked).

## Process
- Plan before large tasks.
- Test after building: typecheck (`npm run typecheck`), build (`npm run build`), and exercise the API/UI against a real database.
- Report failures honestly. Never mark a task done unless it was actually run and verified.
