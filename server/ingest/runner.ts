import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { q } from '../db.js';
import { SOURCES, SOURCE_BY_ID } from '../catalog.js';
import { ADAPTERS, PendingSourceError } from '../adapters/index.js';
import { Ingestor, type RunStats } from './core.js';
import { validateSource } from '../../shared/policy.js';
import { INTERACTION_TYPES } from '../../shared/interactionTypes.js';

export interface RunResult {
  source: string;
  status: 'ok' | 'failed' | 'needs_key' | 'blocked' | 'pending';
  stats?: RunStats;
  message?: string;
  ms: number;
}

export async function migrate(dir: string): Promise<void> {
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    await q(readFileSync(join(dir, f), 'utf8'));
  }
  await syncCatalog();
}

/** Upserts the source catalogue and interaction types; any source failing the free/no-forum policy is stored as blocked. */
export async function syncCatalog(): Promise<void> {
  for (const s of SOURCES) {
    const rejection = validateSource(s);
    await q(
      `insert into sources (id, name, base_url, license, license_url, terms_url, update_frequency, interval_minutes, requires_key, key_env, requires_payment, is_free_verified, estimated_universe, notes, status, error_log)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, case when $15::text is not null then 'blocked' else 'pending' end, $15)
       on conflict (id) do update set name=excluded.name, base_url=excluded.base_url, license=excluded.license, license_url=excluded.license_url,
         terms_url=excluded.terms_url, update_frequency=excluded.update_frequency, interval_minutes=excluded.interval_minutes, requires_key=excluded.requires_key,
         key_env=excluded.key_env, requires_payment=excluded.requires_payment, is_free_verified=excluded.is_free_verified,
         estimated_universe=excluded.estimated_universe, notes=excluded.notes,
         status = case when $15::text is not null then 'blocked' else sources.status end`,
      [s.id, s.name, s.base_url, s.license, s.license_url, s.terms_url, s.update_frequency, s.interval_minutes, s.requires_key, s.key_env ?? null,
        s.requires_payment, !s.requires_payment, s.estimated_universe, s.notes ?? null, rejection],
    );
  }
  for (const t of INTERACTION_TYPES) {
    await q(
      `insert into interaction_types (id, slug, name, color_name, hex, hue_deg, dash_pattern, definition_url) values ($1,$2,$3,$4,$5,$6,$7,$8)
       on conflict (id) do update set slug=excluded.slug, name=excluded.name, color_name=excluded.color_name, hex=excluded.hex, hue_deg=excluded.hue_deg,
         dash_pattern=excluded.dash_pattern, definition_url=excluded.definition_url`,
      [t.id, t.slug, t.name, t.colorName, t.hex, t.hueDeg, t.dash.join(','), t.definitionUrl],
    );
  }
}

export async function runSource(id: string, mode: 'seed' | 'incremental', budgetMs: number, log?: (m: string) => void): Promise<RunResult> {
  const t0 = Date.now();
  const def = SOURCE_BY_ID[id];
  const adapter = ADAPTERS[id];
  if (!def || !adapter) return { source: id, status: 'failed', message: 'unknown source', ms: 0 };
  const rejection = validateSource(def);
  if (rejection) {
    await q(`update sources set status='blocked', error_log=$2 where id=$1`, [id, rejection]);
    return { source: id, status: 'blocked', message: rejection, ms: 0 };
  }
  if (def.requires_key && def.key_env && !process.env[def.key_env]) {
    const msg = `Missing free API key: create secret ${def.key_env}`;
    await q(`update sources set status='needs_key', error_log=$2 where id=$1`, [id, msg]);
    return { source: id, status: 'needs_key', message: msg, ms: 0 };
  }
  const [run] = await q<{ id: number }>(`insert into ingest_runs (source_id, status) values ($1, 'running') returning id`, [id]);
  const ing = new Ingestor(id, adapter.http, mode, budgetMs, log);
  try {
    await adapter.run(ing);
    await ing.flush();
    await q(
      `update sources set status='ok', last_fetched=now(), error_log=null,
         records_ingested = (select count(*) from interactions where source_id=$1) + (select count(distinct element_id) from provenance where source_id=$1 and element_type='entity')
       where id=$1`,
      [id],
    );
    await q(`update ingest_runs set finished_at=now(), status='ok', entities_upserted=$2, interactions_upserted=$3, message=$4 where id=$1`, [
      run.id, ing.stats.entitiesUpserted, ing.stats.interactionsUpserted, `inserted ${ing.stats.entitiesInserted} entities / ${ing.stats.interactionsInserted} interactions; rejected ${ing.stats.rejected}`,
    ]);
    await q(`insert into change_events (kind, source_id, source_name, summary, record_url, count, classification) values ('source_status',$1,$2,$3,$4,$5,'{}')`, [
      id, def.name, `${def.name} refreshed: ${ing.stats.interactionsInserted} new interactions, ${ing.stats.entitiesInserted} new entities`, def.base_url, ing.stats.interactionsInserted,
    ]);
    return { source: id, status: 'ok', stats: ing.stats, ms: Date.now() - t0 };
  } catch (e) {
    const msg = (e as Error).message.slice(0, 1000);
    try {
      await ing.flush();
    } catch {
      /* keep partial progress best-effort */
    }
    const pending = e instanceof PendingSourceError;
    await q(`update sources set status=$2, last_fetched=now(), error_log=$3 where id=$1`, [id, pending ? 'pending' : 'failed', msg]);
    await q(`update ingest_runs set finished_at=now(), status=$2, message=$3 where id=$1`, [run.id, pending ? 'pending' : 'failed', msg]);
    return { source: id, status: pending ? 'pending' : 'failed', stats: ing.stats, message: msg, ms: Date.now() - t0 };
  }
}

