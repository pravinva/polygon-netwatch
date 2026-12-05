import { useEffect, useRef, useState } from 'react';
import { api, qs, type Graph, type GInteraction } from './api';
import { useLive } from './live';

export type GraphParams = Record<string, string | number | boolean | null | undefined | (string | number)[]>;

/** Loads a chart's graph (first page + remaining interaction pages up to 50k) and live-refreshes it when in-scope change events arrive. */
export function useGraph(params: GraphParams | null, scope: string) {
  const [graph, setGraph] = useState<Graph | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newInteractionIds, setNewI] = useState<Set<number>>(new Set());
  const [newEntityIds, setNewE] = useState<Set<number>>(new Set());
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [nonce, setNonce] = useState(0);
  const prev = useRef<Graph | null>(null);
  const key = params ? qs(params) : null;
  const { subscribe } = useLive();

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    const isRefresh = nonce > 0 && prev.current;
    if (!isRefresh) setLoading(true);
    setError(null);
    (async () => {
      try {
        const g = await api<Graph>(`/api/graph${key}`);
        let inter: GInteraction[] = g.interactions;
        let next = g.next_offset;
        while (next && !cancelled) {
          const page = await api<{ interactions: GInteraction[]; next_offset: number | null }>(`/api/graph${key}&offset=${next}`);
          inter = inter.concat(page.interactions);
          next = page.next_offset;
        }
        if (cancelled) return;
        const full = { ...g, interactions: inter };
        if (isRefresh && prev.current) {
          const oldI = new Set(prev.current.interactions.map((i) => i.id));
          const oldE = new Set(prev.current.entities.map((e) => e.id));
          const ni = new Set(inter.filter((i) => !oldI.has(i.id)).map((i) => i.id));
          const ne = new Set(full.entities.filter((e) => !oldE.has(e.id)).map((e) => e.id));
          if (ni.size || ne.size) {
            setNewI(ni);
            setNewE(ne);
            setUpdatedAt(Date.now());
          }
        }
        prev.current = full;
        setGraph(full);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [key, nonce]);

  useEffect(() => {
    prev.current = null;
  }, [key]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    return subscribe((e) => {
      if (e.kind === 'source_status') return;
      const cls = e.classification ?? [];
      const inScope = scope === 'all' || scope === 'custom' || cls.includes(scope) || cls.length === 0;
      if (!inScope) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setNonce((n) => n + 1), 3000);
    });
  }, [subscribe, scope]);

  return { graph, loading, error, newInteractionIds, newEntityIds, updatedAt, refresh: () => setNonce((n) => n + 1) };
}

let budgetCache: number | null = null;
/** Measures how many lines this device can stroke within ~12 ms (a 60 fps frame with headroom), capped at 50,000. */
export function lineBudget(): number {
  if (budgetCache) return budgetCache;
  const c = document.createElement('canvas');
  c.width = 800;
  c.height = 800;
  const ctx = c.getContext('2d')!;
  const N = 4000;
  const t0 = performance.now();
  for (let pass = 0; pass < 2; pass++) {
    const p = new Path2D();
    for (let i = 0; i < N; i++) {
      p.moveTo(Math.random() * 800, Math.random() * 800);
      p.lineTo(Math.random() * 800, Math.random() * 800);
    }
    ctx.lineWidth = pass ? 1 : 3;
    ctx.stroke(p);
  }
  const ms = Math.max(0.5, performance.now() - t0);
  budgetCache = Math.max(2000, Math.min(50000, Math.round((N * 12) / ms)));
  return budgetCache;
}
