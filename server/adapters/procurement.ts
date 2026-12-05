import type { Ingestor } from '../ingest/core.js';
import { countryFromName } from './common.js';
import { isoDate, normName, num, titleCase } from '../ingest/normalize.js';

/* ---------------- USAspending ---------------- */

const AWARD_GROUPS = [
  { codes: ['A', 'B', 'C', 'D'], type: 'contract_procurement', label: 'contract' },
  { codes: ['02', '03', '04', '05'], type: 'grant_aid', label: 'grant' },
  { codes: ['07', '08'], type: 'loan_credit', label: 'loan' },
];

function agencyEntity(ing: Ingestor, name: string, url: string): string | null {
  return ing.entity({
    extKey: `usgov:${normName(name)}`,
    name,
    legalFormAbbrev: 'FED',
    legalFormLabel: 'Federal Agency',
    legalFormSourceUrl: 'https://www.wikidata.org/wiki/Q20857065',
    family: 'government_soe',
    classification: 'other',
    tags: ['us-government'],
    country: 'US',
    matchByName: true,
    prov: [{ url }],
  });
}

export async function runUsaspending(ing: Ingestor): Promise<void> {
  const end = new Date();
  const start = new Date(end.getTime() - (ing.mode === 'seed' ? 730 : 30) * 86400_000);
  const pages = ing.mode === 'seed' ? 10 : 2;
  for (const g of AWARD_GROUPS) {
    for (let page = 1; page <= pages && !ing.outOfTime(); page++) {
      const body = {
        filters: { award_type_codes: g.codes, time_period: [{ start_date: start.toISOString().slice(0, 10), end_date: end.toISOString().slice(0, 10) }] },
        fields: ['Award ID', 'Recipient Name', 'Award Amount', 'Loan Value', 'Awarding Agency', 'Start Date', 'Description', 'generated_internal_id', 'recipient_id'],
        limit: 100,
        page,
        sort: g.type === 'loan_credit' ? 'Loan Value' : 'Award Amount',
        order: 'desc',
      };
      const res = await ing.http.json<any>('https://api.usaspending.gov/api/v2/search/spending_by_award/', {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json' },
      });
      for (const r of res.results ?? []) {
        const url = `https://www.usaspending.gov/award/${r.generated_internal_id}`;
        const agency = r['Awarding Agency'];
        const recipient = r['Recipient Name'];
        if (!agency || !recipient || /multiple recipients|redacted/i.test(recipient)) continue;
        const a = agencyEntity(ing, agency, url);
        const b = ing.entity({
          extKey: `usasp:${r.recipient_id ?? normName(recipient)}`,
          name: titleCase(recipient),
          formHints: [recipient],
          classHints: [recipient, r.Description],
          tags: ['us-contractor'],
          matchByName: true,
          prov: [{ url }, { url: `https://www.usaspending.gov/recipient/${r.recipient_id ?? ''}/latest`, field: 'name' }],
        });
        if (!a || !b) continue;
        ing.interaction({
          extKey: `usasp:${r.generated_internal_id}`,
          source: a,
          target: b,
          type: g.type,
          amount: num(g.type === 'loan_credit' ? (r['Loan Value'] ?? r['Award Amount']) : r['Award Amount']),
          currency: 'USD',
          date: isoDate(r['Start Date']),
          description: `Federal ${g.label} ${r['Award ID']}: ${(r.Description ?? '').slice(0, 200)}`,
          confidence: 0.97,
          prov: [{ url }],
        });
      }
      await ing.maybeFlush(3000);
      if (!res.page_metadata?.hasNext) break;
    }
  }
  await ing.flush();
}

/* ---------------- AusTender (OCDS) ---------------- */

export async function runAustender(ing: Ingestor): Promise<void> {
  const days = ing.mode === 'seed' ? 45 : 3;
  const now = Date.now();
  for (let d = days; d >= 1 && !ing.outOfTime(); d--) {
    const s = new Date(now - d * 86400_000).toISOString().slice(0, 10);
    const e = new Date(now - (d - 1) * 86400_000).toISOString().slice(0, 10);
    let url: string | null = `https://api.tenders.gov.au/ocds/findByDates/contractPublished/${s}T00:00:00Z/${e}T00:00:00Z`;
    let guard = 0;
    while (url && guard++ < 20 && !ing.outOfTime()) {
      const res: any = await ing.http.json<any>(url).catch((err) => {
        if (String(err).includes('No Records')) return { releases: [] };
        throw err;
      });
      for (const rel of res.releases ?? []) {
        const parties: any[] = rel.parties ?? [];
        const buyer = parties.find((p) => (p.roles ?? []).some((r: string) => r === 'procuringEntity' || r === 'buyer'));
        const supplier = parties.find((p) => (p.roles ?? []).includes('supplier'));
        for (const c of rel.contracts ?? []) {
          if (!buyer?.name || !supplier?.name) continue;
          const rec = `https://api.tenders.gov.au/ocds/findById/${encodeURIComponent(c.id)}`;
          const abn = (supplier.additionalIdentifiers ?? []).find((x: any) => /ABN/i.test(x.scheme))?.id;
          const a = ing.entity({
            extKey: `au:agency:${normName(buyer.name)}`,
            name: buyer.name,
            legalFormAbbrev: 'GOV',
            legalFormLabel: 'Government Body',
            family: 'government_soe',
            classification: 'other',
            tags: ['au-government'],
            country: 'AU',
            matchByName: true,
            prov: [{ url: rec }],
          });
          const b = ing.entity({
            extKey: abn ? `abn:${abn}` : `au:sup:${normName(supplier.name)}`,
            name: titleCase(supplier.name),
            formHints: [supplier.name],
            classHints: [supplier.name, c.description],
            tags: ['au-contractor'],
            country: supplier.address?.countryName ? countryFromName(supplier.address.countryName) : 'AU',
            registryId: abn ? `abn:${abn}` : null,
            matchByName: true,
            prov: [{ url: rec }, ...(abn ? [{ url: `https://abr.business.gov.au/ABN/View?abn=${abn}`, field: 'registry_id' }] : [])],
          });
          if (!a || !b) continue;
          ing.interaction({
            extKey: `austender:${c.id}`,
            source: a,
            target: b,
            type: 'contract_procurement',
            amount: num(c.value?.amount),
            currency: c.value?.currency ?? 'AUD',
            date: isoDate(c.dateSigned ?? c.period?.startDate ?? rel.date),
            description: `AusTender ${c.id}: ${(c.description ?? '').slice(0, 200)}`,
            confidence: 0.97,
            prov: [{ url: rec }],
          });
        }
      }
      url = res.links?.next ?? null;
      await ing.maybeFlush(3000);
    }
  }
  await ing.flush();
}

