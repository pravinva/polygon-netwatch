import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Wrench, Plus, Trash2, Save, Share2, Sparkles } from 'lucide-react';
import { api, countryName, fmtAmount, qs, type GEntity } from '../lib/api';
import { useGraph, type GraphParams } from '../lib/useGraph';
import { ChartWorkbench } from '../components/ChartWorkbench';
import { CoverageFooter } from '../components/CoverageFooter';
import { INTERACTION_TYPES } from '../../shared/interactionTypes';
import { LEGAL_FORM_RULES, FALLBACK_FORM } from '../../shared/legalForms';

type Tab = 'country' | 'entity' | 'interaction' | 'creator';
const TABS: { id: Tab; label: string }[] = [
  { id: 'country', label: 'SORT BY COUNTRY' },
  { id: 'entity', label: 'SORT BY ENTITY' },
  { id: 'interaction', label: 'SORT BY INTERACTION' },
  { id: 'creator', label: 'CUSTOM CREATOR' },
];

export function CustomPage() {
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') as Tab) ?? 'country';
  const setTab = (t: Tab) => setSp({ tab: t });
  return (
    <div className="page">
      <div className="page-head"><Wrench size={22} /><h1>CUSTOM</h1></div>
      <p className="muted" style={{ margin: 0 }}>Build polygon charts by country, entity, interaction type, or by hand (up to 1,000 vertices). Every chart keeps full provenance.</p>
      <div className="tabs" style={{ border: '1px solid var(--fg)' }}>
        {TABS.map((t) => <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </div>
      {tab === 'country' && <CountryTab />}
      {tab === 'entity' && <EntityTab />}
      {tab === 'interaction' && <InteractionTab />}
      {tab === 'creator' && <CreatorTab />}
      <CoverageFooter category="all" />
    </div>
  );
}

/* ---------------- 1. country ---------------- */

function CountryTab() {
  const [rows, setRows] = useState<{ country: string; entities: number; interactions: number; domestic: number }[]>([]);
  const [sort, setSort] = useState<'entities' | 'interactions'>('entities');
  const [sel, setSel] = useState<string | null>(null);
  const [domestic, setDomestic] = useState(false);
  const [filter, setFilter] = useState('');
  useEffect(() => {
    api<typeof rows>('/api/countries').then(setRows).catch(() => {});
  }, []);
  const sorted = useMemo(() => [...rows].filter((r) => !filter || countryName(r.country).toLowerCase().includes(filter.toLowerCase())).sort((a, b) => b[sort] - a[sort]), [rows, sort, filter]);
  const g = useGraph(sel ? { country_scope: sel, domestic: domestic ? 1 : 0, n: 1000 } : null, 'custom');
  return (
    <div className="stack">
      <div className="row wrap">
        <input placeholder="filter countries…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <span className="mono tiny">SORT</span>
        <button className={sort === 'entities' ? 'on' : ''} onClick={() => setSort('entities')}>entities</button>
        <button className={sort === 'interactions' ? 'on' : ''} onClick={() => setSort('interactions')}>interactions</button>
        <span className="grow" />
        <button className={!domestic ? 'on' : ''} onClick={() => setDomestic(false)}>include cross-border</button>
        <button className={domestic ? 'on' : ''} onClick={() => setDomestic(true)}>domestic interactions only</button>
      </div>
      <div className="table-wrap" style={{ maxHeight: 260 }}>
        <table>
          <thead><tr><th>Country</th><th>Entities</th><th>Interactions</th><th>Domestic</th></tr></thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={r.country} className={sel === r.country ? 'sel' : ''} onClick={() => setSel(r.country)} style={{ cursor: 'pointer' }}>
                <td>{countryName(r.country)} <span className="muted mono tiny">{r.country}</span></td>
                <td className="mono">{r.entities}</td>
                <td className="mono">{r.interactions}</td>
                <td className="mono">{r.domestic}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sel && <ChartWorkbench {...g} title={`polygon-netwatch — ${countryName(sel)} (${domestic ? 'domestic' : 'incl. cross-border'})`} initialN="default" />}
    </div>
  );
}

/* ---------------- 2. entity ---------------- */

function EntityDirectory({ onPick, compact }: { onPick: (e: GEntity) => void; compact?: boolean }) {
  const [q, setQ] = useState('');
  const [letter, setLetter] = useState('');
  const [form, setForm] = useState('');
  const [cls, setCls] = useState('');
  const [country, setCountry] = useState('');
  const [rows, setRows] = useState<GEntity[]>([]);
  const [total, setTotal] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => {
      api<{ total: number; rows: GEntity[] }>(`/api/entities${qs({ q, prefix: letter, legal_form: form, classification: cls, country: country.toUpperCase(), sort: letter && !q ? 'name' : 'degree', limit: 300, min_connectivity: 1 })}`)
        .then((r) => {
          setRows(r.rows);
          setTotal(r.total);
        })
        .catch(() => {});
    }, 250);
    return () => clearTimeout(t);
  }, [q, letter, form, cls, country]);
  return (
    <div className="stack">
      <div className="row wrap">
        <input placeholder="search entities…" value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 220 }} />
        <select value={form} onChange={(e) => setForm(e.target.value)}><option value="">any legal form</option>{[...LEGAL_FORM_RULES, FALLBACK_FORM].map((f) => <option key={f.abbrev + f.label} value={f.abbrev}>{f.abbrev}</option>)}</select>
        <select value={cls} onChange={(e) => setCls(e.target.value)}><option value="">any classification</option>{['financial', 'tech', 'un', 'humanitarian', 'media', 'other'].map((c) => <option key={c}>{c}</option>)}</select>
        <input placeholder="country (ISO)" value={country} onChange={(e) => setCountry(e.target.value)} style={{ width: 110 }} maxLength={2} />
        <span className="tiny muted">{total.toLocaleString()} matches</span>
      </div>
      {!compact && (
        <div className="row wrap" style={{ gap: 2 }}>
          {'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((l) => <button key={l} className={letter === l ? 'on' : 'ghost'} style={{ padding: '4px 6px' }} onClick={() => setLetter(letter === l ? '' : l)}>{l}</button>)}
        </div>
      )}
      <div className="table-wrap" style={{ maxHeight: compact ? 220 : 280 }}>
        <table>
          <thead><tr><th>Name</th><th>Form</th><th>Class</th><th>Country</th><th>Degree</th></tr></thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id} onClick={() => onPick(e)} style={{ cursor: 'pointer' }}>
                <td>{e.name}</td><td className="mono tiny">{e.abbrev}</td><td className="tiny">{e.classification}</td><td className="tiny">{countryName(e.country)}</td><td className="mono tiny">{e.degree}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function EntityTab() {
  const [sp, setSp] = useSearchParams();
  const focus = sp.get('focus') ? Number(sp.get('focus')) : null;
  const degree = sp.get('degree') === '2' ? 2 : 1;
  const g = useGraph(focus ? { focus, degree, n: 1000 } : null, 'custom');
  const focusName = g.graph?.entities.find((e) => e.id === focus)?.name ?? '';
  return (
    <div className="stack">
      <EntityDirectory onPick={(e) => setSp({ tab: 'entity', focus: String(e.id) })} />
      {focus && (
        <ChartWorkbench
          {...g}
          title={`polygon-netwatch — ${focusName} network (degree ${degree})`}
          fixedSet
          pinnedFirst={focus}
          onFocusEntity={(id) => setSp({ tab: 'entity', focus: String(id) })}
          extraControls={
            <button className={degree === 2 ? 'on' : ''} onClick={() => setSp({ tab: 'entity', focus: String(focus), degree: degree === 2 ? '1' : '2' })}>
              {degree === 2 ? 'Back to first degree' : 'Expand to second degree'}
            </button>
          }
        />
      )}
    </div>
  );
}

