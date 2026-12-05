const SUFFIXES = [
  'incorporated', 'inc', 'corporation', 'corp', 'company', 'co', 'limited', 'ltd', 'plc', 'llc', 'l l c', 'lp', 'llp',
  'ag', 'gmbh', 'sa', 's a', 'spa', 'nv', 'bv', 'se', 'kk', 'ab', 'asa', 'pty', 'holdings', 'holding', 'group', 'the',
];

export function normName(name: string): string {
  let s = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let changed = true;
  while (changed) {
    changed = false;
    for (const suf of SUFFIXES) {
      if (s.endsWith(' ' + suf)) {
        s = s.slice(0, -suf.length - 1).trim();
        changed = true;
      }
      if (s.startsWith('the ')) {
        s = s.slice(4);
        changed = true;
      }
    }
  }
  return s;
}

export function titleCase(s: string): string {
  if (s !== s.toUpperCase()) return s;
  return s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

export function isoDate(v: unknown): string | null {
  if (!v) return null;
  const s = String(v).replace(/^\+/, '');
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) {
    // Wikidata encodes year/month precision as -00; clamp to a valid calendar date.
    const y = Number(m[1]);
    const mo = Math.min(12, Math.max(1, Number(m[2]) || 1));
    const dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    const d = Math.min(dim, Math.max(1, Number(m[3]) || 1));
    if (y < 1000) return null;
    return `${m[1]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  const y = s.match(/^\+?(\d{4})$/);
  if (y) return `${y[1]}-01-01`;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}

export function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[^0-9.\-eE]/g, ''));
  return Number.isFinite(n) ? n : null;
}

const ALIASES: Record<string, string> = {
  'russian federation': 'RU', 'russia': 'RU', 'iran islamic republic of': 'IR', 'iran': 'IR', 'syrian arab republic': 'SY',
  'viet nam': 'VN', 'turkiye': 'TR', 'turkey': 'TR', 'korea democratic people s republic of': 'KP', 'north korea': 'KP',
  'korea republic of': 'KR', 'republic of korea': 'KR', 'south korea': 'KR', 'korea': 'KR', 'congo democratic republic of': 'CD',
  'democratic republic of the congo': 'CD', 'congo dem rep': 'CD', 'congo rep': 'CG', 'congo republic of': 'CG', 'lao pdr': 'LA',
  'lao people s democratic republic': 'LA', 'laos': 'LA', 'united states': 'US', 'united states of america': 'US', 'usa': 'US',
  'united kingdom': 'GB', 'uk': 'GB', 'great britain': 'GB', 'bolivia plurinational state of': 'BO', 'venezuela bolivarian republic of': 'VE',
  'venezuela rb': 'VE', 'tanzania united republic of': 'TZ', 'egypt arab rep': 'EG', 'yemen rep': 'YE', 'gambia the': 'GM',
  'bahamas the': 'BS', 'micronesia fed sts': 'FM', 'kyrgyz republic': 'KG', 'slovak republic': 'SK', 'czech republic': 'CZ',
  'czechia': 'CZ', 'cote d ivoire': 'CI', 'ivory coast': 'CI', 'occupied palestinian territory': 'PS', 'west bank and gaza': 'PS',
  'palestine': 'PS', 'state of palestine': 'PS', 'moldova republic of': 'MD', 'burma': 'MM', 'myanmar': 'MM', 'cabo verde': 'CV',
  'eswatini': 'SZ', 'swaziland': 'SZ', 'north macedonia': 'MK', 'taiwan': 'TW', 'hong kong': 'HK', 'macau': 'MO', 'kosovo': 'XK',
  'st lucia': 'LC', 'st vincent and the grenadines': 'VC', 'st kitts and nevis': 'KN', 'sao tome and principe': 'ST',
};

let NAME_TO_ISO: Map<string, string> | null = null;

function plain(s: string): string {
  return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function countryToIso(name: string | null | undefined): string | null {
  if (!name) return null;
  if (/^[A-Z]{2}$/.test(name)) return name;
  if (!NAME_TO_ISO) {
    NAME_TO_ISO = new Map();
    const dn = new Intl.DisplayNames(['en'], { type: 'region' });
    for (let a = 65; a <= 90; a++)
      for (let b = 65; b <= 90; b++) {
        const code = String.fromCharCode(a, b);
        try {
          const n = dn.of(code);
          if (n && n !== code) NAME_TO_ISO.set(plain(n), code);
        } catch {
          /* not a region */
        }
      }
  }
  const p = plain(name);
  return ALIASES[p] ?? NAME_TO_ISO.get(p) ?? null;
}

export function isoToCountryName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}
