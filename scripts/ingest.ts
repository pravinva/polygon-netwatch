/**
 * Ingestion CLI (run by GitHub Actions on a schedule, or locally).
 *   npm run ingest -- --due                      run every source whose interval has elapsed
 *   npm run ingest -- --sources=wikidata,gleif --mode=seed --budget=40
 *   npm run ingest -- --migrate                  apply schema + sync source catalogue
 *   npm run ingest -- --linkcheck=500
 */
import { closePool } from '../server/db.js';
import { migrate, runSource, recompute, linkCheck, dueSources, syncCatalog, type RunResult } from '../server/ingest/runner.js';
import { SOURCES } from '../server/catalog.js';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? 'true'];
  }),
);

async function main() {
  if (args.migrate) {
    await migrate(new URL('../supabase/migrations/', import.meta.url).pathname);
    console.log('migrated + catalogue synced');
  } else {
    await syncCatalog();
  }
  const mode = (args.mode as 'seed' | 'incremental') ?? 'incremental';
  const budgetMin = Number(args.budget ?? 20);
  let ids: string[] = [];
  if (args.sources) ids = args.sources === 'all' ? SOURCES.map((s) => s.id).filter((s) => s !== 'polygon_netwatch') : args.sources.split(',');
  else if (args.due) ids = await dueSources();
  const results: RunResult[] = [];
  for (const id of ids) {
    console.log(`\n▶ ${id} (${mode}, budget ${budgetMin} min)`);
    const r = await runSource(id, mode, budgetMin * 60_000);
    console.log(`  ${r.status} in ${(r.ms / 1000).toFixed(0)}s ${r.stats ? JSON.stringify(r.stats) : ''} ${r.message ?? ''}`);
    results.push(r);
  }
  if (ids.length || args.recompute) {
    await recompute();
    console.log('connectivity recomputed');
  }
  if (args.linkcheck) {
    const lc = await linkCheck(Number(args.linkcheck) || 300);
    console.log(`link check: ${JSON.stringify(lc)}`);
  }
  if (results.length) {
    console.log('\nINGESTION REPORT');
    console.log('source'.padEnd(18), 'status'.padEnd(10), 'entities+'.padEnd(10), 'interactions+'.padEnd(14), 'note');
    for (const r of results)
      console.log(r.source.padEnd(18), r.status.padEnd(10), String(r.stats?.entitiesInserted ?? '-').padEnd(10), String(r.stats?.interactionsInserted ?? '-').padEnd(14), (r.message ?? '').slice(0, 90));
  }
  await closePool();
  if (results.some((r) => r.status === 'failed') && args.strict) process.exit(1);
}

main().catch(async (e) => {
  console.error(e);
  await closePool();
  process.exit(1);
});
