import { useEffect, useMemo, useState } from 'react';
import { X, Download } from 'lucide-react';
import { api, downloadBlob, type ProvRow } from '../lib/api';

/** Every unique URL behind what is currently displayed (respecting filters), plus the chart-selection provenance. */
export function SourcesDrawer({ entityIds, interactionIds, queryUrl, onClose }: { entityIds: number[]; interactionIds: number[]; queryUrl: string; onClose: () => void }) {
  const [rows, setRows] = useState<ProvRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  useEffect(() => {
    api<ProvRow[]>('/api/provenance/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entity_ids: entityIds.filter((i) => i > 0), interaction_ids: interactionIds }),
    })
      .then(setRows)
      .catch((e) => setErr(e.message));
  }, [entityIds, interactionIds]);

  const methodology = `${location.origin}/methodology`;
  const selection: ProvRow[] = [
    { url: queryUrl, element_type: 'chart_selection', field: 'API query', source_id: 'polygon_netwatch', source_name: 'polygon-netwatch', license: 'MIT', link_status: 'ok' },
    { url: methodology, element_type: 'chart_selection', field: 'methodology', source_id: 'polygon_netwatch', source_name: 'polygon-netwatch', license: 'MIT', link_status: 'ok' },
    { url: `${location.origin}/sources`, element_type: 'chart_selection', field: 'source list', source_id: 'polygon_netwatch', source_name: 'polygon-netwatch', license: 'MIT', link_status: 'ok' },
  ];
  const all = useMemo(() => [...selection, ...(rows ?? [])], [rows, queryUrl]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = all.filter((r) => !filter || r.url.includes(filter) || r.source_name.toLowerCase().includes(filter.toLowerCase()));
  const bySource = useMemo(() => {
    const m = new Map<string, number>();
    all.forEach((r) => m.set(r.source_name, (m.get(r.source_name) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [all]);

  const csv = () => {
    const lines = ['url,element_type,field,source,license,link_status', ...all.map((r) => [r.url, r.element_type, r.field, r.source_name, r.license ?? '', r.link_status].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))];
    downloadBlob(new Blob([lines.join('\n')], { type: 'text/csv' }), 'polygon-netwatch-sources.csv');
  };

  return (
    <aside className="drawer" aria-label="Sources for this chart">
      <div className="panel-head">
        <h3 className="grow">Sources for this chart</h3>
        <button onClick={csv} disabled={!rows}><Download size={14} /> CSV</button>
        <button className="ghost" onClick={onClose} aria-label="Close"><X size={16} /></button>
      </div>
      <div className="panel-body stack">
        {err && <p>Could not load provenance: {err}</p>}
        {!rows && !err && <p className="muted">Collecting every source URL behind the displayed vertices, logos, attributes and lines…</p>}
        {rows && (
          <>
            <p className="small" style={{ margin: 0 }}>{all.length.toLocaleString()} unique URLs behind {entityIds.length} vertices and {interactionIds.length.toLocaleString()} lines. Nothing is drawn without at least one of these.</p>
            <div className="row wrap">
              {bySource.map(([name, n]) => <span key={name} className="badge-tag">{name}: {n}</span>)}
            </div>
            <input placeholder="filter by URL or source…" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <div className="table-wrap" style={{ maxHeight: 'none' }}>
              <table>
                <thead><tr><th>Element</th><th>Source</th><th>Link</th></tr></thead>
                <tbody>
                  {shown.slice(0, 3000).map((r, i) => (
                    <tr key={i}>
                      <td className="mono tiny">{r.element_type}{r.field !== '*' ? ` · ${r.field}` : ''}</td>
                      <td className="small">{r.source_name}</td>
                      <td className="small" style={{ wordBreak: 'break-all' }}><a href={r.url} target="_blank" rel="noopener noreferrer">{r.url.replace(/^https?:\/\//, '').slice(0, 90)}</a>{r.link_status === 'archived' ? ' (archived)' : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {shown.length > 3000 && <p className="tiny muted">Showing 3,000 of {shown.length.toLocaleString()}; the CSV contains all.</p>}
          </>
        )}
      </div>
    </aside>
  );
}
