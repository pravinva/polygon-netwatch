import type { Ingestor } from '../ingest/core.js';
import { isoDate } from '../ingest/normalize.js';
import type { Classification } from '../../shared/legalForms.js';

const SPARQL = 'https://query.wikidata.org/sparql';
const API = 'https://www.wikidata.org/w/api.php';
const WD = 'https://www.wikidata.org/wiki/';

/** Edge properties → interaction mapping. `flip` means the object is the actor (e.g. "a owned by b" ⇒ b → a). */
const PROPS: Record<string, { type: string; flip: boolean; desc: string; parent?: 'subject' | 'object'; confidence?: number }> = {
  P749: { type: 'equity_investment', flip: true, desc: 'parent organization of', parent: 'object' },
  P127: { type: 'equity_investment', flip: true, desc: 'owner of', parent: 'object' },
  P355: { type: 'equity_investment', flip: false, desc: 'has subsidiary', parent: 'subject' },
  P1830: { type: 'equity_investment', flip: false, desc: 'owner of', parent: 'subject' },
  P7888: { type: 'merger', flip: false, desc: 'merged into' },
  P2652: { type: 'board_partnership', flip: false, desc: 'partnership with' },
  P8324: { type: 'grant_aid', flip: true, desc: 'funder of' },
  P859: { type: 'grant_aid', flip: true, desc: 'sponsor of', confidence: 0.7 },
  P1366: { type: 'dissolution', flip: false, desc: 'dissolved and replaced by', confidence: 0.7 },
  P463: { type: 'board_partnership', flip: false, desc: 'member of', confidence: 0.6 },
};

interface EdgeQuery {
  id: string;
  cat: Classification | null;
  tags?: string[];
  subject: string; // SPARQL pattern binding ?a
  props: string[];
  limit: number;
}

const OWN = ['P749', 'P127', 'P355', 'P1830'];
const REL = ['P7888', 'P2652', 'P8324', 'P859'];

const FIN_CLS = 'wd:Q22687 wd:Q66344 wd:Q1061648 wd:Q11691 wd:Q2143354 wd:Q1752459 wd:Q765517 wd:Q5266746 wd:Q105062392 wd:Q650241';
const FIN_IND = 'wd:Q837171 wd:Q57774188 wd:Q112165989 wd:Q806718 wd:Q29584334 wd:Q2518196 wd:Q43183 wd:Q22687 wd:Q100269062';
const TECH_CLS = 'wd:Q18388277 wd:Q1058914 wd:Q2401749 wd:Q11371 wd:Q1328899 wd:Q136675070 wd:Q1137109 wd:Q7696092';
const TECH_IND = 'wd:Q2401742 wd:Q880371 wd:Q11661 wd:Q941594';
const MEDIA_CLS = 'wd:Q11032 wd:Q15265344 wd:Q192283 wd:Q2085381 wd:Q1254874 wd:Q1616075 wd:Q1331793 wd:Q3579160 wd:Q1193236 wd:Q14350';
const HUM_CLS = 'wd:Q79913 wd:Q708676 wd:Q157031 wd:Q163740';
const MINING = '{ ?a wdt:P452 wd:Q44497 } UNION { ?a wdt:P31 wd:Q2990216 }';

export const EDGE_QUERIES: EdgeQuery[] = [
  { id: 'un-system', cat: 'un', subject: '{ ?a wdt:P361 wd:Q854218 } UNION { ?a wdt:P31 wd:Q245065 }', props: [...OWN, ...REL, 'P463'], limit: 20000 },
  { id: 'un-incoming', cat: null, tags: ['un'], subject: '?x wdt:P361 wd:Q854218 . BIND(?x AS ?b0) { ?a wdt:P8324|wdt:P859|wdt:P2652 ?x }', props: [], limit: 5000 },
  { id: 'financial-class', cat: 'financial', subject: `VALUES ?cls { ${FIN_CLS} } ?a wdt:P31 ?cls .`, props: [...OWN, ...REL], limit: 30000 },
  { id: 'financial-industry', cat: 'financial', subject: `VALUES ?ind { ${FIN_IND} } ?a wdt:P452 ?ind .`, props: [...OWN, ...REL], limit: 30000 },
  { id: 'tech-class', cat: 'tech', subject: `VALUES ?cls { ${TECH_CLS} } ?a wdt:P31 ?cls .`, props: [...OWN, ...REL], limit: 30000 },
  { id: 'tech-industry', cat: 'tech', subject: `VALUES ?ind { ${TECH_IND} } ?a wdt:P452 ?ind .`, props: [...OWN, ...REL], limit: 30000 },
  { id: 'media', cat: 'media', subject: `VALUES ?cls { ${MEDIA_CLS} } ?a wdt:P31 ?cls .`, props: [...OWN, ...REL], limit: 40000 },
  { id: 'humanitarian', cat: 'humanitarian', subject: `VALUES ?cls { ${HUM_CLS} } ?a wdt:P31 ?cls .`, props: [...OWN, ...REL], limit: 40000 },
  { id: 'mining', cat: null, tags: ['mining'], subject: MINING, props: [...OWN, ...REL], limit: 20000 },
  { id: 'lei-ownership', cat: null, subject: '?a wdt:P1278 [] .', props: OWN, limit: 50000 },
  { id: 'lei-relations', cat: null, subject: '?a wdt:P1278 [] .', props: [...REL, 'P1366'], limit: 20000 },
];

