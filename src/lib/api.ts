export type Classification = 'financial' | 'tech' | 'un' | 'humanitarian' | 'media' | 'other';
export type Family = 'corporate' | 'government_soe' | 'ngo_charity' | 'fund_trust_pac' | 'other';

export interface GEntity {
  id: number;
  name: string;
  abbrev: string;
  form_label: string | null;
  form_url: string | null;
  family: Family;
  classification: Classification;
  tags: string[];
  country: string | null;
  logo_url: string | null;
  logo_page_url: string | null;
  logo_license: string | null;
  status: 'active' | 'dissolved';
  degree: number;
  wdeg: number;
  parent_id: number | null;
  record_url: string;
  source_id: string;
}

export interface GInteraction {
  id: number;
  s: number;
  t: number;
  type: number;
  amount: number | null;
  currency: string | null;
  date: string | null;
  conf: number;
  media: boolean;
  src: string;
  url: string;
}

export interface Graph {
  entities: GEntity[];
  interactions: GInteraction[];
  next_offset: number | null;
  totals: { entities_in_scope: number; interactions_in_scope: number };
  query_url: string;
  generated_at: string;
}

export interface Source {
  id: string;
  name: string;
  base_url: string;
  license: string;
  license_url: string | null;
  terms_url: string | null;
  update_frequency: string;
  interval_minutes: number;
  last_fetched: string | null;
  status: string;
  live_status: string;
  records_ingested: number;
  error_log: string | null;
  requires_key: boolean;
  key_env: string | null;
  requires_payment: boolean;
  is_free_verified: boolean;
  estimated_universe: string | null;
  notes: string | null;
}

export interface ChangeEvent {
  id: number;
  created_at: string;
  kind: 'entity' | 'interaction' | 'dissolution' | 'source_status';
  source_id: string | null;
  source_name: string | null;
  element_id: number | null;
  classification: string[] | null;
  summary: string;
  record_url: string | null;
  count: number;
}

export interface ProvRow {
  url: string;
  element_type: string;
  field: string;
  source_id: string;
  source_name: string;
  license: string | null;
  link_status: string;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (!res.ok) {
    let msg = `${res.status}`;
    try {
      msg = (await res.json()).error ?? msg;
    } catch {
      /* not json */
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export function qs(params: Record<string, string | number | boolean | null | undefined | (string | number)[]>): string {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === undefined || v === '' || v === false) continue;
    if (Array.isArray(v)) {
      if (v.length) u.set(k, v.join(','));
    } else u.set(k, String(v));
  }
  const s = u.toString();
  return s ? `?${s}` : '';
}

let sourcesCache: Promise<Source[]> | null = null;
export function getSources(force = false): Promise<Source[]> {
  if (!sourcesCache || force) sourcesCache = api<Source[]>('/api/sources');
  return sourcesCache;
}

export function fmtAmount(amount: number | null, currency?: string | null): string {
  if (amount == null) return 'not disclosed';
  const abs = Math.abs(amount);
  const s = abs >= 1e9 ? `${(amount / 1e9).toFixed(2)}B` : abs >= 1e6 ? `${(amount / 1e6).toFixed(2)}M` : abs >= 1e3 ? `${(amount / 1e3).toFixed(1)}k` : amount.toFixed(0);
  return `${s} ${currency ?? ''}`.trim();
}

export function timeAgo(iso: string | null): string {
  if (!iso) return 'never';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function countryName(code: string | null): string {
  if (!code) return '—';
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function downloadBlob(blob: Blob, filename: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export const CATEGORY_META: Record<string, { title: string; description: string }> = {
  all: { title: 'ALL', description: 'Every classification combined; vertices are the most-connected entities across all categories.' },
  financial: { title: 'FINANCIAL', description: 'Banks, central banks, funds, sovereign wealth funds, exchanges, insurers, development banks, regulators and credit agencies.' },
  tech: { title: 'TECH', description: 'Technology, semiconductor, software, telecom and data/AI companies, plus standards bodies and research institutes.' },
  un: { title: 'UN', description: 'The UN system (Secretariat, agencies, funds, programmes, specialised agencies, World Bank, IMF) and the states and bodies they fund or contract with.' },
  humanitarian: { title: 'HUMANITARIAN', description: 'NGOs, charities, relief agencies, foundations and their donors, with grant/aid flows from OCHA FTS and IATI.' },
  media: { title: 'MEDIA', description: 'News organisations, publishers, broadcasters and wire services, with their owners, parents and contracts from free ownership records.' },
};
