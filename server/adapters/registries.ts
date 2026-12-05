import type { Ingestor } from '../ingest/core.js';
import { q } from '../db.js';
import { htmlText, jurisdictionToIso } from './common.js';
import { isoDate, normName, titleCase } from '../ingest/normalize.js';
import { matchLegalForm } from '../../shared/legalForms.js';

/* ---------------- GLEIF Level 1 + Level 2 ---------------- */

const GLEIF = 'https://api.gleif.org/api/v1';
const elfCache = new Map<string, string | null>();

async function elfName(ing: Ingestor, code: string | null | undefined): Promise<string | null> {
  if (!code || code === '8888' || code === '9999') return null;
  if (elfCache.has(code)) return elfCache.get(code)!;
  try {
    const res = await ing.http.json<any>(`${GLEIF}/entity-legal-forms/${code}`);
    const n = res.data?.attributes?.names?.find((x: any) => x.languageCode === 'en')?.localName ?? res.data?.attributes?.names?.[0]?.localName ?? null;
    elfCache.set(code, n);
    return n;
  } catch {
    elfCache.set(code, null);
    return null;
  }
}

async function gleifEntity(ing: Ingestor, rec: any, tags: string[] = []): Promise<string | null> {
  const lei = rec.attributes?.lei ?? rec.id;
  const ent = rec.attributes?.entity ?? {};
  const name = ent.legalName?.name;
  if (!lei || !name) return null;
  const code = ent.legalForm?.id;
  const form = (await elfName(ing, code)) ?? ent.legalForm?.other ?? null;
  const rule = matchLegalForm(form, name);
  const url = `https://search.gleif.org/#/record/${lei}`;
  return ing.entity({
    extKey: `lei:${lei}`,
    name: titleCase(name),
    aliases: (ent.otherNames ?? []).map((o: any) => o.name).filter(Boolean),
    legalFormCode: code ?? null,
    legalFormLabel: form,
    legalFormAbbrev: rule.abbrev,
    legalFormSourceUrl: code && code !== '8888' ? `${GLEIF}/entity-legal-forms/${code}` : rule.definitionUrl,
    family: rule.family,
    formHints: [form, name],
    classHints: [name],
    tags,
    country: ent.legalAddress?.country ?? ent.jurisdiction?.slice(0, 2) ?? null,
    lei,
    status: ent.status === 'INACTIVE' ? 'dissolved' : 'active',
    prov: [{ url }, { url, field: 'name' }, { url, field: 'legal_form' }, { url, field: 'lei' }, { url, field: 'country' }],
  });
}

export async function runGleif(ing: Ingestor): Promise<void> {
  const limit = ing.mode === 'seed' ? 700 : 150;
  const roots = await q<{ lei: string; ext_key: string; tags: string[] }>(
    `select lei, ext_key, tags from entities where lei is not null order by degree desc, last_updated asc limit $1`,
    [limit],
  );
  for (const root of roots) {
    if (ing.outOfTime()) break;
    try {
      const recRes = await ing.http.json<any>(`${GLEIF}/lei-records/${root.lei}`);
      const rootKey = await gleifEntity(ing, recRes.data, root.tags);
      if (!rootKey) continue;
      // Direct parent
      try {
        const par = await ing.http.json<any>(`${GLEIF}/lei-records/${root.lei}/direct-parent`);
        if (par.data) {
          const pk = await gleifEntity(ing, par.data);
          if (pk) {
            ing.interaction({
              extKey: `gleif:rr:${par.data.id}:${root.lei}`,
              source: pk,
              target: rootKey,
              type: 'equity_investment',
              description: 'Direct accounting-consolidation parent (GLEIF Level 2 relationship record)',
              confidence: 0.95,
              prov: [{ url: `https://search.gleif.org/#/record/${root.lei}` }, { url: `${GLEIF}/lei-records/${root.lei}/direct-parent-relationship`, field: 'relationship' }],
            });
            ing.setParent(rootKey, pk);
          }
        }
      } catch {
        /* 404 = no parent reported or reporting exception */
      }
      // Direct children (first pages)
      const maxPages = ing.mode === 'seed' ? 3 : 1;
      for (let p = 1; p <= maxPages; p++) {
        let ch: any;
        try {
          ch = await ing.http.json<any>(`${GLEIF}/lei-records/${root.lei}/direct-children?page[size]=200&page[number]=${p}`);
        } catch {
          break;
        }
        for (const c of ch.data ?? []) {
          const ck = await gleifEntity(ing, c, root.tags.filter((t) => ['mining'].includes(t)));
          if (!ck) continue;
          ing.interaction({
            extKey: `gleif:rr:${root.lei}:${c.id}`,
            source: rootKey,
            target: ck,
            type: 'equity_investment',
            description: 'Direct accounting-consolidation child (GLEIF Level 2 relationship record)',
            confidence: 0.95,
            prov: [{ url: `https://search.gleif.org/#/record/${c.id}` }, { url: `${GLEIF}/lei-records/${c.id}/direct-parent-relationship`, field: 'relationship' }],
          });
          ing.setParent(ck, rootKey);
        }
        if ((ch.meta?.pagination?.lastPage ?? 1) <= p) break;
      }
      await ing.maybeFlush(2000);
    } catch (e) {
      ing.log(`GLEIF ${root.lei}: ${(e as Error).message.slice(0, 120)}`);
    }
  }
  await ing.flush();
}

