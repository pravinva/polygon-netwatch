import { useEffect, useMemo, useState } from 'react';
import { Link2 } from 'lucide-react';
import { getSources, countryName, fmtAmount, type GEntity, type Graph } from '../lib/api';
import { lineBudget } from '../lib/useGraph';
import { INTERACTION_TYPES, TYPE_BY_ID } from '../../shared/interactionTypes';
import { PolygonChart } from './chart/PolygonChart';
import type { OrderMode } from './chart/geometry';
import { Legend, LogoKey } from './Legend';
import { EntityPanel } from './EntityPanel';
import { SourcesDrawer } from './SourcesDrawer';

export type NMode = 'default' | 'max' | 'manual';

export interface WorkbenchProps {
  graph: Graph | null;
  loading: boolean;
  error: string | null;
  title: string;
  newInteractionIds?: Set<number>;
  newEntityIds?: Set<number>;
  updatedAt?: number | null;
  /** Explicit vertex set (custom creator / focus): display exactly these, skip top-N selection. */
  fixedSet?: boolean;
  pinnedFirst?: number;
  manualOrder?: number[];
  defaultOrder?: OrderMode;
  initialN?: NMode;
  onFocusEntity?: (id: number) => void;
  extraControls?: React.ReactNode;
}

export function ChartWorkbench(p: WorkbenchProps) {
  const [enabled, setEnabled] = useState<Set<number>>(new Set(INTERACTION_TYPES.map((t) => t.id)));
  const [nMode, setNModeRaw] = useState<NMode>(() => (localStorage.getItem('pn.nmode') as NMode | null) ?? p.initialN ?? 'default');
  const setNMode = (m: NMode) => {
    setNModeRaw(m);
    localStorage.setItem('pn.nmode', m);
  };
  const [manualN, setManualN] = useState(48);
  const [order, setOrder] = useState<OrderMode>(p.defaultOrder ?? 'seriation');
  const [cluster, setCluster] = useState(false);
  const [yearRange, setYearRange] = useState<[number, number] | null>(null);
  const [undated, setUndated] = useState(true);
  const [selected, setSelected] = useState<number | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [tableTab, setTableTab] = useState<'entities' | 'interactions'>('entities');
  const [search, setSearch] = useState('');
  const [sourceNames, setSourceNames] = useState<Record<string, string>>({});

  useEffect(() => {
    getSources().then((s) => setSourceNames(Object.fromEntries(s.map((x) => [x.id, x.name])))).catch(() => {});
  }, []);

  const g = p.graph;
  const years = useMemo(() => {
    const ys = (g?.interactions ?? []).map((i) => (i.date ? Number(i.date.slice(0, 4)) : NaN)).filter((y) => y > 1800 && y < 2100);
    if (!ys.length) return null;
    return [Math.min(...ys), Math.max(...ys)] as [number, number];
  }, [g]);
  useEffect(() => setYearRange(null), [years?.[0], years?.[1]]);
  const yr = yearRange ?? years;

  const timeFiltered = useMemo(() => {
    if (!g) return [];
    return g.interactions.filter((i) => {
      if (!i.date) return undated;
      if (!yr) return true;
      const y = Number(i.date.slice(0, 4));
      return y >= yr[0] && y <= yr[1];
    });
  }, [g, yr, undated]);

  const budget = useMemo(() => (typeof document !== 'undefined' ? lineBudget() : 20000), []);
  const autoN = useMemo(() => {
    if (!g) return 16;
    const rank = new Map(g.entities.map((e, i) => [e.id, i]));
    const counts = new Array(g.entities.length).fill(0);
    const seen = new Set<string>();
    for (const it of timeFiltered) {
      if (!enabled.has(it.type)) continue;
      const r = Math.max(rank.get(it.s) ?? 1e9, rank.get(it.t) ?? 1e9);
      if (r >= counts.length) continue;
      const key = it.s < it.t ? `${it.s}:${it.t}:${it.type}` : `${it.t}:${it.s}:${it.type}`;
      if (seen.has(key)) continue;
      seen.add(key);
      counts[r]++;
    }
    let cum = 0;
    let n = Math.min(g.entities.length, 1000);
    for (let i = 0; i < counts.length; i++) {
      cum += counts[i];
      if (cum > budget) {
        n = i;
        break;
      }
    }
    return Math.max(3, Math.min(1000, n));
  }, [g, timeFiltered, enabled, budget]);

  const n = p.fixedSet ? (g?.entities.length ?? 0) : nMode === 'max' ? autoN : nMode === 'manual' ? manualN : Math.min(16, g?.entities.length ?? 16);
  const shownEntities: GEntity[] = useMemo(() => (g ? (p.fixedSet ? g.entities : g.entities.slice(0, n)) : []), [g, n, p.fixedSet]);
  const shownIds = useMemo(() => new Set(shownEntities.map((e) => e.id)), [shownEntities]);
  const shownInter = useMemo(() => timeFiltered.filter((i) => shownIds.has(i.s) && shownIds.has(i.t)), [timeFiltered, shownIds]);
  const counts = useMemo(() => {
    const c: Record<number, number> = {};
    shownInter.forEach((i) => (c[i.type] = (c[i.type] ?? 0) + 1));
    return c;
  }, [shownInter]);
  const drawnInter = shownInter.filter((i) => enabled.has(i.type));
  const beyondE = Math.max(0, (g?.totals.entities_in_scope ?? 0) - shownEntities.length);
  const beyondI = Math.max(0, (g?.totals.interactions_in_scope ?? 0) - drawnInter.length);
  const entityById = useMemo(() => new Map((g?.entities ?? []).map((e) => [e.id, e])), [g]);

  const toggle = (id: number) => setEnabled((s) => {
    const n2 = new Set(s);
    if (n2.has(id)) n2.delete(id);
    else n2.add(id);
    return n2;
  });

  const tableRows = useMemo(() => {
    const q = search.toLowerCase();
    return (g?.entities ?? []).filter((e) => !q || e.name.toLowerCase().includes(q) || (e.country ?? '').toLowerCase() === q);
  }, [g, search]);

  return (
    <div className="stack" style={{ gap: 16 }}>
      <div className="panel">
        <div className="panel-body row wrap" style={{ gap: 14 }}>
          {!p.fixedSet && (
            <div className="row">
              <span className="mono tiny">VERTICES</span>
              <button className={nMode === 'default' ? 'on' : ''} onClick={() => setNMode('default')}>Show 16</button>
              <button className={nMode === 'max' ? 'on' : ''} onClick={() => setNMode('max')} title={`Largest n the loaded data and a 60 fps line budget (~${budget.toLocaleString()} lines on this device) allow, up to 1,000`}>
                Show max (auto: {autoN})
              </button>
              <button className={nMode === 'manual' ? 'on' : ''} onClick={() => setNMode('manual')}>Top N</button>
              {nMode === 'manual' && (
                <>
                  <input type="range" min={3} max={Math.max(3, Math.min(1000, g?.entities.length ?? 1000))} value={manualN} onChange={(e) => setManualN(Number(e.target.value))} />
                  <input type="number" min={3} max={1000} value={manualN} onChange={(e) => setManualN(Math.max(3, Math.min(1000, Number(e.target.value))))} style={{ width: 70 }} />
                </>
              )}
            </div>
          )}
          {years && yr && (
            <div className="row">
              <span className="mono tiny">TIME</span>
              <input type="range" min={years[0]} max={years[1]} value={yr[0]} onChange={(e) => setYearRange([Math.min(Number(e.target.value), yr[1]), yr[1]])} />
              <input type="range" min={years[0]} max={years[1]} value={yr[1]} onChange={(e) => setYearRange([yr[0], Math.max(Number(e.target.value), yr[0])])} />
              <span className="mono tiny">{yr[0]}–{yr[1]}</span>
              <label className="row tiny"><input type="checkbox" checked={undated} onChange={(e) => setUndated(e.target.checked)} /> undated</label>
            </div>
          )}
          <div className="row">
            <span className="mono tiny">ORDER</span>
            <select value={order} onChange={(e) => setOrder(e.target.value as OrderMode)}>
              <option value="seriation">classification + connectivity</option>
              <option value="alpha">alphabetical</option>
              <option value="country">country</option>
              {p.manualOrder && <option value="manual">manual</option>}
            </select>
          </div>
          {!p.fixedSet && (
            <label className="row tiny" title="Collapse low-degree entities into labelled cluster vertices that expand on click">
              <input type="checkbox" checked={cluster} onChange={(e) => setCluster(e.target.checked)} /> cluster low-degree
            </label>
          )}
          {p.extraControls}
          <span className="grow" />
          <button onClick={() => setDrawer(true)}><Link2 size={14} /> Sources for this chart</button>
        </div>
      </div>

      {p.error && <div className="box">Could not load data: {p.error}</div>}
      <div className="chart-layout">
        <div className="stack">
          {g && shownEntities.length >= 3 ? (
            <PolygonChart
              entities={shownEntities}
              interactions={shownInter}
              enabledTypes={enabled}
              orderMode={order}
              manualOrder={p.manualOrder}
              pinnedFirst={p.pinnedFirst}
              newInteractionIds={p.newInteractionIds}
              newEntityIds={p.newEntityIds}
              onSelectEntity={(e) => setSelected(e.id)}
              sourceNames={sourceNames}
              queryUrl={g.query_url}
              title={p.title}
              clusterKeep={cluster ? Math.max(16, Math.round(shownEntities.length * 0.35)) : null}
              updatedAt={p.updatedAt}
              note={`${beyondE.toLocaleString()} more entities and ${beyondI.toLocaleString()} more interactions exist in scope beyond what is displayed`}
            />
          ) : (
            <div className="chart" style={{ height: 520, display: 'grid', placeItems: 'center' }}>
              <span className="muted mono">{p.loading ? 'Loading graph…' : g ? 'Fewer than 3 entities with sourced interactions match — widen the filters.' : 'Choose a selection to generate a chart.'}</span>
            </div>
          )}
          <p className="tiny muted" style={{ margin: 0 }}>
            How this chart was built: vertices are the {p.fixedSet ? 'selected' : `top ${shownEntities.length} by connectivity`} entities returned by{' '}
            {g ? <a href={g.query_url} target="_blank" rel="noopener noreferrer">this API query</a> : 'the API'}; outer polygon = vertices at angle 2πi/n − π/2; inner polygon = radius 0.5R rotated π/n (its vertices on the rays through the outer sides' midpoints).
            {' '}<a href="/methodology" target="_blank" rel="noopener noreferrer">Methodology</a> · <a href="/sources" target="_blank" rel="noopener noreferrer">sources used</a>. Generated {g ? new Date(g.generated_at).toLocaleString() : '—'}.
          </p>
        </div>
        <div className="chart-side">
          <Legend enabled={enabled} onToggle={toggle} counts={counts} onAll={(on) => setEnabled(new Set(on ? INTERACTION_TYPES.map((t) => t.id) : []))} />
          <LogoKey />
        </div>
      </div>

      <div className="panel">
        <div className="tabs">
          <button className={tableTab === 'entities' ? 'on' : ''} onClick={() => setTableTab('entities')}>Entities ({g?.entities.length ?? 0})</button>
          <button className={tableTab === 'interactions' ? 'on' : ''} onClick={() => setTableTab('interactions')}>Interactions ({drawnInter.length.toLocaleString()})</button>
          <span className="grow" />
          {tableTab === 'entities' && <input placeholder="search entities…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ border: 0, borderLeft: '1px solid var(--fg)' }} />}
        </div>
        <div className="table-wrap" style={{ border: 0 }}>
          {tableTab === 'entities' ? (
            <table>
              <thead><tr><th>#</th><th>Name</th><th>Form</th><th>Class</th><th>Country</th><th>Degree</th><th>Shown</th><th>Source</th></tr></thead>
              <tbody>
                {tableRows.slice(0, 1000).map((e) => (
                  <tr key={e.id} className={selected === e.id ? 'sel' : ''} onClick={() => setSelected(e.id)} style={{ cursor: 'pointer' }}>
                    <td className="mono tiny">{(g?.entities.indexOf(e) ?? 0) + 1}</td>
                    <td>{e.name}{e.status === 'dissolved' && <span className="badge-tag" style={{ marginLeft: 6 }}>dissolved</span>}</td>
                    <td className="mono tiny">{e.abbrev}</td>
                    <td className="tiny">{e.classification}</td>
                    <td className="tiny">{countryName(e.country)}</td>
                    <td className="mono tiny">{e.degree}</td>
                    <td className="tiny">{shownIds.has(e.id) ? 'yes' : '—'}</td>
                    <td><a className="src-link" href={e.record_url} target="_blank" rel="noopener noreferrer" onClick={(ev) => ev.stopPropagation()}>{sourceNames[e.source_id] ?? e.source_id} ↗</a></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table>
              <thead><tr><th>Type</th><th>From</th><th>To</th><th>Date</th><th>Amount</th><th>Source</th></tr></thead>
              <tbody>
                {drawnInter.slice(0, 2000).map((i) => (
                  <tr key={i.id}>
                    <td className="tiny"><span className="swatch" style={{ borderTopColor: TYPE_BY_ID[i.type].hex }} /> {TYPE_BY_ID[i.type].name}</td>
                    <td className="tiny">{entityById.get(i.s)?.name}</td>
                    <td className="tiny">{entityById.get(i.t)?.name}</td>
                    <td className="mono tiny">{i.date ?? '—'}</td>
                    <td className="mono tiny">{fmtAmount(i.amount, i.currency)}</td>
                    <td><a className="src-link" href={i.url} target="_blank" rel="noopener noreferrer">{sourceNames[i.src] ?? i.src} ↗</a></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        {tableTab === 'interactions' && drawnInter.length > 2000 && <p className="tiny muted" style={{ padding: '0 12px' }}>Showing 2,000 of {drawnInter.length.toLocaleString()}; use the Sources drawer CSV for every record link.</p>}
      </div>

      {selected !== null && <EntityPanel id={selected} onClose={() => setSelected(null)} onFocus={p.onFocusEntity} />}
      {drawer && g && <SourcesDrawer entityIds={shownEntities.map((e) => e.id)} interactionIds={drawnInter.map((i) => i.id)} queryUrl={g.query_url} onClose={() => setDrawer(false)} />}
    </div>
  );
}
