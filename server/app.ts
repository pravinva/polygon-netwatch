import express, { type Request, type Response, type NextFunction } from 'express';
import { q } from './db.js';
import { SOURCES } from './catalog.js';
import { ADAPTERS } from './adapters/index.js';
import { runSource, recompute } from './ingest/runner.js';
import { INTERACTION_TYPES } from '../shared/interactionTypes.js';

const CATEGORIES = ['financial', 'tech', 'un', 'humanitarian', 'media'] as const;
const MAX_ENTITIES = 1000;
const PAGE_INTERACTIONS = 12000;
const MAX_INTERACTIONS = 50000;

export const app = express();
app.use(express.json({ limit: '1mb' }));

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

const cache = new Map<string, { at: number; data: unknown }>();
async function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.data as T;
  const data = await fn();
  cache.set(key, { at: Date.now(), data });
  return data;
}

const LIVE_URL = `case when p.link_status in ('dead','archived') and p.archived_url is not null then p.archived_url else p.record_url end`;

function intList(v: unknown): number[] {
  if (!v) return [];
  return String(v).split(',').map(Number).filter((n) => Number.isFinite(n));
}
function strList(v: unknown): string[] {
  if (!v) return [];
  return String(v).split(',').map((s) => s.trim()).filter(Boolean);
}

interface Scope {
  where: string[];
  params: unknown[];
}

/** Entity-scope filters shared by /entities and /graph. Column alias `e`. */
function entityScope(qs: Record<string, any>): Scope {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, v: unknown) => {
    params.push(v);
    where.push(sql.replace(/\$\?/g, `$${params.length}`));
  };
  const scope = qs.scope && qs.scope !== 'all' && qs.scope !== 'custom' ? String(qs.scope) : null;
  if (scope) add(`(e.classification = $? or $? = any(e.tags))`, scope);
  const classes = strList(qs.classification);
  if (classes.length) add(`e.classification = any($?::text[])`, classes);
  const countries = strList(qs.country);
  if (countries.length) add(`e.country = any($?::text[])`, countries);
  const forms = strList(qs.legal_form);
  if (forms.length) add(`e.legal_form_abbrev = any($?::text[])`, forms);
  const tags = strList(qs.tag);
  if (tags.length) add(`e.tags && $?::text[]`, tags);
  if (qs.q) add(`(e.name ilike $? or e.name_norm ilike $?)`, `%${String(qs.q).replace(/[%_]/g, '')}%`);
  if (qs.prefix) add(`e.name ilike $?`, `${String(qs.prefix).replace(/[%_]/g, '')}%`);
  if (qs.min_connectivity) add(`e.degree >= $?`, Number(qs.min_connectivity));
  if (qs.status) add(`e.status = $?`, String(qs.status));
  return { where, params };
}

function interactionFilters(qs: Record<string, any>, params: unknown[], alias = 'i'): string[] {
  const where: string[] = [];
  const add = (sql: string, v: unknown) => {
    params.push(v);
    where.push(sql.replace(/\$\?/g, `$${params.length}`));
  };
  const types = intList(qs.types ?? qs.type);
  if (types.length) add(`${alias}.type_id = any($?::smallint[])`, types);
  if (qs.from) add(`(${alias}.date is null or ${alias}.date >= $?::date)`, qs.from);
  if (qs.to) add(`(${alias}.date is null or ${alias}.date <= $?::date)`, qs.to);
  if (qs.min_confidence) add(`${alias}.confidence >= $?`, Number(qs.min_confidence));
  if (qs.exclude_media === '1') where.push(`not ${alias}.media_reported`);
  return where;
}

const ENTITY_COLS = `e.id, e.name, e.legal_form_abbrev as abbrev, e.legal_form_label as form_label, e.legal_form_source_url as form_url,
  e.structural_family as family, e.classification, e.tags, e.country, e.logo_url, e.logo_page_url, e.logo_license, e.status,
  e.degree, round(e.weighted_degree::numeric, 2)::float as wdeg, e.parent_entity_id as parent_id`;

const ENTITY_PROV = `left join lateral (select ${LIVE_URL} as record_url, p.source_id from provenance p
  where p.element_type = 'entity' and p.element_id = e.id and (p.link_status <> 'dead' or p.archived_url is not null) order by p.id limit 1) pv on true`;

