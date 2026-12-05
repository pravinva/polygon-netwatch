import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, timeAgo } from '../lib/api';
import { useLive } from '../lib/live';

interface Coverage {
  categories: Record<string, { entities: number; interactions: number; contributing: string[]; last_insert: string | null }>;
  sources: { id: string; name: string; status: string; last_fetched: string | null; estimated_universe: string | null }[];
}

export function CoverageFooter({ category }: { category: string }) {
  const [cov, setCov] = useState<Coverage | null>(null);
  const { events } = useLive();
  const lastEvent = events[0]?.id;
  useEffect(() => {
    api<Coverage>('/api/coverage').then(setCov).catch(() => {});
  }, [lastEvent]);
  if (!cov) return <footer className="box small muted">Loading coverage…</footer>;
  const c = cov.categories[category] ?? cov.categories.all;
  const queried = cov.sources.filter((s) => s.status !== 'blocked');
  const contributing = cov.sources.filter((s) => c.contributing.includes(s.id));
  const lastFetched = contributing.map((s) => s.last_fetched).filter(Boolean).sort().pop() ?? null;
  return (
    <footer className="box small">
      <div className="row wrap" style={{ gap: 16 }}>
        <span className="mono">COVERAGE (partial)</span>
        <span>{c.entities.toLocaleString()} entities</span>
        <span>{c.interactions.toLocaleString()} interactions</span>
        <span>{contributing.length} of {queried.length} free sources contribute</span>
        <span>last updated {timeAgo(lastFetched)}</span>
        <Link to="/sources">source status ↗</Link>
      </div>
      <p className="tiny muted" style={{ margin: '6px 0 0' }}>
        This is not complete. It covers only what these free, public sources publish and what has been ingested so far
        ({contributing.map((s) => s.name).join(', ') || 'none yet'}). Source-side estimates of what exists: {contributing.slice(0, 4).map((s) => `${s.name}: ${s.estimated_universe}`).join('; ') || 'n/a'}.
      </p>
    </footer>
  );
}