interface Edge {
  a: string;
  b: string;
  p: string;
  start?: string;
  q: string;
}

function qid(uri: string): string {
  return uri.slice(uri.lastIndexOf('/') + 1);
}

async function sparql(ing: Ingestor, query: string): Promise<any[]> {
  const body = new URLSearchParams({ query });
  const res = await ing.http.json<any>(SPARQL, {
    method: 'POST',
    body,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/sparql-results+json' },
  });
  return res.results.bindings;
}

function edgeSparql(eq: EdgeQuery, prop: string): string {
  if (eq.id === 'un-incoming') {
    return `SELECT DISTINCT ?a ?b ?p ?start WHERE { ?x wdt:P361 wd:Q854218 . VALUES ?prop { wdt:P8324 wdt:P859 wdt:P2652 } ?a ?prop ?x . BIND(?x AS ?b) BIND(?prop AS ?p)
      OPTIONAL { ?a p:P8324/pq:P580 ?start } FILTER NOT EXISTS { ?a wdt:P31 wd:Q5 } } LIMIT ${eq.limit}`;
  }
  return `SELECT DISTINCT ?a ?b ?start WHERE { ${eq.subject}
    ?a p:${prop} ?st . ?st ps:${prop} ?b . OPTIONAL { ?st pq:P580 ?start }
    FILTER(isIRI(?b)) FILTER NOT EXISTS { ?b wdt:P31 wd:Q5 } FILTER NOT EXISTS { ?a wdt:P31 wd:Q5 } } LIMIT ${eq.limit}`;
}

/** Board interlocks: two organisations sharing a board member (P3320). */
const BOARD_SPARQL = `SELECT ?a ?b ?person WHERE { ?a wdt:P3320 ?person . ?b wdt:P3320 ?person . FILTER(STR(?a) < STR(?b))
  FILTER NOT EXISTS { ?a wdt:P31 wd:Q5 } FILTER NOT EXISTS { ?b wdt:P31 wd:Q5 } } LIMIT 10000`;

interface Hydrated {
  id: string;
  label: string;
  aliases: string[];
  claims: Record<string, any[]>;
  sitelinks: number;
}

async function hydrate(ing: Ingestor, ids: string[], props = 'labels|aliases|claims|sitelinks'): Promise<Map<string, Hydrated>> {
  const out = new Map<string, Hydrated>();
  for (let i = 0; i < ids.length; i += 50) {
    if (ing.outOfTime()) break;
    const batch = ids.slice(i, i + 50);
    const url = `${API}?action=wbgetentities&format=json&languages=en&languagefallback=1&props=${props}&ids=${batch.join('|')}`;
    try {
      const res = await ing.http.json<any>(url);
      for (const [id, ent] of Object.entries<any>(res.entities ?? {})) {
        if (ent.missing !== undefined) continue;
        const label = ent.labels?.en?.value ?? (Object.values<any>(ent.labels ?? {})[0]?.value as string | undefined);
        if (!label) continue;
        out.set(id, {
          id,
          label,
          aliases: (ent.aliases?.en ?? []).map((a: any) => a.value),
          claims: ent.claims ?? {},
          sitelinks: Object.keys(ent.sitelinks ?? {}).length,
        });
      }
    } catch (e) {
      ing.log(`hydrate batch failed: ${(e as Error).message}`);
    }
  }
  return out;
}

function claimVals(h: Hydrated | undefined, p: string): any[] {
  return (h?.claims[p] ?? []).filter((c) => c.rank !== 'deprecated').map((c) => c.mainsnak?.datavalue?.value).filter((v) => v !== undefined);
}
function claimIds(h: Hydrated | undefined, p: string): string[] {
  return claimVals(h, p).map((v) => v?.id).filter(Boolean);
}
function claimTime(h: Hydrated | undefined, p: string): string | null {
  const v = claimVals(h, p)[0];
  return v?.time ? isoDate(String(v.time).replace(/^\+/, '')) : null;
}

