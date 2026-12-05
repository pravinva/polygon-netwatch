import { useEffect, useMemo, useState } from 'react';
import { Link as LinkIcon, RefreshCw } from 'lucide-react';
import { api, getSources, timeAgo, type Source } from '../lib/api';
import { useLive } from '../lib/live';
import { BLOCKED_DOMAINS, validateSource } from '../../shared/policy';

const STATUS_LABEL: Record<string, string> = { ok: 'OK', delayed: 'DELAYED', failed: 'FAILED', pending: 'PENDING', needs_key: 'NEEDS KEY', blocked: 'BLOCKED' };

export function SourcesPage() {
  const [sources, setSources] = useState<Source[]>([]);
  const [cites, setCites] = useState<Record<string, { citations: number; entities: number; interactions: number }>>({});
  const [dead, setDead] = useState<{ record_url: string; archived_url: string | null; link_status: string; source_id: string; last_link_check: string }[]>([]);
  const [busy, setBusy] = useState<Record<string, string>>({});
  const [openErr, setOpenErr] = useState<string | null>(null);
  const { events, subscribe } = useLive();

  const load = () => {
    getSources(true).then(setSources).catch(() => {});
    api<{ source_id: string; citations: number; entities: number; interactions: number }[]>('/api/sources/citations')
      .then((rows) => setCites(Object.fromEntries(rows.map((r) => [r.source_id, r]))))
      .catch(() => {});
  };
  useEffect(() => {
    load();
    api<typeof dead>('/api/links/dead').then(setDead).catch(() => {});
  }, []);
  useEffect(() => subscribe((e) => e.kind === 'source_status' && load()), [subscribe]);

  const refresh = async (id: string) => {
    setBusy((b) => ({ ...b, [id]: 'running…' }));
    try {
      const r = await fetch(`/api/sources/${id}/refresh`, { method: 'POST' });
      const j = await r.json();
      setBusy((b) => ({ ...b, [id]: r.status === 202 ? j.message : r.ok ? `${j.status}: +${j.stats?.entitiesInserted ?? 0} entities, +${j.stats?.interactionsInserted ?? 0} interactions` : j.error }));
      load();
    } catch (e) {
      setBusy((b) => ({ ...b, [id]: (e as Error).message }));
    }
  };

  const needKeys = useMemo(() => sources.filter((s) => s.key_env && s.live_status === 'needs_key'), [sources]);
  const totals = useMemo(() => ({ ok: sources.filter((s) => s.live_status === 'ok').length, all: sources.length }), [sources]);

  return (
    <div className="page">
      <div className="page-head"><LinkIcon size={22} /><h1>SOURCES</h1></div>
      <div className="box">
        <strong className="mono">POLICY</strong>
        <p style={{ margin: '6px 0 0' }}>Free sources only. No paywalls, no subscriptions, no forums, chatrooms or social media (no Reddit/Discord).</p>
        <p className="tiny muted" style={{ margin: '6px 0 0' }}>
          Enforced in code: every source and every record URL is checked against a blocklist of {BLOCKED_DOMAINS.length} domains before it is fetched or stored; a source flagged as paid or unverified is rejected and shown as BLOCKED.
          Sources needing a free registration key read it from environment secrets and are never hard-coded.{' '}
          <details style={{ display: 'inline' }}><summary className="tiny" style={{ display: 'inline', cursor: 'pointer', textDecoration: 'underline' }}>blocklist</summary> <span className="mono tiny">{BLOCKED_DOMAINS.join(' · ')}</span></details>
        </p>
      </div>

      <p className="small muted" style={{ margin: 0 }}>
        {totals.ok} of {totals.all} sources currently OK. Feeds are polled every 5–15 minutes and registries hourly/daily by the scheduled ingestion job; new records are upserted (deduplicated by source ID, LEI, Wikidata QID, then normalised name), dissolved entities are marked, never deleted, and every change is pushed live to all pages.
      </p>

      {needKeys.length > 0 && (
        <div className="box">
          <strong className="mono">FREE KEYS NOT YET CONFIGURED</strong>
          <ul className="small" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {needKeys.map((s) => <li key={s.id}><span className="mono">{s.key_env}</span> — {s.name} (<a href={s.terms_url ?? s.base_url} target="_blank" rel="noopener noreferrer">free registration</a>)</li>)}
          </ul>
        </div>
      )}

      <div className="table-wrap">
        <table>
          <thead>
            <tr><th>Source</th><th>License</th><th>Free</th><th>Frequency</th><th>Last fetched</th><th>Status</th><th>Records</th><th>Cited by</th><th>Terms</th><th /></tr>
          </thead>
          <tbody>
            {sources.map((s) => {
              const policy = validateSource(s);
              const c = cites[s.id];
              return (
                <tr key={s.id}>
                  <td>
                    <a href={s.base_url} target="_blank" rel="noopener noreferrer">{s.name}</a>
                    <div className="mono tiny muted" style={{ wordBreak: 'break-all' }}>{s.base_url}</div>
                    {s.estimated_universe && <div className="tiny muted">universe: {s.estimated_universe}</div>}
                  </td>
                  <td className="tiny">{s.license_url ? <a href={s.license_url} target="_blank" rel="noopener noreferrer">{s.license}</a> : s.license}</td>
                  <td className="tiny">{policy ? `no — ${policy}` : s.requires_key ? 'yes (free key)' : 'yes'}</td>
                  <td className="tiny">{s.update_frequency}</td>
                  <td className="tiny mono">{timeAgo(s.last_fetched)}</td>
                  <td>
                    <span className={`mono tiny status-${s.live_status}`}>{STATUS_LABEL[s.live_status] ?? s.live_status}</span>
                    {s.error_log && (
                      <div>
                        <button className="ghost tiny" style={{ padding: 0 }} onClick={() => setOpenErr(openErr === s.id ? null : s.id)}>{openErr === s.id ? 'hide log' : 'log'}</button>
                        {openErr === s.id && <pre className="tiny" style={{ whiteSpace: 'pre-wrap', maxWidth: 320 }}>{s.error_log}</pre>}
                      </div>
                    )}
                  </td>
                  <td className="mono">{s.records_ingested.toLocaleString()}</td>
                  <td className="mono tiny" title="Provenance rows, distinct entities and interactions citing this source">{c ? `${c.citations.toLocaleString()} (${c.entities.toLocaleString()} ent · ${c.interactions.toLocaleString()} int)` : '0'}</td>
                  <td className="tiny">{s.terms_url ? <a href={s.terms_url} target="_blank" rel="noopener noreferrer">terms</a> : '—'}</td>
                  <td>
                    {s.id !== 'polygon_netwatch' && (
                      <button className="tiny" disabled={busy[s.id] === 'running…'} onClick={() => refresh(s.id)}><RefreshCw size={12} /> Refresh now</button>
                    )}
                    {busy[s.id] && <div className="tiny muted" style={{ maxWidth: 220 }}>{busy[s.id]}</div>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="chart-layout" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)' }}>
        <div className="panel">
          <div className="panel-head"><h3>Live activity</h3><span className="tiny muted">{events.length} recent events</span></div>
          <ul className="feed" style={{ padding: '0 12px', maxHeight: 420, overflow: 'auto' }}>
            {events.map((e) => (
              <li key={e.id}>
                <span className="mono tiny muted">{timeAgo(e.created_at)}</span> <span className="mono tiny">[{e.kind}]</span> {e.summary}
                {e.record_url && <> <a className="src-link" href={e.record_url} target="_blank" rel="noopener noreferrer">record ↗</a></>}
              </li>
            ))}
            {!events.length && <li className="muted">No events yet.</li>}
          </ul>
        </div>
        <div className="panel">
          <div className="panel-head"><h3>Dead-link report</h3><span className="tiny muted">{dead.length} links</span></div>
          <p className="tiny muted" style={{ padding: '0 12px', margin: 0 }}>Record URLs are HEAD-checked in the background. Dead links fall back to a web.archive.org snapshot when one exists; elements with no live or archived source are hidden from charts.</p>
          <ul className="feed" style={{ padding: '0 12px', maxHeight: 380, overflow: 'auto' }}>
            {dead.map((d) => (
              <li key={d.record_url} className="tiny">
                <span className="mono">{d.link_status}</span> <a href={d.record_url} target="_blank" rel="noopener noreferrer" style={{ wordBreak: 'break-all' }}>{d.record_url}</a>
                {d.archived_url && <> → <a href={d.archived_url} target="_blank" rel="noopener noreferrer">archived copy</a></>}
                <span className="muted"> · {d.source_id}</span>
              </li>
            ))}
            {!dead.length && <li className="muted">No dead links found in checks so far.</li>}
          </ul>
        </div>
      </div>
    </div>
  );
}
