import type { Ingestor } from '../ingest/core.js';
import type { Classification, StructuralFamily } from '../../shared/legalForms.js';
import { anchor, countryEntity, countryFromName } from './common.js';
import { isoDate, num } from '../ingest/normalize.js';

/* ---------------- OCHA FTS ---------------- */

const FTS = 'https://api.hpc.tools/v1/public/fts';

function ftsOrgShape(o: any): { cls: Classification; family: StructuralFamily; abbrev?: string; label?: string; tags: string[] } {
  const types: string = [...(o.organizationTypes ?? []), ...(o.organizationSubTypes ?? [])].join(' ').toLowerCase();
  if (types.includes('un agencies')) return { cls: 'un', family: 'government_soe', abbrev: 'IGO', label: 'UN agency', tags: ['un'] };
  if (types.includes('multilateral')) return { cls: 'un', family: 'government_soe', abbrev: 'IGO', label: 'Multilateral organization', tags: ['un'] };
  if (types.includes('red cross')) return { cls: 'humanitarian', family: 'ngo_charity', abbrev: 'NGO', label: 'Red Cross / Red Crescent', tags: [] };
  if (types.includes('ngo')) return { cls: 'humanitarian', family: 'ngo_charity', abbrev: 'NGO', label: 'Non-Governmental Organization', tags: [] };
  if (types.includes('pooled fund')) return { cls: 'humanitarian', family: 'fund_trust_pac', abbrev: 'FUND', label: 'Pooled fund', tags: [] };
  if (types.includes('foundation')) return { cls: 'humanitarian', family: 'ngo_charity', abbrev: 'FDN', label: 'Foundation', tags: [] };
  if (types.includes('government')) return { cls: 'other', family: 'government_soe', abbrev: 'GOV', label: 'Government', tags: ['state'] };
  if (types.includes('private')) return { cls: 'other', family: 'corporate', tags: [] };
  return { cls: 'humanitarian', family: 'other', tags: [] };
}

function ftsEntity(ing: Ingestor, o: any, url: string): string | null {
  const shape = ftsOrgShape(o);
  const gov = /^(.*), Government of$/i.exec(o.name ?? '');
  if (gov && shape.family === 'government_soe') {
    const iso = countryFromName(gov[1]);
    if (iso) return countryEntity(ing, iso, url, ['humanitarian-donor']);
  }
  return ing.entity({
    extKey: `fts:org:${o.id}`,
    name: o.name,
    legalFormAbbrev: shape.abbrev ?? null,
    legalFormLabel: shape.label ?? null,
    family: shape.family,
    classification: shape.cls,
    formHints: [...(o.organizationTypes ?? []), ...(o.organizationSubTypes ?? [])],
    tags: ['humanitarian', ...shape.tags],
    matchByName: true,
    prov: [{ url }, { url: `https://fts.unocha.org/organizations/${o.id}/summary`, field: 'name' }],
  });
}

export async function runFts(ing: Ingestor): Promise<void> {
  const year = new Date().getUTCFullYear();
  const years = ing.mode === 'seed' ? [year, year - 1, year - 2] : [year];
  for (const y of years) {
    let page = 1;
    const maxPages = ing.mode === 'seed' ? 40 : 4;
    while (page <= maxPages && !ing.outOfTime()) {
      const res = await ing.http.json<any>(`${FTS}/flow?year=${y}&limit=1000&page=${page}`);
      const flows: any[] = res.data?.flows ?? [];
      if (!flows.length) break;
      for (const f of flows) {
        const src = (f.sourceObjects ?? []).find((o: any) => o.type === 'Organization');
        const dst = (f.destinationObjects ?? []).find((o: any) => o.type === 'Organization');
        if (!src || !dst || src.id === dst.id) continue;
        const url = `https://fts.unocha.org/flows/${f.id}`;
        const a = ftsEntity(ing, src, url);
        const b = ftsEntity(ing, dst, url);
        if (!a || !b) continue;
        const emergency = (f.destinationObjects ?? []).find((o: any) => o.type === 'Emergency' || o.type === 'Plan')?.name;
        ing.interaction({
          extKey: `fts:flow:${f.id}`,
          source: a,
          target: b,
          type: 'grant_aid',
          amount: num(f.amountUSD),
          currency: 'USD',
          date: isoDate(f.date),
          description: `${f.flowType ?? 'Flow'} (${f.status ?? 'reported'})${emergency ? ` — ${emergency}` : ''}: ${(f.description ?? '').slice(0, 200)}`,
          confidence: f.status === 'paid' ? 0.95 : f.status === 'commitment' ? 0.85 : 0.7,
          prov: [{ url }],
        });
      }
      await ing.maybeFlush(3000);
      if (flows.length < 1000) break;
      page++;
    }
  }
  await ing.flush();
}

/* ---------------- World Bank ---------------- */

const WB = 'https://search.worldbank.org/api/v2/projects';