/** Degree, weighted degree, and category tags for counterparties (UN funding partners, humanitarian donors, media owners). */
export async function recompute(): Promise<void> {
  await q(`update entities set degree = 0, weighted_degree = 0 where degree <> 0 or weighted_degree <> 0`);
  await q(`
    with s as (
      select source_entity_id as eid, 1 + coalesce(ln(1 + greatest(amount,0) / 1e6), 0) as w from drawable_interactions
      union all
      select target_entity_id, 1 + coalesce(ln(1 + greatest(amount,0) / 1e6), 0) from drawable_interactions
    ), d as (select eid, count(*) as deg, sum(w) as wdeg from s group by eid)
    update entities e set degree = d.deg, weighted_degree = d.wdeg from d where e.id = d.eid`);
  for (const cat of ['un', 'humanitarian', 'media']) {
    await q(
      `update entities e set tags = array_append(e.tags, $1)
       where not ($1 = any(e.tags)) and e.classification <> $1 and exists (
         select 1 from interactions i join entities o on o.id = case when i.source_entity_id = e.id then i.target_entity_id else i.source_entity_id end
         where (i.source_entity_id = e.id or i.target_entity_id = e.id) and o.classification = $1
           and ($1 <> 'humanitarian' or i.type_id in (14, 9)) and ($1 <> 'media' or i.type_id in (7, 3, 4, 6, 11, 17)))`,
      [cat],
    );
  }
  await q(`delete from change_events where created_at < now() - interval '14 days'`);
}

/** HEAD-checks record URLs; dead links fall back to a Wayback Machine snapshot or are flagged dead (and stop being drawable). */
export async function linkCheck(limit = 300, budgetMs = 120_000): Promise<{ checked: number; dead: number; archived: number }> {
  const deadline = Date.now() + budgetMs;
  const rows = await q<{ record_url: string }>(
    `select record_url from (select distinct on (split_part(record_url, '#', 1)) record_url, last_link_check from provenance
       order by split_part(record_url, '#', 1), last_link_check nulls first) x order by last_link_check nulls first limit $1`,
    [limit],
  );
  let dead = 0, archived = 0, checked = 0;
  const queue = [...rows];
  const worker = async () => {
    while (queue.length && Date.now() < deadline) {
      const { record_url } = queue.shift()!;
      const base = record_url.split('#')[0];
      let status: 'ok' | 'dead' | 'unknown' = 'unknown';
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 15_000);
        let res = await fetch(base, { method: 'HEAD', redirect: 'follow', signal: ctrl.signal, headers: { 'User-Agent': 'polygon-netwatch-linkcheck/1.0 (pravin.varma@databricks.com)' } });
        if (res.status === 405 || res.status === 501) res = await fetch(base, { method: 'GET', redirect: 'follow', signal: ctrl.signal, headers: { Range: 'bytes=0-0', 'User-Agent': 'polygon-netwatch-linkcheck/1.0' } });
        clearTimeout(t);
        status = res.status === 404 || res.status === 410 ? 'dead' : 'ok';
      } catch {
        status = 'unknown';
      }
      checked++;
      if (status === 'unknown') {
        await q(`update provenance set last_link_check = now() where split_part(record_url,'#',1) = $1`, [base]);
        continue;
      }
      if (status === 'ok') {
        await q(`update provenance set link_status='ok', last_link_check=now() where split_part(record_url,'#',1) = $1`, [base]);
        continue;
      }
      let snap: string | null = null;
      try {
        const wb = await (await fetch(`https://archive.org/wayback/available?url=${encodeURIComponent(base)}`)).json();
        snap = wb?.archived_snapshots?.closest?.url ?? null;
      } catch {
        snap = null;
      }
      if (snap) archived++;
      else dead++;
      await q(`update provenance set link_status=$2, archived_url=$3, last_link_check=now() where split_part(record_url,'#',1) = $1`, [base, snap ? 'archived' : 'dead', snap]);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return { checked, dead, archived };
}

export async function dueSources(): Promise<string[]> {
  const rows = await q<{ id: string }>(
    `select id from sources where status not in ('blocked') and (last_fetched is null or last_fetched < now() - make_interval(mins => interval_minutes)) order by last_fetched nulls first`,
  );
  return rows.map((r) => r.id).filter((id) => ADAPTERS[id] && id !== 'polygon_netwatch');
}