/* ---------------- SEC EDGAR ---------------- */

const EFTS = 'https://efts.sec.gov/LATEST/search-index';

function cikEntity(ing: Ingestor, display: string, cik: string, url: string): string | null {
  const name = display.replace(/\s*\(CIK \d+\)\s*$/, '').replace(/\s*\([A-Z0-9,\-\s.]+\)\s*$/, '').trim();
  const c = String(Number(cik));
  return ing.entity({
    extKey: `cik:${c}`,
    name: titleCase(name),
    formHints: [name],
    classHints: [name],
    registryId: `cik:${c}`,
    matchByName: true,
    prov: [{ url: `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${c}` }, { url, field: 'name' }],
  });
}

export async function runSec(ing: Ingestor): Promise<void> {
  // (a) Schedule 13D/13G beneficial-ownership filings: filer (accession prefix CIK) → subject company.
  const days = ing.mode === 'seed' ? 60 : 3;
  const end = new Date().toISOString().slice(0, 10);
  const start = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
  for (const forms of ['SC 13D,SCHEDULE 13D', 'SC 13G,SCHEDULE 13G']) {
    for (let from = 0; from < (ing.mode === 'seed' ? 2000 : 300) && !ing.outOfTime(); from += 100) {
      const res = await ing.http.json<any>(`${EFTS}?forms=${encodeURIComponent(forms)}&dateRange=custom&startdt=${start}&enddt=${end}&from=${from}`);
      const hits: any[] = res.hits?.hits ?? [];
      if (!hits.length) break;
      for (const h of hits) {
        const s = h._source;
        const adsh: string = s.adsh ?? h._id.split(':')[0];
        const filerCik = adsh.split('-')[0];
        const names: string[] = s.display_names ?? [];
        const ciks: string[] = s.ciks ?? [];
        const fi = ciks.findIndex((c) => c === filerCik);
        const si = ciks.findIndex((c) => c !== filerCik);
        if (fi < 0 || si < 0) continue;
        const url = `https://www.sec.gov/Archives/edgar/data/${Number(ciks[si])}/${adsh.replace(/-/g, '')}/${adsh}-index.htm`;
        const filer = cikEntity(ing, names[fi], ciks[fi], url);
        const subject = cikEntity(ing, names[si], ciks[si], url);
        if (!filer || !subject) continue;
        ing.interaction({
          extKey: `sec:${adsh}`,
          source: filer,
          target: subject,
          type: 'equity_investment',
          date: isoDate(s.file_date),
          description: `${s.form}: beneficial ownership ≥5% reported to the SEC`,
          confidence: 0.95,
          prov: [{ url }],
        });
      }
      await ing.maybeFlush(2000);
      if (hits.length < 100) break;
    }
  }
  await ing.flush();

  // (b) Exhibit 21 subsidiaries for tracked companies with a CIK.
  const limit = ing.mode === 'seed' ? 150 : 15;
  const cos = await q<{ ext_key: string; registry_id: string; tags: string[] }>(
    `select ext_key, registry_id, tags from entities where registry_id like 'cik:%' order by degree desc, last_updated asc limit $1`,
    [limit],
  );
  for (const co of cos) {
    if (ing.outOfTime()) break;
    const cik = co.registry_id.slice(4).replace(/^0+/, '');
    try {
      const sub = await ing.http.json<any>(`https://data.sec.gov/submissions/CIK${cik.padStart(10, '0')}.json`);
      const r = sub.filings?.recent;
      const idx = (r?.form ?? []).findIndex((f: string) => f === '10-K');
      if (idx < 0) continue;
      const acc: string = r.accessionNumber[idx];
      const dir = `https://www.sec.gov/Archives/edgar/data/${cik}/${acc.replace(/-/g, '')}`;
      const listing = await ing.http.json<any>(`${dir}/index.json`);
      const ex = (listing.directory?.item ?? []).find((it: any) => /ex-?21|exhibit21|ex21/i.test(it.name) && /\.(htm|html|txt)$/i.test(it.name));
      if (!ex) continue;
      const exUrl = `${dir}/${ex.name}`;
      const html = await ing.http.text(exUrl);
      const subs = parseExhibit21(html).slice(0, 250);
      for (const s of subs) {
        const k = ing.entity({
          extKey: `sec:sub:${cik}:${normName(s.name)}`,
          name: s.name,
          formHints: [s.name],
          classHints: [s.name],
          tags: co.tags.filter((t) => ['mining', 'financial', 'tech', 'media'].includes(t)),
          country: jurisdictionToIso(s.jurisdiction),
          matchByName: true,
          prov: [{ url: exUrl }, { url: exUrl, field: 'name' }, ...(s.jurisdiction ? [{ url: exUrl, field: 'country' }] : [])],
        });
        if (!k) continue;
        ing.interaction({
          extKey: `sec:ex21:${cik}:${normName(s.name)}`,
          source: co.ext_key,
          target: k,
          type: 'equity_investment',
          date: isoDate(r.filingDate?.[idx]),
          description: `Subsidiary listed in Exhibit 21 of ${r.form[idx]} filed ${r.filingDate?.[idx] ?? ''}`,
          confidence: 0.95,
          prov: [{ url: exUrl }],
        });
        ing.setParent(k, co.ext_key);
      }
      await ing.maybeFlush(2000);
    } catch (e) {
      ing.log(`EX-21 cik ${cik}: ${(e as Error).message.slice(0, 120)}`);
    }
  }
  await ing.flush();
}

