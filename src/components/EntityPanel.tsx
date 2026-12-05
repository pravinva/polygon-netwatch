import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { api, countryName, fmtAmount } from '../lib/api';
import { TYPE_BY_ID } from '../../shared/interactionTypes';
import { FAMILY_SHAPES } from '../../shared/legalForms';
import { EntityBadge } from './chart/Badge';

interface Detail {
  id: number;
  name: string;
  abbrev: string;
  form_label: string | null;
  form_url: string | null;
  family: any;
  classification: string;
  tags: string[];
  country: string | null;
  logo_url: string | null;
  logo_page_url: string | null;
  logo_license: string | null;
  status: string;
  degree: number;
  aliases: string[];
  lei: string | null;
  wikidata_qid: string | null;
  registry_id: string | null;
  website: string | null;
  dissolved_on: string | null;
  parent: { id: number; name: string } | null;
  provenance: { element_type: string; field: string; url: string; link_status: string; license: string | null; source_name: string; retrieved_at: string }[];
  interactions: { id: number; type: number; amount: number | null; currency: string | null; date: string | null; description: string | null; conf: number; media: boolean; source_name: string; url: string; direction: string; other_id: number; other_name: string }[];
}

const FIELD_LABEL: Record<string, string> = { '*': 'existence', name: 'name', legal_form: 'legal form', country: 'country', lei: 'LEI', website: 'website', status: 'status', logo: 'logo', registry_id: 'registry ID', parent: 'parent', jurisdiction: 'jurisdiction', programme: 'programme' };

function Src({ url, label }: { url: string; label?: string }) {
  return <a className="src-link" href={url} target="_blank" rel="noopener noreferrer">{label ?? 'source'} ↗</a>;
}

export function EntityPanel({ id, onClose, onFocus }: { id: number; onClose: () => void; onFocus?: (id: number) => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setD(null);
    setErr(null);
    api<Detail>(`/api/entities/${id}`).then(setD).catch((e) => setErr(e.message));
  }, [id]);

  const provFor = (field: string) => d?.provenance.filter((p) => (field === 'logo' ? p.element_type === 'logo' : p.field === field && p.element_type !== 'logo')) ?? [];
  const attr = (label: string, value: React.ReactNode, field: string) => {
    if (value === null || value === undefined || value === '') return null;
    const prov = provFor(field);
    return (
      <>
        <dt>{label}</dt>
        <dd>
          {value}{' '}
          {prov.map((p, i) => <Src key={i} url={p.url} label={p.source_name} />)}
        </dd>
      </>
    );
  };

  return (
    <aside className="side-panel" aria-label="Entity details">
      <div className="panel-head">
        <h3 className="grow">Entity</h3>
        {onFocus && d && <button className="tiny" onClick={() => onFocus(d.id)}>Show network</button>}
        <button className="ghost" onClick={onClose} aria-label="Close"><X size={16} /></button>
      </div>
      <div className="panel-body">
        {err && <p>Could not load: {err}</p>}
        {!d && !err && <p className="muted">Loading…</p>}
        {d && (
          <div className="stack">
            <div className="row" style={{ gap: 12 }}>
              <EntityBadge size={56} abbrev={d.abbrev} family={d.family} logoUrl={d.logo_url} mode="full" title={d.name} />
              <div>
                <h2 style={{ textTransform: 'none', fontSize: 16 }}>{d.name}</h2>
                <div className="small muted">{d.status === 'dissolved' ? `DISSOLVED${d.dissolved_on ? ' ' + d.dissolved_on : ''} · ` : ''}{d.classification} · degree {d.degree}</div>
              </div>
            </div>
            <dl className="kv">
              {attr('Legal form', <>{d.form_label ?? d.abbrev} ({d.abbrev}) {d.form_url && <Src url={d.form_url} label="definition" />}</>, 'legal_form')}
              {attr('Family', FAMILY_SHAPES[d.family as keyof typeof FAMILY_SHAPES]?.label, 'family')}
              {attr('Country', countryName(d.country), 'country')}
              {attr('LEI', d.lei, 'lei')}
              {attr('Registry', d.registry_id, 'registry_id')}
              {attr('Website', d.website && <a href={d.website} target="_blank" rel="noopener noreferrer">{d.website.replace(/^https?:\/\//, '')}</a>, 'website')}
              {d.parent && (
                <>
                  <dt>Parent</dt>
                  <dd><button className="ghost tiny" onClick={() => onFocus?.(d.parent!.id)}>{d.parent.name}</button></dd>
                </>
              )}
              {d.aliases?.length ? (<><dt>Aliases</dt><dd className="small">{d.aliases.slice(0, 8).join('; ')}</dd></>) : null}
              <dt>Logo</dt>
              <dd className="small">
                {d.logo_url ? (
                  <>Wikimedia Commons file{d.logo_license ? `, ${d.logo_license}` : ''} {d.logo_page_url && <Src url={d.logo_page_url} label="file page" />}</>
                ) : (
                  <>Generated monogram “{d.abbrev}” {d.form_url && <Src url={d.form_url} label="abbreviation source" />}</>
                )}
              </dd>
            </dl>
            <div>
              <h3>Sources for this entity</h3>
              <ul className="feed" style={{ maxHeight: 200 }}>
                {d.provenance.map((p, i) => (
                  <li key={i}>
                    <span className="mono tiny">{FIELD_LABEL[p.field] ?? p.field}</span> · {p.source_name}{p.license ? ` (${p.license})` : ''} · <Src url={p.url} label={p.link_status === 'archived' ? 'archived copy' : 'record'} />
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3>Interactions ({d.interactions.length})</h3>
              <ul className="feed">
                {d.interactions.map((it) => {
                  const t = TYPE_BY_ID[it.type];
                  return (
                    <li key={it.id}>
                      <div className="row">
                        <svg width="22" height="8" aria-hidden><line x1="0" y1="4" x2="22" y2="4" stroke="var(--casing)" strokeWidth="5" /><line x1="0" y1="4" x2="22" y2="4" stroke={t.hex} strokeWidth="3" strokeDasharray={t.dash.join(' ')} /></svg>
                        <span className="mono tiny">{t.name}</span>
                      </div>
                      <div>
                        {it.direction === 'out' ? '→ ' : '← '}
                        <button className="ghost tiny" style={{ padding: '2px 4px' }} onClick={() => onFocus?.(it.other_id)}>{it.other_name}</button>
                      </div>
                      <div className="tiny muted">{it.date ?? 'undated'} · {fmtAmount(it.amount, it.currency)} · conf {Math.round(it.conf * 100)}%{it.media ? ' · media-reported' : ''}</div>
                      {it.description && <div className="tiny">{it.description}</div>}
                      <div className="tiny">Source: {it.source_name} · <Src url={it.url} label="original record" /></div>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