/** Processes one edge-query group at a time (fetch → hydrate new items → write → flush) so partial runs keep their data. */
export async function run(ing: Ingestor): Promise<void> {
  const queries = ing.mode === 'seed' ? EDGE_QUERIES : EDGE_QUERIES.filter((q) => q.id !== 'lei-ownership');
  const items = new Map<string, Hydrated>();
  const auxItems = new Map<string, Hydrated>();
  const failedHydrate = new Set<string>();
  const catOf = new Map<string, Set<string>>();
  const emitted = new Map<string, number>();
  const addCat = (id: string, c: string | null | undefined) => {
    if (!c) return;
    if (!catOf.has(id)) catOf.set(id, new Set());
    catOf.get(id)!.add(c);
  };
  const ensureHydrated = async (ids: string[]) => {
    const need = [...new Set(ids)].filter((x) => /^Q\d+$/.test(x) && !items.has(x) && !failedHydrate.has(x));
    if (need.length) ing.log(`hydrating ${need.length} items`);
    const got = await hydrate(ing, need);
    for (const id of need) if (!got.has(id)) failedHydrate.add(id);
    got.forEach((v, k) => items.set(k, v));
    const aux = new Set<string>();
    for (const id of need) for (const p of ['P31', 'P452', 'P1454', 'P17']) claimIds(items.get(id), p).forEach((x) => !auxItems.has(x) && aux.add(x));
    (await hydrate(ing, [...aux], 'labels|claims')).forEach((v, k) => auxItems.set(k, v));
  };
  const label = (id: string) => auxItems.get(id)?.label ?? '';
  const iso = (id: string) => (claimVals(auxItems.get(id), 'P297')[0] as string | undefined) ?? null;
  const keyOf = (id: string) => `wd:${id}`;

  const emitEntity = (id: string): boolean => {
    const ncats = catOf.get(id)?.size ?? 0;
    if (emitted.has(id) && emitted.get(id)! >= ncats) return true;
    const h = items.get(id);
    if (!h) return false;
    const instance = claimIds(h, 'P31').map(label);
    if (instance.some((l) => l === 'human' || l === 'Wikimedia disambiguation page')) return false;
    const industry = claimIds(h, 'P452').map(label);
    const formIds = claimIds(h, 'P1454');
    const form = formIds.map(label).filter(Boolean)[0];
    const countryId = claimIds(h, 'P17')[0] ?? (instance.includes('sovereign state') || instance.includes('country') ? id : undefined);
    const country = countryId ? (countryId === id ? (claimVals(h, 'P297')[0] as string) ?? null : iso(countryId)) : null;
    const lei = (claimVals(h, 'P1278')[0] as string | undefined) ?? null;
    const logo = claimVals(h, 'P154')[0] as string | undefined;
    const website = (claimVals(h, 'P856')[0] as string | undefined) ?? null;
    const dissolved = claimTime(h, 'P576');
    const cats = [...(catOf.get(id) ?? [])];
    const primary = cats.find((c) => ['un', 'humanitarian', 'media', 'financial', 'tech'].includes(c)) as Classification | undefined;
    const isState = instance.some((l) => /sovereign state|country/.test(l));
    const item = WD + id;
    const prov = [
      { url: item },
      { url: item, field: 'name' },
      ...(form ? [{ url: `${item}#P1454`, field: 'legal_form' }] : []),
      ...(country ? [{ url: `${item}#P17`, field: 'country' }] : []),
      ...(lei ? [{ url: `${item}#P1278`, field: 'lei' }, { url: `https://search.gleif.org/#/record/${lei}`, field: 'lei' }] : []),
      ...(website ? [{ url: `${item}#P856`, field: 'website' }] : []),
      ...(dissolved ? [{ url: `${item}#P576`, field: 'status' }] : []),
      ...(logo ? [{ url: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(logo.replace(/ /g, '_'))}`, field: 'logo' }] : []),
    ];
    const key = ing.entity({
      extKey: keyOf(id),
      name: h.label,
      aliases: h.aliases,
      formHints: [form, ...instance],
      legalFormCode: formIds[0] ?? null,
      legalFormLabel: form ?? null,
      legalFormSourceUrl: formIds[0] ? WD + formIds[0] : null,
      classification: isState ? 'other' : primary,
      classHints: [...instance, ...industry],
      tags: [...cats, ...(isState ? ['state'] : [])],
      country,
      wikidataQid: id,
      lei,
      registryId: claimVals(h, 'P5531')[0] ? `cik:${claimVals(h, 'P5531')[0]}` : claimVals(h, 'P2622')[0] ? `gbch:${claimVals(h, 'P2622')[0]}` : claimVals(h, 'P3548')[0] ? `abn:${String(claimVals(h, 'P3548')[0]).replace(/\s/g, '')}` : null,
      logoUrl: logo ? `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(logo.replace(/ /g, '_'))}?width=96` : null,
      logoPageUrl: logo ? `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(logo.replace(/ /g, '_'))}` : null,
      website,
      status: dissolved ? 'dissolved' : 'active',
      dissolvedOn: dissolved,
      prov,
    });
    if (key) emitted.set(id, ncats);
    return !!key;
  };

  for (const eq of queries) {
    if (ing.outOfTime()) break;
    const edges: Edge[] = [];
    for (const prop of eq.props.length ? eq.props : ['*']) {
      if (ing.outOfTime()) break;
      try {
        const rows = await sparql(ing, edgeSparql(eq, prop));
        for (const r of rows) {
          const p = prop === '*' ? qid(r.p.value).replace(/^.*?(P\d+)$/, '$1') : prop;
          edges.push({ a: qid(r.a.value), b: qid(r.b.value), p, start: r.start?.value, q: eq.id });
        }
        ing.log(`${eq.id}/${prop}: ${rows.length} edges`);
      } catch (e) {
        ing.log(`${eq.id}/${prop} failed: ${(e as Error).message.slice(0, 160)}`);
      }
    }
    for (const e of edges) {
      addCat(e.a, eq.cat);
      for (const t of eq.tags ?? []) {
        addCat(e.a, t);
        addCat(e.b, t);
      }
    }
    await ensureHydrated(edges.flatMap((e) => [e.a, e.b]));
    let n = 0;
    for (const e of edges) {
      const def = PROPS[e.p];
      if (!def) continue;
      if (!emitEntity(e.a) || !emitEntity(e.b)) continue;
      const ha = items.get(e.a);
      const isJV = claimIds(ha, 'P31').some((c) => /joint venture/i.test(label(c)));
      const [src, dst] = def.flip ? [e.b, e.a] : [e.a, e.b];
      let type = def.type;
      if (type === 'equity_investment' && isJV && def.flip) type = 'joint_venture';
      if (e.p === 'P1366' && !claimTime(ha, 'P576')) continue;
      ing.interaction({
        extKey: `wd:${e.a}:${e.p}:${e.b}`,
        source: keyOf(src),
        target: keyOf(dst),
        type,
        date: e.start ? isoDate(e.start) : null,
        description: `${items.get(src)?.label} — ${type === 'joint_venture' ? 'joint-venture owner of' : def.desc} — ${items.get(dst)?.label} (Wikidata ${e.p})`,
        confidence: def.confidence ?? 0.85,
        prov: [{ url: `${WD}${e.a}#${e.p}` }],
      });
      if (def.parent && type !== 'joint_venture') {
        const [child, parent] = def.parent === 'object' ? [e.a, e.b] : [e.b, e.a];
        ing.setParent(keyOf(child), keyOf(parent));
      }
      if (++n % 3000 === 0) await ing.flush();
    }
    await ing.flush();
    ing.log(`${eq.id}: written (${emitted.size} entities so far)`);
  }

  let board: { a: string; b: string; person: string }[] = [];
  if (!ing.outOfTime()) {
    try {
      board = (await sparql(ing, BOARD_SPARQL)).map((r) => ({ a: qid(r.a.value), b: qid(r.b.value), person: qid(r.person.value) }));
      ing.log(`board interlocks: ${board.length}`);
    } catch (e) {
      ing.log(`board query failed: ${(e as Error).message.slice(0, 160)}`);
    }
  }
  await ensureHydrated(board.flatMap((b) => [b.a, b.b]));
  for (const b of board) {
    if (!emitEntity(b.a) || !emitEntity(b.b)) continue;
    ing.interaction({
      extKey: `wd:board:${b.a}:${b.b}:${b.person}`,
      source: keyOf(b.a),
      target: keyOf(b.b),
      type: 'board_partnership',
      description: `Board interlock: shared board member ${b.person} (Wikidata P3320)`,
      confidence: 0.8,
      prov: [{ url: `${WD}${b.a}#P3320` }, { url: `${WD}${b.b}#P3320` }, { url: `${WD}${b.person}`, field: 'person' }],
    });
  }
  await ing.flush();
}
