import { spawn, execFileSync } from 'node:child_process';
import { createWriteStream, existsSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Ingestor } from '../ingest/core.js';
import { q } from '../db.js';
import { parseCsv } from './common.js';
import { isoDate, normName, titleCase } from '../ingest/normalize.js';

const ZIP_URL = 'https://offshoreleaks-data.icij.org/offshoreleaks/csv/full-oldb.LATEST.zip';
const ZIP_PATH = '/tmp/icij-full-oldb.zip';

async function* csvRows(file: string): AsyncGenerator<Record<string, string>> {
  const proc = spawn('unzip', ['-p', ZIP_PATH, file]);
  const rl = createInterface({ input: proc.stdout, crlfDelay: Infinity });
  let header: string[] | null = null;
  let carry = '';
  for await (const line of rl) {
    const text = carry ? carry + '\n' + line : line;
    if ((text.match(/"/g)?.length ?? 0) % 2 === 1) {
      carry = text;
      continue;
    }
    carry = '';
    const row = parseCsv(text)[0] ?? [];
    if (!header) {
      header = row.map((h) => h.trim().replace(/^\uFEFF/, ''));
      continue;
    }
    yield Object.fromEntries(header.map((h, i) => [h, row[i] ?? '']));
  }
}

export async function runIcij(ing: Ingestor): Promise<void> {
  const fresh = existsSync(ZIP_PATH) && Date.now() - statSync(ZIP_PATH).mtimeMs < 6 * 86400_000;
  if (!fresh) {
    const res = await ing.http.fetch(ZIP_URL, { headers: { Accept: '*/*' } });
    await pipeline(Readable.fromWeb(res.body as any), createWriteStream(ZIP_PATH));
  }
  const listing = execFileSync('unzip', ['-Z1', ZIP_PATH]).toString().split('\n');
  const find = (re: RegExp) => listing.find((f) => re.test(f));
  const fInter = find(/nodes-intermediaries\.csv$/i);
  const fEnt = find(/nodes-entities\.csv$/i);
  const fRel = find(/relationships\.csv$/i);
  if (!fInter || !fEnt || !fRel) throw new Error(`unexpected ICIJ archive layout: ${listing.slice(0, 10).join(', ')}`);

  // 1. Intermediaries whose normalised name matches an entity we already track (banks, law firms, corporate service providers).
  const inter = new Map<string, { name: string; norm: string; countries: string }>();
  for await (const r of csvRows(fInter)) {
    const norm = normName(r.name ?? '');
    if (norm.length >= 5) inter.set(r.node_id, { name: r.name, norm, countries: r.country_codes });
  }
  const norms = [...new Set([...inter.values()].map((v) => v.norm))];
  const tracked = new Map<string, string>();
  for (let i = 0; i < norms.length; i += 5000) {
    const rows = await q<{ name_norm: string; ext_key: string }>(
      `select distinct on (name_norm) name_norm, ext_key from entities where name_norm = any($1::text[]) and classification <> 'other' order by name_norm, degree desc`,
      [norms.slice(i, i + 5000)],
    );
    for (const r of rows) tracked.set(r.name_norm, r.ext_key);
  }
  const matchedInter = new Map<string, string>();
  for (const [id, v] of inter) if (tracked.has(v.norm)) matchedInter.set(id, tracked.get(v.norm)!);
  ing.log(`ICIJ intermediaries matched to tracked entities: ${matchedInter.size}`);
  if (!matchedInter.size) return;

  // 2. intermediary_of relationships from matched intermediaries (capped per intermediary).
  const perInter = new Map<string, number>();
  const cap = ing.mode === 'seed' ? 40 : 10;
  const links: { inter: string; entity: string; start: string | null; source: string }[] = [];
  for await (const r of csvRows(fRel)) {
    if (r.rel_type !== 'intermediary_of' || !matchedInter.has(r.node_id_start)) continue;
    const c = perInter.get(r.node_id_start) ?? 0;
    if (c >= cap) continue;
    perInter.set(r.node_id_start, c + 1);
    links.push({ inter: r.node_id_start, entity: r.node_id_end, start: r.start_date || null, source: r.sourceID });
  }
  const wanted = new Set(links.map((l) => l.entity));

  // 3. Offshore entity details.
  const ents = new Map<string, Record<string, string>>();
  for await (const r of csvRows(fEnt)) if (wanted.has(r.node_id)) ents.set(r.node_id, r);

  for (const l of links) {
    const e = ents.get(l.entity);
    if (!e?.name) continue;
    const url = `https://offshoreleaks.icij.org/nodes/${l.entity}`;
    const k = ing.entity({
      extKey: `icij:${l.entity}`,
      name: titleCase(e.name),
      formHints: [e.company_type, e.name],
      classHints: [e.name],
      tags: ['offshore'],
      country: (e.country_codes ?? '').split(';')[0]?.slice(0, 2) || null,
      status: e.inactivation_date || e.struck_off_date ? 'dissolved' : 'active',
      dissolvedOn: isoDate(e.inactivation_date || e.struck_off_date),
      prov: [{ url }, { url, field: 'name' }, { url, field: 'jurisdiction' }],
    });
    if (!k) continue;
    ing.interaction({
      extKey: `icij:rel:${l.inter}:${l.entity}`,
      source: matchedInter.get(l.inter)!,
      target: k,
      type: 'outsourcing',
      date: isoDate(l.start),
      description: `Acted as intermediary (corporate services) for offshore entity in ${e.jurisdiction_description || 'unknown jurisdiction'} — ${l.source}`,
      confidence: 0.7,
      prov: [{ url }, { url: `https://offshoreleaks.icij.org/nodes/${l.inter}`, field: 'intermediary' }],
    });
    await ing.maybeFlush(2000);
  }
  await ing.flush();
}
