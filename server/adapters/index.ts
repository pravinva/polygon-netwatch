import type { Ingestor } from '../ingest/core.js';
import { run as runWikidata } from './wikidata.js';
import { runOfac, runEu } from './sanctions.js';
import { runFts, runWorldBank, runIati } from './aid.js';
import { runUsaspending, runAustender, runTed } from './procurement.js';
import { runGleif, runSec, runCompaniesHouse, runAbn, runPropublica, runCommons } from './registries.js';
import { runFec, runLda } from './political.js';
import { runGdelt, runCourtListener } from './media.js';
import { runIcij } from './icij.js';
import type { HttpOptions } from '../ingest/http.js';

export class PendingSourceError extends Error {}

export interface AdapterDef {
  run: (ing: Ingestor) => Promise<void>;
  http: HttpOptions;
  /** Sources that only run in long-lived jobs (GitHub Actions), not inside a serverless "refresh now". */
  heavy?: boolean;
}

export const ADAPTERS: Record<string, AdapterDef> = {
  wikidata: { run: runWikidata, http: { minIntervalMs: 1100, timeoutMs: 90_000, maxRetryAfterSec: 300, retries: 6 }, heavy: true },
  commons: { run: runCommons, http: { minIntervalMs: 300 } },
  gleif: { run: runGleif, http: { minIntervalMs: 1050 } },
  sec_edgar: { run: runSec, http: { minIntervalMs: 150 } },
  fec: { run: runFec, http: { minIntervalMs: 1200 } },
  senate_lda: { run: runLda, http: { minIntervalMs: 1100, headers: { Accept: 'application/json' } } },
  usaspending: { run: runUsaspending, http: { minIntervalMs: 400 } },
  austender: { run: runAustender, http: { minIntervalMs: 500 } },
  ted: { run: runTed, http: { minIntervalMs: 800 } },
  companies_house: { run: runCompaniesHouse, http: { minIntervalMs: 550 } },
  abn_lookup: { run: runAbn, http: { minIntervalMs: 300 } },
  worldbank: { run: runWorldBank, http: { minIntervalMs: 500 } },
  imf: {
    run: async () => {
      throw new PendingSourceError('No free machine-readable IMF lending-arrangement endpoint is reachable; IMF links arrive via Wikidata and OCHA FTS.');
    },
    http: { minIntervalMs: 1000 },
  },
  undata: {
    run: async () => {
      throw new PendingSourceError('UN Data exposes statistics, not entity-to-entity flows; UN system flows arrive via OCHA FTS and the World Bank.');
    },
    http: { minIntervalMs: 1000 },
  },
  iati: { run: runIati, http: { minIntervalMs: 600 } },
  ocha_fts: { run: runFts, http: { minIntervalMs: 600, timeoutMs: 120_000 } },
  ofac: { run: runOfac, http: { minIntervalMs: 300, timeoutMs: 120_000 } },
  eu_sanctions: { run: runEu, http: { minIntervalMs: 300, timeoutMs: 120_000 } },
  icij: { run: runIcij, http: { minIntervalMs: 1000, timeoutMs: 600_000 }, heavy: true },
  courtlistener: { run: runCourtListener, http: { minIntervalMs: 1000 } },
  propublica: { run: runPropublica, http: { minIntervalMs: 600 } },
  gdelt: { run: runGdelt, http: { minIntervalMs: 5500, retries: 2 } },
};