/** Selects the vertex set for a chart request. */
async function selectEntityIds(qs: Record<string, any>): Promise<{ ids: number[]; scopeCount: number }> {
  const n = Math.min(MAX_ENTITIES, Math.max(3, Number(qs.n ?? MAX_ENTITIES)));
  const explicit = intList(qs.ids);
  if (explicit.length) {
    const rows = await q<{ id: number }>(`select id from drawable_entities where id = any($1::bigint[])`, [explicit.slice(0, MAX_ENTITIES)]);
    const ok = new Set(rows.map((r) => Number(r.id)));
    return { ids: explicit.filter((id) => ok.has(id)), scopeCount: ok.size };
  }
  const sc = entityScope(qs);
  if (qs.focus) {
    const focus = Number(qs.focus);
    const params: unknown[] = [focus];
    const filt = interactionFilters(qs, params);
    const fw = filt.length ? 'and ' + filt.join(' and ') : '';
    const degree2 = qs.degree === '2';
    const rows = await q<{ id: number }>(
      `with d1 as (select case when i.source_entity_id = $1 then i.target_entity_id else i.source_entity_id end as id from drawable_interactions i
                    where (i.source_entity_id = $1 or i.target_entity_id = $1) ${fw}),
            d2 as (select case when i.source_entity_id = d1.id then i.target_entity_id else i.source_entity_id end as id from drawable_interactions i join d1
                    on (i.source_entity_id = d1.id or i.target_entity_id = d1.id) where ${degree2 ? 'true' : 'false'} ${fw})
       select e.id from drawable_entities e where e.id in (select id from d1 union select id from d2) and e.id <> $1
       order by (e.id in (select id from d1)) desc, e.degree desc, e.id limit ${n - 1}`,
      params,
    );
    return { ids: [focus, ...rows.map((r) => Number(r.id))], scopeCount: rows.length + 1 };
  }
  const types = intList(qs.types);
  if (qs.rank === 'interaction' && types.length) {
    const params = [...sc.params];
    const filt = interactionFilters(qs, params);
    const ew = sc.where.length ? 'and ' + sc.where.join(' and ') : '';
    const rows = await q<{ id: number }>(
      `with x as (select source_entity_id as id, amount from drawable_interactions i where ${filt.join(' and ')}
                  union all select target_entity_id, amount from drawable_interactions i where ${filt.join(' and ')})
       select e.id from x join entities e on e.id = x.id where true ${ew}
       group by e.id order by count(*) desc, sum(coalesce(x.amount,0)) desc, e.id limit ${n}`,
      params,
    );
    return { ids: rows.map((r) => Number(r.id)), scopeCount: rows.length };
  }
  if (qs.country_scope) {
    const params: unknown[] = [String(qs.country_scope)];
    const domestic = qs.domestic === '1';
    const rows = await q<{ id: number }>(
      domestic
        ? `select e.id from drawable_entities e where e.country = $1 and exists (select 1 from interactions i join entities o on o.id =
             case when i.source_entity_id = e.id then i.target_entity_id else i.source_entity_id end
             where (i.source_entity_id = e.id or i.target_entity_id = e.id) and o.country = $1) order by e.degree desc, e.id limit ${n}`
        : `select e.id from drawable_entities e where e.country = $1 and e.degree > 0 order by e.degree desc, e.id limit ${Math.ceil(n * 0.7)}`,
      params,
    );
    let ids = rows.map((r) => Number(r.id));
    if (!domestic && ids.length) {
      const cross = await q<{ id: number }>(
        `select o.id from interactions i join entities o on o.id = case when i.source_entity_id = any($1::bigint[]) then i.target_entity_id else i.source_entity_id end
         where (i.source_entity_id = any($1::bigint[]) or i.target_entity_id = any($1::bigint[])) and o.country is distinct from $2
         group by o.id order by count(*) desc limit ${n - ids.length}`,
        [ids, String(qs.country_scope)],
      );
      ids = [...ids, ...cross.map((r) => Number(r.id))];
    }
    return { ids, scopeCount: ids.length };
  }
  const where = ['e.degree > 0', ...sc.where].join(' and ');
  const [rows, cnt] = await Promise.all([
    q<{ id: number }>(`select e.id from drawable_entities e where ${where} order by e.degree desc, e.weighted_degree desc, e.id limit ${n}`, sc.params),
    q<{ c: number }>(`select count(*)::int as c from drawable_entities e where ${where}`, sc.params),
  ]);
  return { ids: rows.map((r) => Number(r.id)), scopeCount: cnt[0]?.c ?? 0 };
}

