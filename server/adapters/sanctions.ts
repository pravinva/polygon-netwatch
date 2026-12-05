import type { Ingestor } from '../ingest/core.js';
import { anchor, countryFromName, csvObjects, parseCsv } from './common.js';
import { isoDate, titleCase } from '../ingest/normalize.js';

const OFAC_BASE = 'https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports';

export async function runOfac(ing: Ingestor): Promise<void> {
  const [sdn, add, alt] = await Promise.all([
    ing.http.text(`${OFAC_BASE}/SDN.CSV`),
    ing.http.text(`${OFAC_BASE}/ADD.CSV`),
    ing.http.text(`${OFAC_BASE}/ALT.CSV`),
  ]);
  const country = new Map<string, string>();
  for (const r of parseCsv(add)) {
    if (r.length < 5 || country.has(r[0])) continue;
    const iso = countryFromName(r[4]?.replace(/-0-/g, '').trim());
    if (iso) country.set(r[0], iso);
  }
  const aliases = new Map<string, string[]>();
  for (const r of parseCsv(alt)) {
    if (r.length < 4) continue;
    const n = r[3]?.replace(/-0-/g, '').trim();
    if (!n) continue;
    if (!aliases.has(r[0])) aliases.set(r[0], []);
    aliases.get(r[0])!.push(titleCase(n));
  }
  const ofac = anchor(ing, {
    extKey: 'anchor:ofac',
    name: 'Office of Foreign Assets Control',
    aliases: ['OFAC', 'US Treasury OFAC'],
    legalFormAbbrev: 'FED',
    legalFormLabel: 'Federal Agency',
    family: 'government_soe',
    classification: 'financial',
    tags: ['regulator', 'sanctions'],
    country: 'US',
    prov: [{ url: 'https://ofac.treasury.gov/' }],
  });
  let n = 0;
  for (const r of parseCsv(sdn)) {
    if (r.length < 4) continue;
    const [entNum, rawName, sdnType, program] = r;
    if (sdnType.replace(/-0-/g, '').trim() !== '') continue; // entities only (individuals, vessels, aircraft excluded)
    const name = titleCase(rawName.trim());
    const url = `https://sanctionssearch.ofac.treas.gov/Details.aspx?id=${entNum}`;
    const remarks = r[11]?.replace(/-0-/g, '').trim();
    const key = ing.entity({
      extKey: `ofac:${entNum}`,
      name,
      aliases: aliases.get(entNum) ?? [],
      formHints: [rawName, remarks],
      classHints: [rawName],
      tags: ['sanctions'],
      country: country.get(entNum) ?? null,
      matchByName: true,
      prov: [{ url }, { url, field: 'name' }, ...(country.get(entNum) ? [{ url, field: 'country' }] : [])],
    });
    if (!key) continue;
    ing.interaction({
      extKey: `ofac:sdn:${entNum}`,
      source: ofac,
      target: key,
      type: 'sanction',
      description: `OFAC SDN listing, programme ${program.replace(/-0-/g, '').trim() || 'n/a'}`,
      confidence: 0.98,
      prov: [{ url }],
    });
    if (++n % 2000 === 0) await ing.maybeFlush(1);
  }
  await ing.flush();
}

const EU_CSV = 'https://webgate.ec.europa.eu/fsd/fsf/public/files/csvFullSanctionsList_1_1/content?token=dG9rZW4tMjAxNw';

export async function runEu(ing: Ingestor): Promise<void> {
  const text = await ing.http.text(EU_CSV);
  const rows = csvObjects(text, ';');
  const council = anchor(ing, {
    extKey: 'anchor:eu-council',
    name: 'Council of the European Union',
    aliases: ['EU Council'],
    legalFormAbbrev: 'IGO',
    legalFormLabel: 'Intergovernmental Organization',
    family: 'government_soe',
    classification: 'other',
    tags: ['regulator', 'sanctions'],
    country: 'BE',
    prov: [{ url: 'https://www.consilium.europa.eu/' }],
  });
  const byId = new Map<string, Record<string, string>[]>();
  for (const r of rows) {
    if (r.Entity_SubjectType_ClassificationCode !== 'enterprise' && r.Entity_SubjectType !== 'E' && r.Entity_SubjectType_ClassificationCode !== 'E') continue;
    if (!byId.has(r.Entity_LogicalId)) byId.set(r.Entity_LogicalId, []);
    byId.get(r.Entity_LogicalId)!.push(r);
  }
  for (const [id, rs] of byId) {
    const names = [...new Set(rs.map((r) => r.NameAlias_WholeName).filter(Boolean))];
    if (!names.length) continue;
    const first = rs[0];
    const regUrl = rs.map((r) => r.Entity_Regulation_PublicationUrl).find((u) => /^https?:/.test(u)) ?? 'https://www.sanctionsmap.eu/#/main';
    const iso = rs.map((r) => r.Address_CountryIso2Code).find((c) => /^[A-Z]{2}$/.test(c)) ?? null;
    const key = ing.entity({
      extKey: `eu:${id}`,
      name: names[0],
      aliases: names.slice(1),
      formHints: names,
      classHints: names,
      tags: ['sanctions'],
      country: iso,
      matchByName: true,
      prov: [{ url: regUrl }, { url: regUrl, field: 'name' }, { url: 'https://www.sanctionsmap.eu/#/main', field: 'programme' }],
    });
    if (!key) continue;
    ing.interaction({
      extKey: `eu:fsf:${id}`,
      source: council,
      target: key,
      type: 'sanction',
      date: isoDate(first.Entity_DesignationDate || first.Entity_Regulation_EntryIntoForceDate),
      description: `EU restrictive measures, programme ${first.Entity_Regulation_Programme || 'n/a'} (${first.Entity_Regulation_NumberTitle || ''})`.trim(),
      confidence: 0.98,
      prov: [{ url: regUrl }],
    });
  }
  await ing.flush();
}
