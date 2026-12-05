import { useEffect, useState } from 'react';
import { api, countryName } from '../lib/api';
import { INTERACTION_TYPES } from '../../shared/interactionTypes';
import { LEGAL_FORM_RULES, FALLBACK_FORM } from '../../shared/legalForms';

export interface Filters {
  classification: string;
  country: string;
  legal_form: string;
  types: number[];
  from: string;
  to: string;
}

export const EMPTY_FILTERS: Filters = { classification: '', country: '', legal_form: '', types: [], from: '', to: '' };

let countriesCache: Promise<{ country: string; entities: number }[]> | null = null;

export function FilterBar({ value, onChange, showClassification }: { value: Filters; onChange: (f: Filters) => void; showClassification?: boolean }) {
  const [countries, setCountries] = useState<{ country: string; entities: number }[]>([]);
  useEffect(() => {
    countriesCache ??= api('/api/countries');
    countriesCache.then(setCountries).catch(() => {});
  }, []);
  const set = (patch: Partial<Filters>) => onChange({ ...value, ...patch });
  return (
    <div className="row wrap" style={{ gap: 10 }}>
      <span className="mono tiny">FILTER</span>
      {showClassification && (
        <select value={value.classification} onChange={(e) => set({ classification: e.target.value })} aria-label="Classification">
          <option value="">all classifications</option>
          {['financial', 'tech', 'un', 'humanitarian', 'media', 'other'].map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      )}
      <select value={value.country} onChange={(e) => set({ country: e.target.value })} aria-label="Country">
        <option value="">all countries</option>
        {countries.map((c) => <option key={c.country} value={c.country}>{countryName(c.country)} ({c.entities})</option>)}
      </select>
      <select value={value.legal_form} onChange={(e) => set({ legal_form: e.target.value })} aria-label="Legal form">
        <option value="">all legal forms</option>
        {[...LEGAL_FORM_RULES, FALLBACK_FORM].map((f) => <option key={f.abbrev + f.label} value={f.abbrev}>{f.abbrev} — {f.label}</option>)}
      </select>
      <select value={value.types.length === 1 ? String(value.types[0]) : ''} onChange={(e) => set({ types: e.target.value ? [Number(e.target.value)] : [] })} aria-label="Interaction type">
        <option value="">all interaction types</option>
        {INTERACTION_TYPES.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
      <label className="row tiny">from <input type="date" value={value.from} onChange={(e) => set({ from: e.target.value })} /></label>
      <label className="row tiny">to <input type="date" value={value.to} onChange={(e) => set({ to: e.target.value })} /></label>
      <button className="ghost tiny" onClick={() => onChange(EMPTY_FILTERS)}>reset</button>
    </div>
  );
}