async function interactionsAmong(ids: number[], qs: Record<string, any>, limit: number, offset: number) {
  const params: unknown[] = [ids];
  const filt = interactionFilters(qs, params);
  const domestic = !!qs.country_scope && qs.domestic === '1';
  if (domestic) {
    params.push(String(qs.country_scope));
    filt.push(`ea.country = $${params.length} and eb.country = $${params.length}`);
  }
  params.push(limit, offset);
  return q(
    `select i.id, i.source_entity_id as s, i.target_entity_id as t, i.type_id as type, i.amount, i.currency, to_char(i.date, 'YYYY-MM-DD') as date,
       i.confidence as conf, i.media_reported as media, i.source_id as src, pv.record_url as url
     from interactions i
     ${domestic ? `join entities ea on ea.id = i.source_entity_id join entities eb on eb.id = i.target_entity_id` : ''}
     join lateral (select ${LIVE_URL} as record_url from provenance p where p.element_type = 'interaction' and p.element_id = i.id
                   and (p.link_status <> 'dead' or p.archived_url is not null) order by p.id limit 1) pv on true
     where i.source_entity_id = any($1::bigint[]) and i.target_entity_id = any($1::bigint[]) ${filt.length ? 'and ' + filt.join(' and ') : ''}
     order by i.id limit $${params.length - 1} offset $${params.length}`,
    params,
  );
}

app.get('/api/health', wrap(async (_req, res) => {
  const [r] = await q(`select now() as now, (select count(*) from entities)::int as entities, (select count(*) from interactions)::int as interactions`);
  res.json({ ok: true, ...r });
}));

app.get('/api/types', (_req, res) => res.json(INTERACTION_TYPES));

app.get('/api/sources', wrap(async (_req, res) => {
  const rows = await q(
    `select s.*, case when s.status = 'ok' and s.last_fetched < now() - make_interval(mins => s.interval_minutes * 3) then 'delayed' else s.status end as live_status
     from sources s order by s.name`,
  );
  res.setHeader('Cache-Control', 's-maxage=15, stale-while-revalidate=30');
  res.json(rows);
}));

app.get('/api/sources/citations', wrap(async (_req, res) => {
  const rows = await cached('citations', 120_000, () =>
    q(`select source_id, count(*)::int as citations,
         count(distinct element_id) filter (where element_type = 'interaction')::int as interactions,
         count(distinct element_id) filter (where element_type in ('entity','attribute','logo'))::int as entities
       from provenance group by source_id`),
  );
  res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=300');
  res.json(rows);
}));

app.post('/api/sources/:id/refresh', wrap(async (req, res) => {
  const id = String(req.params.id);
  const def = SOURCES.find((s) => s.id === id);
  if (!def || !ADAPTERS[id]) return res.status(404).json({ error: 'unknown source' });
  if (ADAPTERS[id].heavy) return res.status(202).json({ status: 'scheduled', message: `${def.name} is a bulk source; it refreshes in the scheduled ingestion job (GitHub Actions), not inline.` });
  const [recent] = await q<{ recent: boolean }>(`select coalesce(last_fetched > now() - interval '2 minutes', false) as recent from sources where id = $1`, [id]);
  if (recent?.recent) return res.status(429).json({ error: 'refreshed less than 2 minutes ago' });
  const result = await runSource(id, 'incremental', 40_000);
  if (result.status === 'ok') await recompute();
  cache.clear();
  res.json(result);
}));

app.get('/api/entities', wrap(async (req, res) => {
  const sc = entityScope(req.query);
  const limit = Math.min(1000, Number(req.query.limit ?? 100));
  const offset = Number(req.query.offset ?? 0);
  const sort = req.query.sort === 'name' ? 'e.name asc' : 'e.degree desc, e.id';
  const where = sc.where.length ? 'where ' + sc.where.join(' and ') : '';
  const [rows, cnt] = await Promise.all([
    q(`select ${ENTITY_COLS}, pv.record_url, pv.source_id from drawable_entities e ${ENTITY_PROV} ${where} order by ${sort} limit ${limit} offset ${offset}`, sc.params),
    q<{ c: number }>(`select count(*)::int as c from drawable_entities e ${where}`, sc.params),
  ]);
  res.json({ total: cnt[0].c, rows });
}));