const EX21_SKIP = /^(name|names|subsidiar|jurisdiction|state or|country|exhibit|list of|percent|ownership|organized|incorporat|the following|\(|\d+$|page|table of)/i;

export function parseExhibit21(html: string): { name: string; jurisdiction: string | null }[] {
  const out: { name: string; jurisdiction: string | null }[] = [];
  const seen = new Set<string>();
  const rows = html.match(/<tr[\s\S]*?<\/tr>/gi);
  const push = (name: string, jur: string | null) => {
    const n = name.replace(/\s+/g, ' ').replace(/[*†‡]+$/, '').trim();
    if (n.length < 3 || n.length > 140 || EX21_SKIP.test(n) || !/[A-Za-z]{2}/.test(n)) return;
    const k = normName(n);
    if (!k || seen.has(k)) return;
    seen.add(k);
    out.push({ name: n, jurisdiction: jur?.replace(/\s+/g, ' ').trim() || null });
  };
  if (rows && rows.length > 3) {
    for (const r of rows) {
      const cells = (r.match(/<t[dh][\s\S]*?<\/t[dh]>/gi) ?? []).map((c) => htmlText(c).trim()).filter(Boolean);
      if (!cells.length) continue;
      push(cells[0], cells.length > 1 ? cells[cells.length - 1] : null);
    }
  } else {
    for (const line of htmlText(html).split('\n')) {
      const t = line.trim();
      if (!t) continue;
      const m = t.match(/^(.*?)(?:\s{2,}|\s+[-–]\s+|\t|,\s+(?:a|an)\s+)([A-Z][A-Za-z .]+)$/);
      push(m ? m[1] : t, m ? m[2] : null);
    }
  }
  return out;
}

/* ---------------- UK Companies House (free key) ---------------- */

export async function runCompaniesHouse(ing: Ingestor): Promise<void> {
  const key = process.env.COMPANIES_HOUSE_API_KEY!;
  const auth = 'Basic ' + Buffer.from(`${key}:`).toString('base64');
  const cos = await q<{ ext_key: string; registry_id: string }>(
    `select ext_key, registry_id from entities where registry_id like 'gbch:%' order by degree desc, last_updated asc limit $1`,
    [ing.mode === 'seed' ? 300 : 40],
  );
  for (const co of cos) {
    if (ing.outOfTime()) break;
    const num = co.registry_id.slice(5);
    const page = `https://find-and-update.company-information.service.gov.uk/company/${num}/persons-with-significant-control`;
    try {
      const res = await ing.http.json<any>(`https://api.company-information.service.gov.uk/company/${num}/persons-with-significant-control`, { headers: { Authorization: auth } });
      for (const p of res.items ?? []) {
        if (!String(p.kind).includes('corporate-entity') && !String(p.kind).includes('legal-person')) continue;
        const regNo = p.identification?.registration_number;
        const owner = ing.entity({
          extKey: regNo && /united kingdom|england|wales|scotland/i.test(p.identification?.country_registered ?? '') ? `gbch:${regNo}` : `ch:psc:${normName(p.name)}`,
          name: titleCase(p.name),
          formHints: [p.identification?.legal_form, p.name],
          country: jurisdictionToIso(p.identification?.country_registered ?? p.address?.country),
          registryId: regNo ? `gbch:${regNo}` : null,
          matchByName: true,
          prov: [{ url: page }],
        });
        if (!owner) continue;
        ing.interaction({
          extKey: `ch:psc:${num}:${normName(p.name)}`,
          source: owner,
          target: co.ext_key,
          type: 'equity_investment',
          date: isoDate(p.notified_on),
          description: `Person with significant control: ${(p.natures_of_control ?? []).join(', ').replace(/-/g, ' ')}`,
          confidence: 0.95,
          prov: [{ url: page }],
        });
      }
    } catch (e) {
      ing.log(`CH ${num}: ${(e as Error).message.slice(0, 100)}`);
    }
  }
  await ing.flush();
}

/* ---------------- Australian ABN Lookup (free GUID) ---------------- */

export async function runAbn(ing: Ingestor): Promise<void> {
  const guid = process.env.ABN_LOOKUP_GUID!;
  const rows = await q<{ id: number; ext_key: string; name: string; registry_id: string }>(
    `select id, ext_key, name, registry_id from entities where registry_id like 'abn:%' and (legal_form_abbrev = 'ORG' or legal_form_code is null) order by degree desc limit $1`,
    [ing.mode === 'seed' ? 400 : 60],
  );
  for (const r of rows) {
    if (ing.outOfTime()) break;
    const abn = r.registry_id.slice(4);
    try {
      const raw = await ing.http.text(`https://abr.business.gov.au/json/AbnDetails.aspx?abn=${abn}&guid=${guid}`);
      const j = JSON.parse(raw.replace(/^callback\(|\)$/g, ''));
      if (!j.EntityTypeName) continue;
      const rule = matchLegalForm(j.EntityTypeName);
      const page = `https://abr.business.gov.au/ABN/View?abn=${abn}`;
      ing.entity({
        extKey: r.ext_key,
        name: r.name,
        legalFormCode: j.EntityTypeCode ?? null,
        legalFormLabel: j.EntityTypeName,
        legalFormAbbrev: rule.abbrev,
        legalFormSourceUrl: page,
        family: rule.family,
        country: 'AU',
        status: j.AbnStatus === 'Cancelled' ? 'dissolved' : 'active',
        prov: [{ url: page }, { url: page, field: 'legal_form' }],
      });
    } catch (e) {
      ing.log(`ABN ${abn}: ${(e as Error).message.slice(0, 100)}`);
    }
  }
  await ing.flush();
}

/* ---------------- ProPublica Nonprofit Explorer (registry enrichment) ---------------- */

export async function runPropublica(ing: Ingestor): Promise<void> {
  const rows = await q<{ ext_key: string; name: string; name_norm: string }>(
    `select ext_key, name, name_norm from entities
     where (classification = 'humanitarian' or structural_family = 'ngo_charity') and (country = 'US' or country is null)
       and (registry_id is null or registry_id not like 'ein:%') order by degree desc limit $1`,
    [ing.mode === 'seed' ? 250 : 40],
  );
  for (const r of rows) {
    if (ing.outOfTime()) break;
    try {
      const res = await ing.http.json<any>(`https://projects.propublica.org/nonprofits/api/v2/search.json?q=${encodeURIComponent(r.name)}`);
      const hit = (res.organizations ?? []).find((o: any) => normName(o.name) === r.name_norm);
      if (!hit) continue;
      const page = `https://projects.propublica.org/nonprofits/organizations/${hit.ein}`;
      ing.entity({
        extKey: r.ext_key,
        name: r.name,
        legalFormLabel: `501(c)(${hit.subseccd ?? '3'}) tax-exempt organization`,
        legalFormAbbrev: 'CHAR',
        legalFormSourceUrl: page,
        family: 'ngo_charity',
        country: 'US',
        registryId: `ein:${hit.ein}`,
        prov: [{ url: page }, { url: page, field: 'registry_id' }, { url: page, field: 'legal_form' }],
      });
    } catch (e) {
      ing.log(`ProPublica ${r.name}: ${(e as Error).message.slice(0, 100)}`);
    }
  }
  await ing.flush();
}

/* ---------------- Wikimedia Commons logo licences ---------------- */

export async function runCommons(ing: Ingestor): Promise<void> {
  const rows = await q<{ id: number; logo_page_url: string }>(
    `select id, logo_page_url from entities where logo_page_url is not null and logo_license is null order by degree desc limit $1`,
    [ing.mode === 'seed' ? 5000 : 500],
  );
  let updated = 0;
  for (let i = 0; i < rows.length && !ing.outOfTime(); i += 50) {
    const batch = rows.slice(i, i + 50);
    const titles = batch.map((r) => decodeURIComponent(r.logo_page_url.split('/wiki/')[1]).replace(/_/g, ' '));
    try {
      const res = await ing.http.json<any>(
        `https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=extmetadata&iiextmetadatafilter=LicenseShortName|UsageTerms&titles=${encodeURIComponent(titles.join('|'))}`,
      );
      const norm = new Map<string, string>((res.query?.normalized ?? []).map((n: any) => [n.to, n.from]));
      const lic = new Map<string, string>();
      for (const p of Object.values<any>(res.query?.pages ?? {})) {
        const l = p.imageinfo?.[0]?.extmetadata?.LicenseShortName?.value;
        if (l) lic.set(norm.get(p.title) ?? p.title, String(l).replace(/<[^>]+>/g, ''));
      }
      const upd = batch.map((r, j) => ({ id: r.id, license: lic.get(titles[j]) ?? lic.get(titles[j].replace(/^File:/, 'File:')) })).filter((x) => x.license);
      if (upd.length) {
        await q(`update entities e set logo_license = x.license from jsonb_to_recordset($1::jsonb) as x(id bigint, license text) where e.id = x.id`, [JSON.stringify(upd)]);
        await q(
          `update provenance p set license = x.license from jsonb_to_recordset($1::jsonb) as x(id bigint, license text) where p.element_type = 'logo' and p.element_id = x.id`,
          [JSON.stringify(upd)],
        );
        updated += upd.length;
      }
    } catch (e) {
      ing.log(`Commons batch: ${(e as Error).message.slice(0, 100)}`);
    }
  }
  ing.stats.entitiesUpserted += updated;
}