/* ---------------- TED (EU) ---------------- */

const ISO3_TO_2: Record<string, string> = {
  AUT: 'AT', BEL: 'BE', BGR: 'BG', HRV: 'HR', CYP: 'CY', CZE: 'CZ', DNK: 'DK', EST: 'EE', FIN: 'FI', FRA: 'FR', DEU: 'DE', GRC: 'GR',
  HUN: 'HU', IRL: 'IE', ITA: 'IT', LVA: 'LV', LTU: 'LT', LUX: 'LU', MLT: 'MT', NLD: 'NL', POL: 'PL', PRT: 'PT', ROU: 'RO', SVK: 'SK',
  SVN: 'SI', ESP: 'ES', SWE: 'SE', NOR: 'NO', ISL: 'IS', CHE: 'CH', GBR: 'GB', LIE: 'LI', MKD: 'MK', SRB: 'RS', MNE: 'ME', ALB: 'AL', UKR: 'UA', MDA: 'MD', TUR: 'TR',
};

function firstLang(v: any): string | null {
  if (!v) return null;
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v[0] ?? null;
  const vals = Object.values<any>(v);
  const eng = v.eng ?? v.ENG;
  const x = eng ?? vals[0];
  return Array.isArray(x) ? (x[0] ?? null) : (x ?? null);
}
function allLang(v: any): string[] {
  if (!v) return [];
  if (typeof v === 'string') return [v];
  const vals = Object.values<any>(v).flat();
  return [...new Set(vals.map(String))];
}

export async function runTed(ing: Ingestor): Promise<void> {
  const days = ing.mode === 'seed' ? 21 : 2;
  const since = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10).replace(/-/g, '');
  const pages = ing.mode === 'seed' ? 16 : 3;
  for (let page = 1; page <= pages && !ing.outOfTime(); page++) {
    const res = await ing.http.json<any>('https://api.ted.europa.eu/v3/notices/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: `notice-type IN (can-standard can-social can-desg) AND publication-date>=${since} SORT BY publication-date DESC`,
        fields: ['publication-number', 'buyer-name', 'buyer-country', 'winner-name', 'total-value', 'result-value-notice', 'notice-title', 'publication-date'],
        limit: 250,
        page,
      }),
    });
    const notices: any[] = res.notices ?? [];
    if (!notices.length) break;
    for (const n of notices) {
      const pub = n['publication-number'];
      const buyer = firstLang(n['buyer-name']);
      const winners = allLang(n['winner-name']).slice(0, 5);
      if (!pub || !buyer || !winners.length) continue;
      const rec = `https://ted.europa.eu/en/notice/-/detail/${pub}`;
      const iso = ISO3_TO_2[(n['buyer-country'] ?? [])[0]] ?? null;
      const a = ing.entity({
        extKey: `ted:buyer:${iso ?? 'xx'}:${normName(buyer)}`,
        name: buyer,
        formHints: [buyer, 'public body'],
        family: 'government_soe',
        legalFormAbbrev: 'GOV',
        legalFormLabel: 'Public contracting authority',
        classification: 'other',
        tags: ['eu-buyer'],
        country: iso,
        matchByName: true,
        prov: [{ url: rec }],
      });
      if (!a) continue;
      const total = num(n['total-value']) ?? num(n['result-value-notice']);
      winners.forEach((w, i) => {
        const b = ing.entity({ extKey: `ted:winner:${normName(w)}`, name: w, formHints: [w], classHints: [w], tags: ['eu-contractor'], matchByName: true, prov: [{ url: rec }] });
        if (!b) return;
        ing.interaction({
          extKey: `ted:${pub}:${i}`,
          source: a,
          target: b,
          type: 'contract_procurement',
          amount: winners.length === 1 ? total : null,
          currency: 'EUR',
          date: isoDate(String(n['publication-date'] ?? '').slice(0, 10)),
          description: `TED award ${pub}: ${(firstLang(n['notice-title']) ?? '').slice(0, 200)}`,
          confidence: 0.95,
          prov: [{ url: rec }],
        });
      });
    }
    await ing.maybeFlush(3000);
  }
  await ing.flush();
}