app.get('/api/entities/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const [e] = await q(`select ${ENTITY_COLS}, e.aliases, e.lei, e.wikidata_qid, e.registry_id, e.website, e.dissolved_on, e.first_seen, e.last_updated from drawable_entities e where e.id = $1`, [id]);
  if (!e) return res.status(404).json({ error: 'not found or has no live source' });
  const [prov, inter, parent] = await Promise.all([
    q(`select p.element_type, p.field, ${LIVE_URL} as url, p.record_url, p.link_status, p.license, p.retrieved_at, p.source_id, s.name as source_name
       from provenance p join sources s on s.id = p.source_id where p.element_id = $1 and p.element_type in ('entity','attribute','logo') order by p.element_type, p.field, p.id`, [id]),
    q(`select i.id, i.type_id as type, i.amount, i.currency, to_char(i.date,'YYYY-MM-DD') as date, i.description, i.confidence as conf, i.media_reported as media,
         i.source_id as src, s.name as source_name, pv.record_url as url,
         case when i.source_entity_id = $1 then 'out' else 'in' end as direction, o.id as other_id, o.name as other_name
       from drawable_interactions i join sources s on s.id = i.source_id
       join entities o on o.id = case when i.source_entity_id = $1 then i.target_entity_id else i.source_entity_id end
       join lateral (select ${LIVE_URL} as record_url from provenance p where p.element_type='interaction' and p.element_id=i.id order by p.id limit 1) pv on true
       where i.source_entity_id = $1 or i.target_entity_id = $1 order by i.date desc nulls last, i.id desc limit 500`, [id]),
    e.parent_id ? q(`select id, name from entities where id = $1`, [e.parent_id]) : Promise.resolve([]),
  ]);
  res.json({ ...e, parent: parent[0] ?? null, provenance: prov, interactions: inter });
}));

app.get('/api/interactions', wrap(async (req, res) => {
  const params: unknown[] = [];
  const where = interactionFilters(req.query, params);
  const add = (sql: string, v: unknown) => {
    params.push(v);
    where.push(sql.replace(/\$\?/g, `$${params.length}`));
  };
  if (req.query.entity) add(`(i.source_entity_id = $? or i.target_entity_id = $?)`, Number(req.query.entity));
  if (req.query.classification) add(`(a.classification = $? or b.classification = $?)`, String(req.query.classification));
  if (req.query.country) add(`(a.country = $? or b.country = $?)`, String(req.query.country));
  const limit = Math.min(1000, Number(req.query.limit ?? 100));
  const rows = await q(
    `select i.id, i.source_entity_id as s, a.name as s_name, i.target_entity_id as t, b.name as t_name, i.type_id as type, i.amount, i.currency,
       to_char(i.date,'YYYY-MM-DD') as date, i.description, i.confidence as conf, i.media_reported as media, i.source_id as src, src.name as source_name, pv.record_url as url
     from drawable_interactions i join entities a on a.id = i.source_entity_id join entities b on b.id = i.target_entity_id join sources src on src.id = i.source_id
     join lateral (select ${LIVE_URL} as record_url from provenance p where p.element_type='interaction' and p.element_id=i.id order by p.id limit 1) pv on true
     ${where.length ? 'where ' + where.join(' and ') : ''} order by i.date desc nulls last, i.id desc limit ${limit}`,
    params,
  );
  res.json(rows);
}));

app.get('/api/interactions/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  const [i] = await q(
    `select i.*, to_char(i.date,'YYYY-MM-DD') as date, a.name as s_name, b.name as t_name, s.name as source_name from drawable_interactions i
     join entities a on a.id = i.source_entity_id join entities b on b.id = i.target_entity_id join sources s on s.id = i.source_id where i.id = $1`,
    [id],
  );
  if (!i) return res.status(404).json({ error: 'not found or has no live source' });
  const prov = await q(`select p.field, ${LIVE_URL} as url, p.link_status, p.license, p.retrieved_at, s.name as source_name from provenance p join sources s on s.id = p.source_id
    where p.element_type='interaction' and p.element_id=$1`, [id]);
  res.json({ ...i, provenance: prov });
}));

