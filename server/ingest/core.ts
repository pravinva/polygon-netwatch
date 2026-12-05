import { q } from '../db.js';
import { matchLegalForm, classify, type Classification, type StructuralFamily } from '../../shared/legalForms.js';
import { TYPE_BY_SLUG } from '../../shared/interactionTypes.js';
import { isBlockedUrl } from '../../shared/policy.js';
import { normName } from './normalize.js';
import { HttpClient, type HttpOptions } from './http.js';
import { SOURCE_BY_ID } from '../catalog.js';

export interface Prov {
  url: string;
  field?: string;
  license?: string;
}

export interface EntityIn {
  extKey: string;
  name: string;
  aliases?: string[];
  /** Free-text hints (legal form label, instance-of labels, industry) used for abbreviation + classification. */
  formHints?: (string | null | undefined)[];
  legalFormCode?: string | null;
  legalFormLabel?: string | null;
  legalFormAbbrev?: string | null;
  legalFormSourceUrl?: string | null;
  family?: StructuralFamily;
  classification?: Classification;
  classHints?: (string | null | undefined)[];
  tags?: string[];
  country?: string | null;
  wikidataQid?: string | null;
  lei?: string | null;
  registryId?: string | null;
  logoUrl?: string | null;
  logoPageUrl?: string | null;
  logoLicense?: string | null;
  website?: string | null;
  status?: 'active' | 'dissolved';
  dissolvedOn?: string | null;
  matchByName?: boolean;
  prov: Prov[];
}

export interface InteractionIn {
  extKey: string;
  source: string; // entity extKey
  target: string; // entity extKey
  type: string; // interaction type slug
  amount?: number | null;
  currency?: string | null;
  date?: string | null;
  description?: string | null;
  confidence?: number;
  mediaReported?: boolean;
  prov: Prov[];
}

export interface RunStats {
  entitiesUpserted: number;
  entitiesInserted: number;
  interactionsUpserted: number;
  interactionsInserted: number;
  rejected: number;
}

const CHUNK = 500;

export class Ingestor {
  readonly http: HttpClient;
  readonly stats: RunStats = { entitiesUpserted: 0, entitiesInserted: 0, interactionsUpserted: 0, interactionsInserted: 0, rejected: 0 };
  private entities = new Map<string, EntityIn>();
  private interactions = new Map<string, InteractionIn>();
  private parents: [string, string][] = [];
  /** extKey -> entity id, for everything written in this run. */
  readonly ids = new Map<string, number>();
  private deadline: number;
  readonly sourceName: string;

  constructor(
    readonly sourceId: string,
    httpOpts: HttpOptions,
    readonly mode: 'seed' | 'incremental',
    budgetMs: number,
    readonly log: (m: string) => void = (m) => console.log(`[${sourceId}] ${m}`),
  ) {
    this.http = new HttpClient(httpOpts);
    this.deadline = Date.now() + budgetMs;
    this.http.deadline = this.deadline + 30_000;
    this.sourceName = SOURCE_BY_ID[sourceId]?.name ?? sourceId;
  }

  timeLeft(): number {
    return this.deadline - Date.now();
  }
  outOfTime(): boolean {
    return this.timeLeft() <= 0;
  }