/* ---------------- 3. interaction ---------------- */

function InteractionTab() {
  const [types, setTypes] = useState<number[]>([]);
  const g = useGraph(types.length ? { rank: 'interaction', types, n: 1000 } : null, 'custom');
  const ranking = useMemo(() => {
    if (!g.graph) return [];
    const m = new Map<number, { count: number; value: number }>();
    for (const i of g.graph.interactions) for (const id of [i.s, i.t]) {
      const r = m.get(id) ?? { count: 0, value: 0 };
      r.count++;
      r.value += i.amount ?? 0;
      m.set(id, r);
    }
    return g.graph.entities.map((e) => ({ e, ...(m.get(e.id) ?? { count: 0, value: 0 }) })).sort((a, b) => b.count - a.count || b.value - a.value);
  }, [g.graph]);
  return (
    <div className="stack">
      <div className="row wrap" style={{ gap: 4 }}>
        {INTERACTION_TYPES.map((t) => (
          <button key={t.id} className={types.includes(t.id) ? 'on' : ''} onClick={() => setTypes((s) => (s.includes(t.id) ? s.filter((x) => x !== t.id) : [...s, t.id]))}>
            <svg width="18" height="6"><line x1="0" y1="3" x2="18" y2="3" stroke={t.hex} strokeWidth="3" strokeDasharray={t.dash.join(' ')} /></svg>
            {t.name}
          </button>
        ))}
      </div>
      {!types.length && <p className="muted">Choose one or more interaction types.</p>}
      {types.length > 0 && (
        <>
          <div className="table-wrap" style={{ maxHeight: 220 }}>
            <table>
              <thead><tr><th>Rank</th><th>Entity</th><th>Count</th><th>Total value (mixed currencies)</th></tr></thead>
              <tbody>{ranking.slice(0, 200).map((r, i) => <tr key={r.e.id}><td className="mono tiny">{i + 1}</td><td>{r.e.name}</td><td className="mono">{r.count}</td><td className="mono">{fmtAmount(r.value || null)}</td></tr>)}</tbody>
            </table>
          </div>
          <ChartWorkbench {...g} title="polygon-netwatch — most involved entities by interaction type" initialN="default" />
        </>
      )}
    </div>
  );
}