app.get('/api/provenance', wrap(async (req, res) => {
  const rows = await q(
    `select p.*, ${LIVE_URL} as url, s.name as source_name from provenance p join sources s on s.id = p.source_id
     where p.element_type = $1 and p.element_id = $2 order by p.field, p.id`,
    [String(req.query.element_type ?? 'entity'), Number(req.query.element_id)],
  );
  res.json(rows);
}));

/** Every unique source URL behind a set of displayed entities and interactions (for the "Sources for this chart" drawer). */
app.post('/api/provenance/bulk', wrap(async (req, res) => {
  const entityIds: number[] = (req.body?.entity_ids ?? []).slice(0, MAX_ENTITIES).map(Number);
  const interactionIds: number[] = (req.body?.interaction_ids ?? []).slice(0, MAX_INTERACTIONS).map(Number);
  const rows = await q(
    `select distinct on (url) url, p.element_type, p.field, p.source_id, s.name as source_name, p.license, p.link_status
     from (select p.*, ${LIVE_URL} as url from provenance p
           where (p.element_type in ('entity','attribute','logo') and p.element_id = any($1::bigint[]))
              or (p.element_type = 'interaction' and p.element_id = any($2::bigint[]))) p
     join sources s on s.id = p.source_id order by url limit 60000`,
    [entityIds, interactionIds],
  );
  res.json(rows);
}));

app.get('/api/graph', wrap(async (req, res) => {
  const qs = req.query as Record<string, any>;
  const offset = Number(qs.offset ?? 0);
  const { ids, scopeCount } = await selectEntityIds(qs);
  if (offset > 0) {
    const inter = await interactionsAmong(ids, qs, PAGE_INTERACTIONS, offset);
    return res.json({ interactions: inter, next_offset: inter.length === PAGE_INTERACTIONS && offset + PAGE_INTERACTIONS < MAX_INTERACTIONS ? offset + PAGE_INTERACTIONS : null });
  }
  const order = new Map(ids.map((id, i) => [id, i]));
  const [ents, inter, totals] = await Promise.all([
    ids.length ? q(`select ${ENTITY_COLS}, pv.record_url, pv.source_id from drawable_entities e ${ENTITY_PROV} where e.id = any($1::bigint[])`, [ids]) : Promise.resolve([]),
    ids.length ? interactionsAmong(ids, qs, PAGE_INTERACTIONS, 0) : Promise.resolve([]),
    cached(`totals:${qs.scope ?? 'all'}:${qs.classification ?? ''}:${qs.country ?? ''}:${qs.types ?? ''}`, 60_000, async () => {
      const sc = entityScope(qs);
      const params = [...sc.params];
      const filt = interactionFilters(qs, params);
      const ew = sc.where.length ? sc.where.join(' and ') : 'true';
      const [r] = await q<{ interactions: number }>(
        `with scope as (select e.id from drawable_entities e where ${ew})
         select count(*)::int as interactions from drawable_interactions i
         where i.source_entity_id in (select id from scope) and i.target_entity_id in (select id from scope) ${filt.length ? 'and ' + filt.join(' and ') : ''}`,
        params,
      );
      return r;
    }),
  ]);
  const entities = (ents as any[]).filter((e) => e.record_url).sort((a, b) => (order.get(Number(a.id)) ?? 0) - (order.get(Number(b.id)) ?? 0));
  const proto = req.get('x-forwarded-proto')?.split(',')[0]?.trim() || req.protocol;
  const base = `${proto}://${req.get('host')}`;
  res.json({
    entities,
    interactions: inter,
    next_offset: inter.length === PAGE_INTERACTIONS ? PAGE_INTERACTIONS : null,
    totals: { entities_in_scope: scopeCount, interactions_in_scope: totals.interactions },
    query_url: `${base}${req.originalUrl}`,
    generated_at: new Date().toISOString(),
  });
}));