  private validProv(prov: Prov[]): Prov[] {
    return prov.filter((p) => p.url && /^https?:\/\//.test(p.url) && !isBlockedUrl(p.url));
  }

  entity(e: EntityIn): string | null {
    const prov = this.validProv(e.prov);
    if (!prov.length || !e.name?.trim()) {
      this.stats.rejected++;
      return null; // no source, no draw
    }
    const prev = this.entities.get(e.extKey);
    if (prev) {
      prev.prov.push(...prov);
      prev.tags = [...new Set([...(prev.tags ?? []), ...(e.tags ?? [])])];
      return e.extKey;
    }
    this.entities.set(e.extKey, { ...e, name: e.name.trim().slice(0, 300), prov });
    return e.extKey;
  }

  interaction(i: InteractionIn): boolean {
    const prov = this.validProv(i.prov);
    if (!prov.length || i.source === i.target || !TYPE_BY_SLUG[i.type]) {
      this.stats.rejected++;
      return false;
    }
    this.interactions.set(i.extKey, { ...i, prov });
    return true;
  }

  setParent(child: string, parent: string) {
    this.parents.push([child, parent]);
  }

  pending(): number {
    return this.entities.size + this.interactions.size;
  }

  async maybeFlush(threshold = 2000) {
    if (this.pending() >= threshold) await this.flush();
  }

  async flush(): Promise<void> {
    await this.flushEntities();
    await this.flushInteractions();
    await this.flushParents();
  }

  private prepEntity(e: EntityIn) {
    const rule = matchLegalForm(e.legalFormLabel, ...(e.formHints ?? []), e.name);
    const cls = e.classification ?? classify(...(e.classHints ?? []), ...(e.formHints ?? []), e.legalFormLabel);
    return {
      ext_key: e.extKey,
      name: e.name,
      name_norm: normName(e.name),
      aliases: (e.aliases ?? []).filter(Boolean).slice(0, 20),
      legal_form_code: e.legalFormCode ?? null,
      legal_form_label: e.legalFormLabel ?? rule.label,
      legal_form_abbrev: e.legalFormAbbrev ?? rule.abbrev,
      legal_form_source_url: e.legalFormSourceUrl ?? rule.definitionUrl,
      structural_family: e.family ?? rule.family,
      classification: cls,
      tags: e.tags ?? [],
      country: e.country ?? null,
      wikidata_qid: e.wikidataQid ?? null,
      lei: e.lei ?? null,
      registry_id: e.registryId ?? null,
      logo_url: e.logoUrl ?? null,
      logo_page_url: e.logoPageUrl ?? null,
      logo_license: e.logoLicense ?? null,
      website: e.website ?? null,
      status: e.status ?? 'active',
      dissolved_on: e.dissolvedOn ?? null,
      match_by_name: !!e.matchByName,
    };
  }

  private async flushEntities() {
    const all = [...this.entities.values()];
    this.entities.clear();
    for (let i = 0; i < all.length; i += CHUNK) {
      const chunk = all.slice(i, i + CHUNK);
      const rows = chunk.map((e, idx) => ({ idx, ...this.prepEntity(e) }));
      const json = JSON.stringify(rows);
      const matched = await q<{ idx: number; id: number | null }>(
        `with x as (select * from jsonb_to_recordset($1::jsonb) as x(idx int, ext_key text, lei text, wikidata_qid text, name_norm text, country text, match_by_name bool))
         select x.idx, coalesce(
           (select id from entities e where e.ext_key = x.ext_key),
           (select id from entities e where x.lei is not null and e.lei = x.lei order by id limit 1),
           (select id from entities e where x.wikidata_qid is not null and e.wikidata_qid = x.wikidata_qid order by id limit 1),
           (select id from entities e where x.match_by_name and length(x.name_norm) > 3 and e.name_norm = x.name_norm
              and (x.country is null or e.country is null or e.country = x.country) order by degree desc, id limit 1)
         ) as id from x`,
        [json],
      );
      const idByIdx = new Map(matched.map((m) => [m.idx, m.id]));
      const toInsert = rows.filter((r) => !idByIdx.get(r.idx));
      const toUpdate = rows.filter((r) => idByIdx.get(r.idx)).map((r) => ({ ...r, id: idByIdx.get(r.idx) }));

      if (toInsert.length) {
        const ins = await q<{ id: number; ext_key: string; inserted: boolean }>(
          `insert into entities (ext_key, name, name_norm, aliases, legal_form_code, legal_form_label, legal_form_abbrev, legal_form_source_url,
             structural_family, classification, tags, country, wikidata_qid, lei, registry_id, logo_url, logo_page_url, logo_license, website, status, dissolved_on)
           select ext_key, name, name_norm, coalesce(aliases,'{}'), legal_form_code, legal_form_label, legal_form_abbrev, legal_form_source_url,
             structural_family, classification, coalesce(tags,'{}'), country, wikidata_qid, lei, registry_id, logo_url, logo_page_url, logo_license, website, status, dissolved_on
           from jsonb_to_recordset($1::jsonb) as x(ext_key text, name text, name_norm text, aliases text[], legal_form_code text, legal_form_label text,
             legal_form_abbrev text, legal_form_source_url text, structural_family text, classification text, tags text[], country text, wikidata_qid text,
             lei text, registry_id text, logo_url text, logo_page_url text, logo_license text, website text, status text, dissolved_on date)
           on conflict (ext_key) do update set last_updated = now()
           returning id, ext_key, (xmax = 0) as inserted`,
          [JSON.stringify(toInsert)],
        );
        for (const r of ins) {
          this.ids.set(r.ext_key, Number(r.id));
          if (r.inserted) this.stats.entitiesInserted++;
        }
        const newOnes = ins.filter((r) => r.inserted);
        if (newOnes.length) {
          const byKey = new Map(chunk.map((e) => [e.extKey, e]));
          await this.emit('entity', newOnes.map((r) => ({ id: Number(r.id), e: byKey.get(r.ext_key)! })));
        }
      }
      if (toUpdate.length) {
        const dissolvedBefore = await q<{ id: number }>(`select id from entities where id = any($1::bigint[]) and status = 'dissolved'`, [toUpdate.map((r) => r.id)]);
        await q(
          `update entities e set
             aliases = (select array(select distinct unnest(e.aliases || coalesce(x.aliases,'{}'))) ),
             legal_form_code = coalesce(e.legal_form_code, x.legal_form_code),
             legal_form_label = case when e.legal_form_abbrev = 'ORG' then x.legal_form_label else e.legal_form_label end,
             legal_form_abbrev = case when e.legal_form_abbrev = 'ORG' then x.legal_form_abbrev else e.legal_form_abbrev end,
             legal_form_source_url = case when e.legal_form_abbrev = 'ORG' then x.legal_form_source_url else e.legal_form_source_url end,
             structural_family = case when e.structural_family = 'other' then x.structural_family else e.structural_family end,
             classification = case when e.classification = 'other' then x.classification else e.classification end,
             tags = (select array(select distinct unnest(e.tags || coalesce(x.tags,'{}')))),
             country = coalesce(e.country, x.country),
             wikidata_qid = coalesce(e.wikidata_qid, x.wikidata_qid),
             lei = coalesce(e.lei, x.lei),
             registry_id = coalesce(e.registry_id, x.registry_id),
             logo_url = coalesce(e.logo_url, x.logo_url),
             logo_page_url = coalesce(e.logo_page_url, x.logo_page_url),
             logo_license = coalesce(e.logo_license, x.logo_license),
             website = coalesce(e.website, x.website),
             status = case when x.status = 'dissolved' then 'dissolved' else e.status end,
             dissolved_on = coalesce(e.dissolved_on, x.dissolved_on),
             last_updated = now()
           from jsonb_to_recordset($1::jsonb) as x(id bigint, aliases text[], legal_form_code text, legal_form_label text, legal_form_abbrev text,
             legal_form_source_url text, structural_family text, classification text, tags text[], country text, wikidata_qid text, lei text,
             registry_id text, logo_url text, logo_page_url text, logo_license text, website text, status text, dissolved_on date)
           where e.id = x.id`,
          [JSON.stringify(toUpdate)],
        );
        const wasDissolved = new Set(dissolvedBefore.map((d) => Number(d.id)));
        const newlyDissolved = toUpdate.filter((r) => r.status === 'dissolved' && !wasDissolved.has(Number(r.id)));
        if (newlyDissolved.length) {
          const byKey = new Map(chunk.map((e) => [e.extKey, e]));
          await this.emit('dissolution', newlyDissolved.map((r) => ({ id: Number(r.id), e: byKey.get(r.ext_key)! })));
        }
        for (const r of toUpdate) this.ids.set(r.ext_key, Number(r.id));
      }
      this.stats.entitiesUpserted += rows.length;

      // provenance: existence + attributes + logo
      const provRows: { element_type: string; element_id: number; field: string; record_url: string; license: string | null }[] = [];
      for (const e of chunk) {
        const id = this.ids.get(e.extKey);
        if (!id) continue;
        for (const p of e.prov) {
          if (!p.field || p.field === '*') provRows.push({ element_type: 'entity', element_id: id, field: '*', record_url: p.url, license: p.license ?? null });
          else if (p.field === 'logo') provRows.push({ element_type: 'logo', element_id: id, field: 'logo', record_url: p.url, license: p.license ?? null });
          else provRows.push({ element_type: 'attribute', element_id: id, field: p.field, record_url: p.url, license: p.license ?? null });
        }
      }
      await this.writeProv(provRows);
    }
  }

  private async resolveRefs(keys: string[]) {
    const missing = [...new Set(keys.filter((k) => !this.ids.has(k)))];
    for (let i = 0; i < missing.length; i += 5000) {
      const rows = await q<{ id: number; ext_key: string }>(`select id, ext_key from entities where ext_key = any($1::text[])`, [missing.slice(i, i + 5000)]);
      for (const r of rows) this.ids.set(r.ext_key, Number(r.id));
    }
  }

  private async flushInteractions() {
    const all = [...this.interactions.values()];
    this.interactions.clear();
    await this.resolveRefs(all.flatMap((i) => [i.source, i.target]));
    for (let i = 0; i < all.length; i += CHUNK) {
      const chunk = all.slice(i, i + CHUNK);
      const rows = chunk
        .map((it) => ({
          ext_key: it.extKey,
          source_entity_id: this.ids.get(it.source),
          target_entity_id: this.ids.get(it.target),
          type_id: TYPE_BY_SLUG[it.type].id,
          amount: it.amount ?? null,
          currency: it.amount != null ? (it.currency ?? 'USD') : null,
          date: it.date ?? null,
          description: it.description?.slice(0, 500) ?? null,
          confidence: Math.max(0, Math.min(1, it.mediaReported ? Math.min(it.confidence ?? 0.4, 0.4) : (it.confidence ?? 0.8))),
          media_reported: !!it.mediaReported,
          source_id: this.sourceId,
        }))
        .filter((r) => r.source_entity_id && r.target_entity_id && r.source_entity_id !== r.target_entity_id);
      this.stats.rejected += chunk.length - rows.length;
      if (!rows.length) continue;
      const res = await q<{ id: number; ext_key: string; inserted: boolean }>(
        `insert into interactions (ext_key, source_entity_id, target_entity_id, type_id, amount, currency, date, description, confidence, media_reported, source_id)
         select * from jsonb_to_recordset($1::jsonb) as x(ext_key text, source_entity_id bigint, target_entity_id bigint, type_id smallint, amount double precision,
           currency text, date date, description text, confidence real, media_reported boolean, source_id text)
         on conflict (ext_key) do update set amount = coalesce(excluded.amount, interactions.amount), date = coalesce(excluded.date, interactions.date),
           description = coalesce(excluded.description, interactions.description), confidence = greatest(excluded.confidence, interactions.confidence)
         returning id, ext_key, (xmax = 0) as inserted`,
        [JSON.stringify(rows)],
      );
      const idByKey = new Map(res.map((r) => [r.ext_key, Number(r.id)]));
      this.stats.interactionsUpserted += res.length;
      const provRows = chunk.flatMap((it) => {
        const id = idByKey.get(it.extKey);
        if (!id) return [];
        return it.prov.map((p) => ({ element_type: 'interaction', element_id: id, field: p.field ?? '*', record_url: p.url, license: p.license ?? null }));
      });
      await this.writeProv(provRows);
      const inserted = res.filter((r) => r.inserted);
      this.stats.interactionsInserted += inserted.length;
      if (inserted.length) {
        const byKey = new Map(chunk.map((c) => [c.extKey, c]));
        await this.emitInteractions(inserted.map((r) => ({ id: Number(r.id), it: byKey.get(r.ext_key)! })));
      }
    }
  }

  private async flushParents() {
    if (!this.parents.length) return;
    const pairs = this.parents.splice(0);
    await this.resolveRefs(pairs.flat());
    const rows = pairs.map(([c, p]) => ({ c: this.ids.get(c), p: this.ids.get(p) })).filter((r) => r.c && r.p && r.c !== r.p);
    if (!rows.length) return;
    await q(
      `update entities e set parent_entity_id = x.p from jsonb_to_recordset($1::jsonb) as x(c bigint, p bigint) where e.id = x.c and e.parent_entity_id is null`,
      [JSON.stringify(rows)],
    );
  }

  private async writeProv(all: { element_type: string; element_id: number; field: string; record_url: string; license: string | null }[]) {
    const seen = new Set<string>();
    const rows = all.filter((r) => {
      const k = `${r.element_type}|${r.element_id}|${r.field}|${r.record_url}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    for (let i = 0; i < rows.length; i += 2000) {
      await q(
        `insert into provenance (element_type, element_id, field, source_id, record_url, license)
         select element_type, element_id, field, $2, record_url, license from jsonb_to_recordset($1::jsonb) as x(element_type text, element_id bigint, field text, record_url text, license text)
         on conflict (element_type, element_id, field, record_url) do update set retrieved_at = now()`,
        [JSON.stringify(rows.slice(i, i + 2000)), this.sourceId],
      );
    }
  }

  private async emit(kind: 'entity' | 'dissolution', items: { id: number; e: EntityIn }[]) {
    if (!items.length) return;
    const individual = this.mode === 'incremental' && items.length <= 25;
    if (individual) {
      await q(
        `insert into change_events (kind, source_id, source_name, element_id, classification, summary, record_url)
         select $1, $2, $3, x.id, x.cls, x.summary, x.url from jsonb_to_recordset($4::jsonb) as x(id bigint, cls text[], summary text, url text)`,
        [kind, this.sourceId, this.sourceName, JSON.stringify(items.map(({ id, e }) => ({
          id, cls: [e.classification ?? classify(...(e.classHints ?? []), ...(e.formHints ?? [])), ...(e.tags ?? [])],
          summary: kind === 'dissolution' ? `${e.name} marked dissolved (${this.sourceName})` : `New entity ${e.name} from ${this.sourceName}`,
          url: e.prov[0]?.url,
        })))],
      );
    } else {
      const sample = items[0];
      await q(
        `insert into change_events (kind, source_id, source_name, element_id, classification, summary, record_url, count) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [kind, this.sourceId, this.sourceName, sample.id, ['financial', 'tech', 'un', 'humanitarian', 'media', 'other'],
          `${items.length} ${kind === 'dissolution' ? 'entities marked dissolved' : 'new entities'} from ${this.sourceName}`, sample.e.prov[0]?.url, items.length],
      );
    }
  }

  private async emitInteractions(items: { id: number; it: InteractionIn }[]) {
    const ids = items.map((x) => x.id);
    const cls = await q<{ id: number; cls: string[] }>(
      `select i.id, array_remove(array[a.classification, b.classification] || a.tags || b.tags, null) as cls
       from interactions i join entities a on a.id = i.source_entity_id join entities b on b.id = i.target_entity_id where i.id = any($1::bigint[])`,
      [ids],
    );
    const clsById = new Map(cls.map((c) => [Number(c.id), [...new Set(c.cls)]]));
    if (this.mode === 'incremental' && items.length <= 50) {
      await q(
        `insert into change_events (kind, source_id, source_name, element_id, classification, summary, record_url)
         select 'interaction', $1, $2, x.id, x.cls, x.summary, x.url from jsonb_to_recordset($3::jsonb) as x(id bigint, cls text[], summary text, url text)`,
        [this.sourceId, this.sourceName, JSON.stringify(items.map(({ id, it }) => ({
          id, cls: clsById.get(id) ?? [], summary: `New ${it.type.replace(/_/g, ' ')} from ${this.sourceName}`, url: it.prov[0]?.url,
        })))],
      );
    } else {
      const allCls = [...new Set(items.flatMap(({ id }) => clsById.get(id) ?? []))];
      await q(
        `insert into change_events (kind, source_id, source_name, element_id, classification, summary, record_url, count) values ('interaction',$1,$2,$3,$4,$5,$6,$7)`,
        [this.sourceId, this.sourceName, items[0].id, allCls, `${items.length} new interactions from ${this.sourceName}`, items[0].it.prov[0]?.url, items.length],
      );
    }
  }
}