/* ---------------- 4. creator ---------------- */

interface SavedChart {
  name: string;
  ids: number[];
  names: string[];
  types: number[];
  from: string;
  to: string;
  savedAt: string;
}

function CreatorTab() {
  const [sp, setSp] = useSearchParams();
  const [items, setItems] = useState<{ id: number; name: string; abbrev?: string }[]>([]);
  const [types, setTypes] = useState<number[]>(INTERACTION_TYPES.map((t) => t.id));
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [params, setParams] = useState<GraphParams | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);
  const [saved, setSaved] = useState<SavedChart[]>(() => JSON.parse(localStorage.getItem('pn.mycharts') ?? '[]'));
  const [msg, setMsg] = useState('');

  useEffect(() => {
    const ids = sp.get('ids');
    if (!ids) return;
    const list = ids.split(',').map(Number).filter(Boolean);
    const t = sp.get('types');
    if (t) setTypes(t.split(',').map(Number));
    setFrom(sp.get('from') ?? '');
    setTo(sp.get('to') ?? '');
    setItems(list.map((id) => ({ id, name: `#${id}` })));
    if (sp.get('gen') === '1') setParams({ ids: list, types: t ?? '', from: sp.get('from') ?? '', to: sp.get('to') ?? '' });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const g = useGraph(params, 'custom');
  useEffect(() => {
    if (!g.graph) return;
    const names = new Map(g.graph.entities.map((e) => [e.id, e]));
    setItems((its) => its.map((it) => (names.has(it.id) ? { ...it, name: names.get(it.id)!.name, abbrev: names.get(it.id)!.abbrev } : it)));
  }, [g.graph]);

  const add = (e: GEntity) => setItems((its) => (its.some((x) => x.id === e.id) || its.length >= 1000 ? its : [...its, { id: e.id, name: e.name, abbrev: e.abbrev }]));
  const generate = () => {
    if (items.length < 3) {
      setMsg('Add at least 3 entities.');
      return;
    }
    setMsg('');
    const p = { ids: items.map((i) => i.id), types: types.length === INTERACTION_TYPES.length ? '' : types.join(','), from, to };
    setParams(p);
    setSp({ tab: 'creator', ids: p.ids.join(','), ...(p.types ? { types: p.types } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}), gen: '1' });
  };
  const share = async () => {
    generate();
    const url = `${location.origin}/custom?${new URLSearchParams({ tab: 'creator', ids: items.map((i) => i.id).join(','), ...(types.length !== INTERACTION_TYPES.length ? { types: types.join(',') } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}), gen: '1' })}`;
    await navigator.clipboard?.writeText(url).catch(() => {});
    setMsg('Shareable URL copied to clipboard.');
  };
  const save = () => {
    const name = prompt('Name this chart', `My chart ${saved.length + 1}`);
    if (!name) return;
    const next = [{ name, ids: items.map((i) => i.id), names: items.map((i) => i.name), types, from, to, savedAt: new Date().toISOString() }, ...saved];
    setSaved(next);
    localStorage.setItem('pn.mycharts', JSON.stringify(next));
  };
  const load = (c: SavedChart) => {
    setItems(c.ids.map((id, i) => ({ id, name: c.names[i] })));
    setTypes(c.types);
    setFrom(c.from);
    setTo(c.to);
    setParams({ ids: c.ids, types: c.types.length === INTERACTION_TYPES.length ? '' : c.types.join(','), from: c.from, to: c.to });
  };
  const preset = async () => {
    const p = await api<{ name: string; entities: GEntity[] }>('/api/presets/mining');
    setItems(p.entities.map((e) => ({ id: e.id, name: e.name, abbrev: e.abbrev })));
    setMsg(`Loaded preset "${p.name}" (${p.entities.length} entities) — edit freely, then Generate.`);
  };
  const onDrop = (i: number) => {
    if (dragIdx === null || dragIdx === i) return;
    setItems((its) => {
      const next = [...its];
      const [m] = next.splice(dragIdx, 1);
      next.splice(i, 0, m);
      return next;
    });
    setDragIdx(null);
    setOverIdx(null);
  };

  return (
    <div className="stack">
      <div className="chart-layout" style={{ gridTemplateColumns: 'minmax(0,1fr) 360px' }}>
        <div className="stack">
          <h3>(a) Search and add entities</h3>
          <EntityDirectory onPick={add} compact />
          <h3>(b) Interaction types</h3>
          <div className="row wrap" style={{ gap: 4 }}>
            {INTERACTION_TYPES.map((t) => (
              <label key={t.id} className="row tiny" style={{ border: '1px solid var(--line)', padding: '2px 6px' }}>
                <input type="checkbox" checked={types.includes(t.id)} onChange={() => setTypes((s) => (s.includes(t.id) ? s.filter((x) => x !== t.id) : [...s, t.id]))} />
                <svg width="16" height="6"><line x1="0" y1="3" x2="16" y2="3" stroke={t.hex} strokeWidth="3" strokeDasharray={t.dash.join(' ')} /></svg>
                {t.name}
              </label>
            ))}
          </div>
          <h3>(c) Date range</h3>
          <div className="row"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /> to <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        </div>
        <div className="stack">
          <div className="row">
            <h3 className="grow">(d) Vertices ({items.length}/1000) — drag to reorder</h3>
            <button className="ghost tiny" onClick={() => setItems([])}>clear</button>
          </div>
          <button onClick={preset}><Sparkles size={14} /> Preset: Mining & critical minerals supply chain</button>
          <ul className="vlist">
            {items.map((it, i) => (
              <li
                key={it.id}
                draggable
                onDragStart={() => setDragIdx(i)}
                onDragOver={(e) => {
                  e.preventDefault();
                  setOverIdx(i);
                }}
                onDrop={() => onDrop(i)}
                className={overIdx === i ? 'drag-over' : ''}
              >
                <span className="mono tiny muted">{i + 1}</span>
                <span className="grow">{it.name}</span>
                <span className="mono tiny">{it.abbrev}</span>
                <button className="ghost" style={{ padding: 2 }} onClick={() => setItems((its) => its.filter((x) => x.id !== it.id))} aria-label="Remove"><Trash2 size={12} /></button>
              </li>
            ))}
            {!items.length && <li className="muted">No vertices yet. Search on the left and click to add, or load the preset.</li>}
          </ul>
          <div className="row wrap">
            <button className="on" onClick={generate}><Plus size={14} /> (e) Generate</button>
            <button onClick={save} disabled={!items.length}><Save size={14} /> Save</button>
            <button onClick={share} disabled={!items.length}><Share2 size={14} /> Share URL</button>
          </div>
          {msg && <p className="small">{msg}</p>}
          <div className="panel">
            <div className="panel-head"><h3>My charts (this browser)</h3></div>
            <ul className="feed" style={{ padding: '0 10px' }}>
              {saved.map((c, i) => (
                <li key={i} className="row">
                  <button className="ghost grow" style={{ justifyContent: 'flex-start' }} onClick={() => load(c)}>{c.name} <span className="muted tiny">({c.ids.length})</span></button>
                  <button className="ghost" aria-label="Delete" onClick={() => {
                    const next = saved.filter((_, j) => j !== i);
                    setSaved(next);
                    localStorage.setItem('pn.mycharts', JSON.stringify(next));
                  }}><Trash2 size={12} /></button>
                </li>
              ))}
              {!saved.length && <li className="muted">Nothing saved yet.</li>}
            </ul>
          </div>
        </div>
      </div>
      {params && (
        <ChartWorkbench
          {...g}
          title="polygon-netwatch — custom chart"
          fixedSet
          manualOrder={items.map((i) => i.id)}
          defaultOrder="manual"
        />
      )}
    </div>
  );
}