app.get('/api/countries', wrap(async (_req, res) => {
  const rows = await cached('countries', 120_000, () =>
    q(`with e as (select id, country from drawable_entities where country is not null and degree > 0)
       select e.country, count(distinct e.id)::int as entities,
         (select count(*)::int from interactions i join entities a on a.id = i.source_entity_id join entities b on b.id = i.target_entity_id
            where (a.country = e.country or b.country = e.country)) as interactions,
         (select count(*)::int from interactions i join entities a on a.id = i.source_entity_id join entities b on b.id = i.target_entity_id
            where a.country = e.country and b.country = e.country) as domestic
       from e group by e.country order by entities desc`),
  );
  res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=300');
  res.json(rows);
}));

app.get('/api/coverage', wrap(async (_req, res) => {
  const data = await cached('coverage', 60_000, async () => {
    const out: Record<string, unknown> = {};
    for (const cat of ['all', ...CATEGORIES]) {
      const cond = cat === 'all' ? 'true' : `(e.classification = '${cat}' or '${cat}' = any(e.tags))`;
      const [r] = await q(
        `with scope as (select e.id from drawable_entities e where ${cond})
         select (select count(*)::int from scope) as entities,
                (select count(*)::int from interactions i where i.source_entity_id in (select id from scope) or i.target_entity_id in (select id from scope)) as interactions,
                (select coalesce(array_agg(distinct i.source_id), '{}') from interactions i where i.source_entity_id in (select id from scope) or i.target_entity_id in (select id from scope)) as contributing,
                (select max(created_at) from interactions i where i.source_entity_id in (select id from scope)) as last_insert`,
      );
      out[cat] = r;
    }
    const srcs = await q(`select id, name, status, last_fetched, estimated_universe from sources where id <> 'polygon_netwatch'`);
    return { categories: out, sources: srcs };
  });
  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=120');
  res.json(data);
}));

app.get('/api/events', wrap(async (req, res) => {
  const limit = Math.min(200, Number(req.query.limit ?? 50));
  res.json(await q(`select * from change_events order by id desc limit $1`, [limit]));
}));

app.get('/api/links/dead', wrap(async (_req, res) => {
  res.json(await q(`select distinct on (split_part(record_url,'#',1)) record_url, archived_url, link_status, last_link_check, source_id
    from provenance where link_status in ('dead','archived') order by split_part(record_url,'#',1), last_link_check desc limit 500`));
}));

const MINING_NAMES = ['glencore', 'trafigura', 'vitol', 'mercuria', 'gunvor', 'caterpillar', 'komatsu', 'epiroc', 'sandvik', 'liebherr', 'metso',
  'flsmidth', 'norges bank investment management', 'public investment fund', 'mubadala', 'temasek', 'china investment corporation',
  'international energy agency', 'international seabed authority', 'london metal exchange', 'international finance corporation', 'oecd',
  'bhp', 'rio tinto', 'vale', 'anglo american', 'freeport mcmoran', 'albemarle', 'sqm', 'codelco', 'zijin mining', 'cmoc', 'tianqi lithium',
  'ganfeng lithium', 'norilsk nickel', 'newmont', 'barrick', 'umicore', 'boliden', 'south32', 'lynas', 'mp materials', 'pilbara minerals', 'fortescue'];

app.get('/api/presets/mining', wrap(async (_req, res) => {
  const rows = await q(
    `select ${ENTITY_COLS} from drawable_entities e where e.degree > 0 and (
       'mining' = any(e.tags) or e.name_norm = any($1::text[]) or e.legal_form_abbrev = 'SWF'
       or e.name ~* '(mining|minerals|metals|smelt|refin(ery|ing)|lithium|cobalt|nickel|copper|rare earth|iron ore|alumin|zinc|platinum|uranium|graphite|manganese)')
     order by ('mining' = any(e.tags) or e.name_norm = any($1::text[])) desc, e.degree desc limit 120`,
    [MINING_NAMES],
  );
  res.json({
    name: 'Mining & critical minerals supply chain',
    description: 'Miners, commodity traders, smelters/refiners, state-owned resource companies, mining-equipment makers, sovereign funds, resource regulators and relevant IGOs, selected from Wikidata industry "mining" (Q44497), the mining-company class (Q2990216), sovereign-wealth-fund legal forms, and a named list of traders/equipment makers/IGOs. Editable starting point.',
    entities: rows,
  });
}));

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error(err);
  res.status(500).json({ error: err.message });
});

export default app;
