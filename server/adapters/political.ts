import type { Ingestor } from '../ingest/core.js';
import { isoDate, normName, num, titleCase } from '../ingest/normalize.js';

/* ---------------- FEC (PACs and their contributions) ---------------- */

const FEC = 'https://api.open.fec.gov/v1';
const CMTE_DEF = 'https://www.fec.gov/help-candidates-and-committees/registering-pac/types-nonconnected-pacs/';

function committee(ing: Ingestor, id: string, name: string, isPac: boolean): string | null {
  const page = `https://www.fec.gov/data/committee/${id}/`;
  return ing.entity({
    extKey: `fec:${id}`,
    name: titleCase(name),
    legalFormAbbrev: isPac ? 'PAC' : 'CMTE',
    legalFormLabel: isPac ? 'Political Action Committee' : 'Political committee (FEC-registered)',
    legalFormSourceUrl: isPac ? 'https://www.wikidata.org/wiki/Q1062083' : CMTE_DEF,
    family: 'fund_trust_pac',
    classification: 'other',
    tags: ['political'],
    country: 'US',
    registryId: `fec:${id}`,
    prov: [{ url: page }, { url: page, field: 'name' }],
  });
}

/** "ACME CORPORATION POLITICAL ACTION COMMITTEE (ACME PAC)" → "ACME CORPORATION". */
function sponsorName(pacName: string): string | null {
  const s = pacName
    .replace(/\(.*?\)/g, '')
    .split(/\b(EMPLOYEES?'?|POLITICAL ACTION COMMITTEE|POLITICAL ACTION|GOOD GOVERNMENT|PAC\b|FEDERAL PAC|FUND FOR)/i)[0]
    .replace(/[,\-–\s]+$/, '')
    .trim();
  return s.length >= 3 && s.split(' ').length <= 8 ? s : null;
}

export async function runFec(ing: Ingestor): Promise<void> {
  const key = process.env.FEC_API_KEY || 'DEMO_KEY';
  const cycle = new Date().getUTCFullYear() % 2 === 0 ? new Date().getUTCFullYear() : new Date().getUTCFullYear() + 1;
  const pacLimit = key === 'DEMO_KEY' ? 12 : ing.mode === 'seed' ? 150 : 30;
  const totals = await ing.http.json<any>(`${FEC}/totals/pac/?api_key=${key}&cycle=${cycle}&sort=-receipts&per_page=100&organization_type=C`);
  const pacs = (totals.results ?? []).filter((r: any) => r.committee_type === 'Q' || r.committee_type === 'N').slice(0, pacLimit);
  for (const p of pacs) {
    if (ing.outOfTime()) break;
    const pac = committee(ing, p.committee_id, p.committee_name, true);
    if (!pac) continue;
    const sponsor = sponsorName(p.committee_name);
    const page = `https://www.fec.gov/data/committee/${p.committee_id}/`;
    if (sponsor && p.organization_type === 'C') {
      const s = ing.entity({
        extKey: `fec:sponsor:${normName(sponsor)}`,
        name: titleCase(sponsor),
        formHints: [sponsor],
        classHints: [sponsor],
        tags: ['political'],
        country: 'US',
        matchByName: true,
        prov: [{ url: page }],
      });
      if (s)
        ing.interaction({
          extKey: `fec:connected:${p.committee_id}`,
          source: s,
          target: pac,
          type: 'pac_donation',
          description: 'Connected (sponsoring) organization of this PAC per FEC registration',
          confidence: 0.75,
          prov: [{ url: page }],
        });
    }
    try {
      const sb = await ing.http.json<any>(
        `${FEC}/schedules/schedule_b/?api_key=${key}&committee_id=${p.committee_id}&two_year_transaction_period=${cycle}&sort=-disbursement_amount&per_page=${key === 'DEMO_KEY' ? 20 : 60}`,
      );
      for (const d of sb.results ?? []) {
        if (!d.recipient_name || !/CONTRIBUTION|DONATION/i.test(d.disbursement_description ?? 'CONTRIBUTION')) continue;
        const rec = d.recipient_committee_id
          ? committee(ing, d.recipient_committee_id, d.recipient_name, false)
          : ing.entity({ extKey: `fec:recipient:${normName(d.recipient_name)}`, name: titleCase(d.recipient_name), legalFormAbbrev: 'CMTE', legalFormLabel: 'Political committee (FEC-registered)', legalFormSourceUrl: CMTE_DEF, family: 'fund_trust_pac', classification: 'other', tags: ['political'], country: 'US', prov: [{ url: d.pdf_url ?? page }] });
        if (!rec) continue;
        ing.interaction({
          extKey: `fec:sb:${d.sub_id ?? d.transaction_id}`,
          source: pac,
          target: rec,
          type: 'pac_donation',
          amount: num(d.disbursement_amount),
          currency: 'USD',
          date: isoDate(d.disbursement_date),
          description: `${d.disbursement_description ?? 'Contribution'} (FEC Schedule B)`,
          confidence: 0.97,
          prov: [{ url: d.pdf_url ?? `${page}?tab=spending` }],
        });
      }
    } catch (e) {
      ing.log(`FEC schedule B ${p.committee_id}: ${(e as Error).message.slice(0, 100)}`);
    }
  }
  await ing.flush();
}

/* ---------------- US Senate LDA (lobbying) ---------------- */

export async function runLda(ing: Ingestor): Promise<void> {
  const key = process.env.LDA_API_KEY;
  const headers: Record<string, string> = key ? { Authorization: `Token ${key}` } : {};
  const year = new Date().getUTCFullYear();
  let url: string | null = `https://lda.senate.gov/api/v1/filings/?filing_year=${year}&ordering=-dt_posted&page_size=25`;
  const pages = ing.mode === 'seed' ? 40 : 4;
  for (let p = 0; p < pages && url && !ing.outOfTime(); p++) {
    const res: any = await ing.http.json<any>(url, { headers });
    for (const f of res.results ?? []) {
      const rec = f.filing_document_url ?? `https://lda.senate.gov/filings/public/filing/${f.filing_uuid}/print/`;
      const reg = f.registrant?.name;
      const cli = f.client?.name;
      if (!reg || !cli) continue;
      const registrant = ing.entity({ extKey: `lda:reg:${f.registrant.id}`, name: titleCase(reg), formHints: [reg], classHints: [reg], tags: ['lobbying'], country: 'US', matchByName: true, prov: [{ url: rec }] });
      const client = ing.entity({ extKey: `lda:cli:${normName(cli)}`, name: titleCase(cli), formHints: [cli], classHints: [cli, f.client?.general_description], tags: ['lobbying'], matchByName: true, prov: [{ url: rec }] });
      if (!registrant || !client) continue;
      if (registrant !== client)
        ing.interaction({
          extKey: `lda:${f.filing_uuid}`,
          source: client,
          target: registrant,
          type: 'lobbying',
          amount: num(f.income) ?? num(f.expenses),
          currency: 'USD',
          date: isoDate(f.dt_posted),
          description: `LDA ${f.filing_type_display ?? f.filing_type}: lobbying engagement (${f.filing_period_display ?? ''} ${f.filing_year})`,
          confidence: 0.95,
          prov: [{ url: rec }],
        });
      const targets = new Set<string>();
      for (const act of f.lobbying_activities ?? []) for (const g of act.government_entities ?? []) if (g?.name) targets.add(g.name);
      for (const g of [...targets].slice(0, 6)) {
        const ge = ing.entity({ extKey: `usgov:${normName(g)}`, name: titleCase(g), legalFormAbbrev: 'FED', legalFormLabel: 'Federal government body', family: 'government_soe', classification: 'other', tags: ['us-government'], country: 'US', matchByName: true, prov: [{ url: rec }] });
        if (ge)
          ing.interaction({
            extKey: `lda:${f.filing_uuid}:${normName(g)}`,
            source: client,
            target: ge,
            type: 'lobbying',
            date: isoDate(f.dt_posted),
            description: `Lobbied ${g} via ${titleCase(reg)} (LDA filing)`,
            confidence: 0.9,
            prov: [{ url: rec }],
          });
      }
    }
    url = res.next ?? null;
    await ing.maybeFlush(2000);
  }
  await ing.flush();
}