export async function runWorldBank(ing: Ingestor): Promise<void> {
  const wb = anchor(ing, {
    extKey: 'anchor:worldbank',
    name: 'World Bank',
    aliases: ['International Bank for Reconstruction and Development', 'IBRD', 'IDA', 'World Bank Group'],
    legalFormAbbrev: 'IGO',
    legalFormLabel: 'Intergovernmental Organization (UN specialized agency)',
    family: 'government_soe',
    classification: 'un',
    tags: ['un', 'financial', 'development-bank'],
    country: 'US',
    prov: [{ url: 'https://www.worldbank.org/en/about' }],
  });
  const fl = 'id,project_name,countryshortname,countrycode,totalcommamt,boardapprovaldate,lendinginstr,projectfinancialtype,borrower,url,status';
  const rows = 500;
  const maxPages = ing.mode === 'seed' ? 24 : 2;
  for (let p = 0; p < maxPages && !ing.outOfTime(); p++) {
    const res = await ing.http.json<any>(`${WB}?format=json&rows=${rows}&os=${p * rows}&fl=${fl}&strdate=2005-01-01&srt=boardapprovaldate&order=desc`);
    const projects = Object.values<any>(res.projects ?? {});
    if (!projects.length) break;
    for (const pr of projects) {
      const amount = num(pr.totalcommamt);
      if (!amount) continue;
      const cc = Array.isArray(pr.countrycode) ? pr.countrycode[0] : pr.countrycode;
      const iso = /^[A-Z]{2}$/.test(cc ?? '') && !['1W', '3A', '4E', '6A', '7B', '8S', '1A', '4A', '3E', '3S', '5M', '6C'].includes(cc) ? cc : countryFromName(Array.isArray(pr.countryshortname) ? pr.countryshortname[0] : pr.countryshortname);
      const url = pr.url ?? `https://projects.worldbank.org/en/projects-operations/project-detail/${pr.id}`;
      const target = countryEntity(ing, iso, url, ['un-counterparty']);
      if (!target) continue;
      const fin = String(pr.projectfinancialtype ?? '').toLowerCase();
      const isGrant = fin.includes('grant') && !fin.includes('ibrd') && !fin.includes('ida,');
      ing.interaction({
        extKey: `wb:${pr.id}`,
        source: wb,
        target,
        type: isGrant ? 'grant_aid' : 'loan_credit',
        amount,
        currency: 'USD',
        date: isoDate(pr.boardapprovaldate),
        description: `${pr.project_name} — ${pr.lendinginstr ?? ''} (${pr.projectfinancialtype ?? ''}; borrower: ${pr.borrower ?? 'n/a'})`,
        confidence: 0.95,
        prov: [{ url }],
      });
    }
    await ing.maybeFlush(3000);
  }
  await ing.flush();
}

/* ---------------- IATI (free key) ---------------- */

export async function runIati(ing: Ingestor): Promise<void> {
  const key = process.env.IATI_API_KEY!;
  const rows = ing.mode === 'seed' ? 1000 : 300;
  const pages = ing.mode === 'seed' ? 5 : 1;
  for (let p = 0; p < pages && !ing.outOfTime(); p++) {
    const url = `https://api.iatistandard.org/datastore/transaction/select?q=transaction_type_code:(2 OR 3) AND transaction_receiver_org_narrative:[* TO *]&fl=iati_identifier,reporting_org_ref,reporting_org_narrative,transaction_receiver_org_narrative,transaction_receiver_org_ref,transaction_value,transaction_value_currency,transaction_value_value_date,transaction_type_code&rows=${rows}&start=${p * rows}&sort=transaction_value_value_date desc&wt=json`;
    const res = await ing.http.json<any>(url, { headers: { 'Ocp-Apim-Subscription-Key': key } });
    for (const d of res.response?.docs ?? []) {
      const reporter = (d.reporting_org_narrative ?? [])[0];
      const receiver = (d.transaction_receiver_org_narrative ?? [])[0];
      if (!reporter || !receiver) continue;
      const rec = `https://d-portal.org/ctrack.html#view=act&aid=${encodeURIComponent(d.iati_identifier)}`;
      const a = ing.entity({ extKey: `iati:org:${d.reporting_org_ref ?? reporter}`, name: reporter, classHints: [reporter, 'development aid'], tags: ['humanitarian'], matchByName: true, prov: [{ url: rec }] });
      const recvRef = (d.transaction_receiver_org_ref ?? [])[0];
      const b = ing.entity({ extKey: `iati:org:${recvRef ?? receiver}`, name: receiver, classHints: [receiver], tags: ['humanitarian'], matchByName: true, prov: [{ url: rec }] });
      if (!a || !b) continue;
      ing.interaction({
        extKey: `iati:${d.iati_identifier}:${recvRef ?? receiver}:${d.transaction_value_value_date?.[0] ?? ''}:${d.transaction_value?.[0] ?? ''}`,
        source: a,
        target: b,
        type: 'grant_aid',
        amount: num(d.transaction_value?.[0]),
        currency: d.transaction_value_currency?.[0] ?? 'USD',
        date: isoDate(d.transaction_value_value_date?.[0]),
        description: `IATI ${String(d.transaction_type_code?.[0]) === '2' ? 'commitment' : 'disbursement'} — activity ${d.iati_identifier}`,
        confidence: 0.85,
        prov: [{ url: rec }],
      });
    }
    await ing.maybeFlush(3000);
  }
  await ing.flush();
}
