import type { Ingestor, EntityIn } from '../ingest/core.js';
import { countryToIso, isoToCountryName } from '../ingest/normalize.js';

/** Minimal RFC 4180 CSV parser (handles quotes, escaped quotes, newlines in fields). */
export function parseCsv(text: string, delimiter = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === delimiter) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function csvObjects(text: string, delimiter = ','): Record<string, string>[] {
  const rows = parseCsv(text.replace(/^\uFEFF/, ''), delimiter);
  const header = rows.shift() ?? [];
  return rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

/** A sovereign state as an entity; merges with the Wikidata country item by name + ISO code. */
export function countryEntity(ing: Ingestor, iso: string | null, provUrl: string, tags: string[] = []): string | null {
  if (!iso) return null;
  return ing.entity({
    extKey: `country:${iso}`,
    name: isoToCountryName(iso),
    legalFormAbbrev: 'STATE',
    legalFormLabel: 'Sovereign State',
    legalFormSourceUrl: 'https://www.wikidata.org/wiki/Q3624078',
    family: 'government_soe',
    classification: 'other',
    tags: ['state', ...tags],
    country: iso,
    matchByName: true,
    prov: [{ url: provUrl }],
  });
}

export function countryFromName(name: string | null | undefined): string | null {
  return countryToIso(name);
}

export function anchor(ing: Ingestor, e: Omit<EntityIn, 'matchByName'>): string {
  const k = ing.entity({ ...e, matchByName: true });
  if (!k) throw new Error(`anchor entity ${e.extKey} rejected`);
  return k;
}

export function jurisdictionToIso(j: string | null | undefined): string | null {
  if (!j) return null;
  const s = j.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  for (const st of ['delaware', 'new york', 'california', 'nevada', 'texas', 'new jersey', 'illinois', 'massachusetts', 'florida', 'washington', 'ohio', 'pennsylvania', 'georgia', 'michigan', 'minnesota', 'virginia', 'maryland', 'colorado', 'north carolina', 'connecticut', 'wisconsin', 'missouri', 'indiana', 'tennessee', 'arizona', 'oregon', 'utah', 'puerto rico', 'district of columbia']) {
    if (s === st || s.endsWith(' ' + st) || s.startsWith(st + ' ')) return 'US';
  }
  if (/united states|u s a|^us$|^usa$/.test(s)) return 'US';
  if (/england|wales|scotland|northern ireland|united kingdom/.test(s)) return 'GB';
  return countryToIso(j) ?? countryToIso(s.split(' ').slice(-1)[0]);
}

/** Strip HTML tags/entities to text. */
export function htmlText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/tr>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#8217;|&rsquo;/g, "'")
    .replace(/&#\d+;|&[a-z]+;/g, ' ')
    .replace(/[ \t]+/g, ' ');
}
