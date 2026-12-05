import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ZoomIn, ZoomOut, Maximize, FileImage, FileCode2 } from 'lucide-react';
import type { GEntity, GInteraction } from '../../lib/api';
import { fmtAmount, downloadBlob } from '../../lib/api';
import { TYPE_BY_ID } from '../../../shared/interactionTypes';
import { computeLayout, groupPairs, pairGeometry, orderEntities, buildQuadTree, clusterEntities, type Bundle, type LineGeom, type OrderMode } from './geometry';
import { EntityBadge } from './Badge';
import { buildSvg, inlineLogos, svgToPng } from './exportChart';

export interface PolygonChartProps {
  entities: GEntity[];
  interactions: GInteraction[];
  enabledTypes: Set<number>;
  orderMode?: OrderMode;
  manualOrder?: number[];
  pinnedFirst?: number;
  newInteractionIds?: Set<number>;
  newEntityIds?: Set<number>;
  onSelectEntity?: (e: GEntity) => void;
  onClusterMembers?: (members: GEntity[]) => void;
  sourceNames: Record<string, string>;
  queryUrl: string;
  title: string;
  height?: number;
  clusterKeep?: number | null;
  updatedAt?: number | null;
  note?: string;
}

const DRAW_CAP = 50000;

function isDark() {
  return document.documentElement.dataset.theme === 'dark';
}

export function PolygonChart(props: PolygonChartProps) {
  const { enabledTypes, sourceNames, queryUrl, title, height = 720 } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pickRef = useRef<HTMLCanvasElement | null>(null);
  const miniRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 800, h: height });
  const view = useRef({ k: 0.1, x: 400, y: 360 });
  const [tick, setTick] = useState(0);
  const [hoverEntity, setHoverEntity] = useState<number>(-1);
  const [tip, setTip] = useState<{ bundle: Bundle; x: number; y: number } | null>(null);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const tipHide = useRef<ReturnType<typeof setTimeout> | null>(null);
  const animStart = useRef(new Map<number, number>());
  const pickDirty = useRef(true);
  const geomCache = useRef<{ key: string; k: number; geoms: LineGeom[] } | null>(null);

  /* ---------- data → layout ---------- */
  const { ents, inter, members } = useMemo(() => {
    if (props.clusterKeep && props.entities.length > props.clusterKeep) {
      const c = clusterEntities(props.entities, props.interactions, props.clusterKeep, expanded, queryUrl);
      return { ents: c.entities, inter: c.interactions, members: c.members };
    }
    return { ents: props.entities, inter: props.interactions, members: new Map<number, GEntity[]>() };
  }, [props.entities, props.interactions, props.clusterKeep, expanded, queryUrl]);

  const ordered = useMemo(() => orderEntities(ents.filter((e) => e.record_url), inter, props.orderMode ?? 'seriation', props.manualOrder, props.pinnedFirst), [ents, inter, props.orderMode, props.manualOrder, props.pinnedFirst]);
  const layout = useMemo(() => computeLayout(ordered.map((e) => e.id)), [ordered]);
  const qt = useMemo(() => buildQuadTree(layout), [layout]);
  const visibleInter = useMemo(() => {
    const ok = inter.filter((i) => i.url && enabledTypes.has(i.type) && layout.index.has(i.s) && layout.index.has(i.t));
    return ok.length > DRAW_CAP ? ok.slice(0, DRAW_CAP) : ok;
  }, [inter, enabledTypes, layout]);
  const capped = useMemo(() => inter.filter((i) => enabledTypes.has(i.type) && layout.index.has(i.s) && layout.index.has(i.t)).length - visibleInter.length, [inter, enabledTypes, layout, visibleInter]);
  const groups = useMemo(() => groupPairs(layout, visibleInter), [layout, visibleInter]);
  const lineCount = useMemo(() => groups.reduce((n, g) => n + g.items.length, 0), [groups]);
  const entById = useMemo(() => new Map(ordered.map((e) => [e.id, e])), [ordered]);
  const incident = useMemo(() => {
    if (hoverEntity < 0) return null;
    const id = ordered[hoverEntity]?.id;
    return new Set(visibleInter.filter((i) => i.s === id || i.t === id).map((i) => i.id));
  }, [hoverEntity, ordered, visibleInter]);
  const neighbors = useMemo(() => {
    if (hoverEntity < 0) return null;
    const id = ordered[hoverEntity]?.id;
    const s = new Set<number>([id]);
    for (const i of visibleInter) {
      if (i.s === id) s.add(i.t);
      else if (i.t === id) s.add(i.s);
    }
    return s;
  }, [hoverEntity, ordered, visibleInter]);

  useEffect(() => {
    const now = performance.now();
    props.newInteractionIds?.forEach((id) => animStart.current.set(id, now));
  }, [props.newInteractionIds]);

  /* ---------- sizing / fit ---------- */
  const fit = useCallback(() => {
    const { w, h } = size;
    const k = Math.min(w, h) / (2 * layout.extent);
    view.current = { k, x: w / 2, y: h / 2 };
    pickDirty.current = true;
    setTick((t) => t + 1);
  }, [size, layout]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => fit(), [fit]);

  /* ---------- geometry at current scale ---------- */
  const geometry = useCallback((): LineGeom[] => {
    const k = view.current.k;
    const key = `${layout.n}:${visibleInter.length}:${groups.length}:${visibleInter[0]?.id ?? 0}:${visibleInter[visibleInter.length - 1]?.id ?? 0}`;
    const c = geomCache.current;
    if (c && c.key === key && Math.abs(c.k - k) / k < 0.08) return c.geoms;
    const geoms: LineGeom[] = [];
    for (const g of groups) pairGeometry(layout, g, k, geoms);
    geomCache.current = { key, k, geoms };
    return geoms;
  }, [layout, groups, visibleInter]);

  /* ---------- canvas render ---------- */
  const draw = useCallback(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    const { w, h } = size;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      cv.style.width = `${w}px`;
      cv.style.height = `${h}px`;
    }
    const ctx = cv.getContext('2d')!;
    const { k, x, y } = view.current;
    const dark = isDark();
    const fg = dark ? '#FFFFFF' : '#000000';
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = dark ? '#000000' : '#FFFFFF';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * x, dpr * y);
    const px = 1 / k;
    // viewport in world coords for culling
    const vx0 = -x / k, vy0 = -y / k, vx1 = (w - x) / k, vy1 = (h - y) / k;

    ctx.lineWidth = px;
    ctx.strokeStyle = '#808080';
    ctx.setLineDash([]);
    for (const pts of [layout.pos, layout.inner]) {
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
      ctx.stroke();
    }

    const geoms = geometry();
    const now = performance.now();
    type Batch = { path: Path2D; type: number; w: number; alpha: number; n: number };
    const batches = new Map<string, Batch>();
    const animating: { g: LineGeom; p: number }[] = [];
    for (const g of geoms) {
      const minX = Math.min(g.x1, g.x2, g.cx ?? Infinity), maxX = Math.max(g.x1, g.x2, g.cx ?? -Infinity);
      const minY = Math.min(g.y1, g.y2, g.cy ?? Infinity), maxY = Math.max(g.y1, g.y2, g.cy ?? -Infinity);
      if (maxX < vx0 || minX > vx1 || maxY < vy0 || minY > vy1) continue;
      if (animStart.current.size) {
        let st: number | undefined;
        for (const m of g.bundle.members) if ((st = animStart.current.get(m.id)) !== undefined) break;
        if (st !== undefined) {
          const p = (now - st) / 1600;
          if (p < 1) {
            animating.push({ g, p });
            continue;
          }
          g.bundle.members.forEach((m) => animStart.current.delete(m.id));
        }
      }
      const alpha = incident ? (incident.has(g.id) ? 1 : 0.07) : 1;
      const wb = Math.max(0.5, Math.round(g.width * 4) / 4) * (incident?.has(g.id) ? 1.6 : 1);
      const key = `${alpha}|${g.type}|${wb}`;
      let b = batches.get(key);
      if (!b) {
        b = { path: new Path2D(), type: g.type, w: wb, alpha, n: 0 };
        batches.set(key, b);
      }
      b.path.moveTo(g.x1, g.y1);
      if (g.cx !== undefined) b.path.quadraticCurveTo(g.cx, g.cy!, g.x2, g.y2);
      else b.path.lineTo(g.x2, g.y2);
      b.n++;
    }
    const sorted = [...batches.values()].sort((a, b) => a.alpha - b.alpha);
    const casing = geoms.length < 25000;
    for (const b of sorted) {
      const t = TYPE_BY_ID[b.type];
      ctx.globalAlpha = b.alpha;
      const dash = t.dash.map((d) => d * Math.max(1, b.w) * px);
      if (casing && b.w >= 0.75) {
        ctx.setLineDash(dash);
        ctx.strokeStyle = fg;
        ctx.lineWidth = (b.w + 2) * px;
        ctx.stroke(b.path);
      }
      ctx.strokeStyle = t.hex;
      ctx.lineWidth = Math.max(0.5, b.w) * px;
      ctx.setLineDash(dash);
      ctx.stroke(b.path);
    }
    ctx.setLineDash([]);
    for (const { g, p } of animating) {
      const t = TYPE_BY_ID[g.type];
      ctx.globalAlpha = Math.min(1, p * 1.5);
      ctx.strokeStyle = fg;
      ctx.lineWidth = (g.width + 2 + 6 * (1 - p)) * px;
      const path = new Path2D();
      path.moveTo(g.x1, g.y1);
      if (g.cx !== undefined) path.quadraticCurveTo(g.cx, g.cy!, g.x2, g.y2);
      else path.lineTo(g.x2, g.y2);
      ctx.stroke(path);
      ctx.strokeStyle = t.hex;
      ctx.lineWidth = (g.width + 3 * (1 - p)) * px;
      ctx.stroke(path);
    }
    ctx.globalAlpha = 1;

    // tiny vertices (<6px) are canvas dots; larger ones are DOM badges
    const s = layout.B * k;
    if (s < 6) {
      ctx.fillStyle = '#808080';
      const r = Math.max(1.3, s / 2) * px;
      ctx.beginPath();
      layout.pos.forEach((p, i) => {
        if (p.x < vx0 || p.x > vx1 || p.y < vy0 || p.y > vy1) return;
        if (hoverEntity === i) return;
        ctx.moveTo(p.x + r, p.y);
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      });
      ctx.fill();
      if (hoverEntity >= 0) {
        const p = layout.pos[hoverEntity];
        ctx.fillStyle = fg;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    pickDirty.current = true;
    if (animating.length) requestAnimationFrame(() => draw());
    drawMini();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size, layout, geometry, incident, hoverEntity]);

  const drawMini = () => {
    const mc = miniRef.current;
    if (!mc) return;
    const ctx = mc.getContext('2d')!;
    const S = mc.width;
    const dark = isDark();
    ctx.fillStyle = dark ? '#000' : '#fff';
    ctx.fillRect(0, 0, S, S);
    const sc = S / (2 * layout.extent);
    ctx.save();
    ctx.translate(S / 2, S / 2);
    ctx.scale(sc, sc);
    ctx.strokeStyle = '#808080';
    ctx.lineWidth = 1 / sc;
    ctx.beginPath();
    layout.pos.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
    const { k, x, y } = view.current;
    ctx.strokeStyle = dark ? '#fff' : '#000';
    ctx.lineWidth = 1.5 / sc;
    ctx.strokeRect(-x / k, -y / k, size.w / k, size.h / k);
    ctx.restore();
  };

  useEffect(() => {
    const id = requestAnimationFrame(() => draw());
    return () => cancelAnimationFrame(id);
  }, [draw, tick]);

  useEffect(() => {
    const obs = new MutationObserver(() => setTick((t) => t + 1));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => obs.disconnect();
  }, []);

  /* ---------- picking canvas for lines ---------- */
  const pickLine = (sx: number, sy: number): LineGeom | null => {
    const geoms = geometry();
    if (!geoms.length) return null;
    if (!pickRef.current) pickRef.current = document.createElement('canvas');
    const pc = pickRef.current;
    const { w, h } = size;
    const { k, x, y } = view.current;
    if (pickDirty.current) {
      pc.width = w;
      pc.height = h;
      const ctx = pc.getContext('2d', { willReadFrequently: true })!;
      ctx.clearRect(0, 0, w, h);
      ctx.setTransform(k, 0, 0, k, x, y);
      geoms.forEach((g, i) => {
        if (incident && !incident.has(g.id)) return;
        const c = i + 1;
        ctx.strokeStyle = `rgb(${c & 255},${(c >> 8) & 255},${(c >> 16) & 255})`;
        ctx.lineWidth = Math.max(5, g.width + 4) / k;
        ctx.beginPath();
        ctx.moveTo(g.x1, g.y1);
        if (g.cx !== undefined) ctx.quadraticCurveTo(g.cx, g.cy!, g.x2, g.y2);
        else ctx.lineTo(g.x2, g.y2);
        ctx.stroke();
      });
      pickDirty.current = false;
    }
    const d = pc.getContext('2d', { willReadFrequently: true })!.getImageData(Math.round(sx), Math.round(sy), 1, 1).data;
    if (d[3] < 250) return null;
    const idx = d[0] + (d[1] << 8) + (d[2] << 16) - 1;
    const g = geoms[idx];
    if (!g) return null;
    // verify geometrically (anti-aliased edges can blend ids)
    const wx = (sx - x) / k, wy = (sy - y) / k;
    const tol = Math.max(6, g.width + 4) / k;
    if (g.cx === undefined) {
      const dx = g.x2 - g.x1, dy = g.y2 - g.y1;
      const t = Math.max(0, Math.min(1, ((wx - g.x1) * dx + (wy - g.y1) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(g.x1 + t * dx - wx, g.y1 + t * dy - wy) > tol) return null;
    }
    return g;
  };

  /* ---------- pointer handling ---------- */
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);
  const toWorld = (sx: number, sy: number) => ({ x: (sx - view.current.x) / view.current.k, y: (sy - view.current.y) / view.current.k });
  const local = (e: { clientX: number; clientY: number }) => {
    const r = wrapRef.current!.getBoundingClientRect();
    return { sx: e.clientX - r.left, sy: e.clientY - r.top };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.chart-tools,.minimap,.tooltip,a')) return;
    const { sx, sy } = local(e);
    drag.current = { x: sx, y: sy, vx: view.current.x, vy: view.current.y, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const { sx, sy } = local(e);
    if (drag.current) {
      const dx = sx - drag.current.x, dy = sy - drag.current.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.current.moved = true;
      if (drag.current.moved) {
        view.current.x = drag.current.vx + dx;
        view.current.y = drag.current.vy + dy;
        setTip(null);
        setTick((t) => t + 1);
        return;
      }
    }
    if ((e.target as HTMLElement).closest('.tooltip,.chart-tools,.minimap')) return;
    const wpt = toWorld(sx, sy);
    const hit = qt.nearest(wpt.x, wpt.y, Math.max(layout.B * 0.6, 7 / view.current.k));
    if (hit !== hoverEntity) setHoverEntity(hit);
    if (hit >= 0) {
      setTip(null);
      return;
    }
    const line = pickLine(sx, sy);
    if (line) {
      if (tipHide.current) clearTimeout(tipHide.current);
      tipHide.current = null;
      if (tip?.bundle !== line.bundle) setTip({ bundle: line.bundle, x: sx, y: sy });
    } else if (tip && !tipHide.current) {
      tipHide.current = setTimeout(() => {
        setTip(null);
        tipHide.current = null;
      }, 500);
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved) {
      const { sx, sy } = local(e);
      const wpt = toWorld(sx, sy);
      const hit = qt.nearest(wpt.x, wpt.y, Math.max(layout.B * 0.6, 7 / view.current.k));
      if (hit >= 0) selectVertex(ordered[hit]);
    }
  };
  const selectVertex = (ent: GEntity) => {
    if (ent.id < 0) {
      props.onClusterMembers?.(members.get(ent.id) ?? []);
      setExpanded((s) => new Set([...s, ent.id]));
      return;
    }
    props.onSelectEntity?.(ent);
  };

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const sx = e.clientX - r.left, sy = e.clientY - r.top;
      const f = Math.exp(-e.deltaY * 0.0015);
      zoomAt(sx, sy, f);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });

  const zoomAt = (sx: number, sy: number, f: number) => {
    const v = view.current;
    const minK = Math.min(size.w, size.h) / (2 * layout.extent) * 0.5;
    const nk = Math.max(minK, Math.min(v.k * f, 8));
    const ff = nk / v.k;
    v.x = sx - (sx - v.x) * ff;
    v.y = sy - (sy - v.y) * ff;
    v.k = nk;
    setTip(null);
    setTick((t) => t + 1);
  };

  const onMiniClick = (e: React.MouseEvent) => {
    const mc = miniRef.current!;
    const r = mc.getBoundingClientRect();
    const sc = mc.width / (2 * layout.extent);
    const wx = (e.clientX - r.left - mc.width / 2) / sc;
    const wy = (e.clientY - r.top - mc.height / 2) / sc;
    const v = view.current;
    v.x = size.w / 2 - wx * v.k;
    v.y = size.h / 2 - wy * v.k;
    setTick((t) => t + 1);
  };

  /* ---------- exports ---------- */
  const exportSvg = async (png: boolean) => {
    setBusy(png ? 'PNG' : 'SVG');
    try {
      const logoData = png ? await inlineLogos(ordered) : new Map(ordered.filter((e) => e.logo_url).map((e) => [e.id, e.logo_url!]));
      const svg = buildSvg({ layout, entities: ordered, interactions: visibleInter, enabled: enabledTypes, dark: isDark(), title, queryUrl, sourceNames, logoData });
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      if (png) downloadBlob(await svgToPng(svg), `polygon-netwatch-${stamp}.png`);
      else downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), `polygon-netwatch-${stamp}.svg`);
    } finally {
      setBusy(null);
    }
  };

  /* ---------- DOM overlay (culled, level of detail) ---------- */
  const { k, x, y } = view.current;
  const s = Math.min(layout.B * k, 180);
  const overlay: React.ReactNode[] = [];
  const labelMax = Math.max(80, (layout.extent - layout.R - layout.B * 0.62) * k);
  if (s >= 6) {
    ordered.forEach((ent, i) => {
      const p = layout.pos[i];
      const sx = p.x * k + x, sy = p.y * k + y;
      if (sx < -s * 4 || sx > size.w + s * 4 || sy < -s * 4 || sy > size.h + s * 4) return;
      const a = layout.angle[i];
      const deg = (a * 180) / Math.PI;
      const flip = Math.cos(a) < 0;
      const dim = !!neighbors && !neighbors.has(ent.id);
      overlay.push(
        <div
          key={ent.id}
          className={`vertex${dim ? ' dimmed' : ''}${ent.status === 'dissolved' ? ' dissolved' : ''}${props.newEntityIds?.has(ent.id) ? ' new' : ''}`}
          style={{ left: sx, top: sy }}
          onPointerEnter={() => setHoverEntity(i)}
          onPointerLeave={() => setHoverEntity(-1)}
          onClick={() => selectVertex(ent)}
          title={`${ent.name} — ${ent.form_label ?? ent.abbrev}. Source: ${sourceNames[ent.source_id] ?? ent.source_id}`}
        >
          <EntityBadge size={s} abbrev={ent.abbrev} family={ent.family} logoUrl={ent.logo_url} mode={s >= 16 ? 'full' : 'monogram'} title={ent.name} />
          {s >= 40 && (
            <span className="label" style={{ maxWidth: labelMax, transform: flip ? `rotate(${deg + 180}deg) translate(calc(-100% - ${s * 0.62}px), -50%)` : `rotate(${deg}deg) translate(${s * 0.62}px, -50%)`, transformOrigin: '0 0', textAlign: flip ? 'right' : 'left' }}>
              {ent.name}
            </span>
          )}
        </div>,
      );
    });
  }

  const tipB = tip?.bundle ?? null;
  const tipIt = tipB?.members[0] ?? null;
  const tipType = tipB ? TYPE_BY_ID[tipB.type] : null;
  const tipBoth = !!tipB && tipB.members.some((m) => m.s !== tipIt!.s);
  const tipDates = tipB ? tipB.members.map((m) => m.date).filter(Boolean).sort() as string[] : [];
  const recentlyUpdated = props.updatedAt && Date.now() - props.updatedAt < 90_000;

  return (
    <div
      ref={wrapRef}
      className="chart"
      style={{ height }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={() => setHoverEntity(-1)}
      data-tick={tick}
    >
      <canvas ref={canvasRef} />
      <div className="overlay">{overlay}</div>
      {recentlyUpdated && <div className="updated">updated just now</div>}
      <div className="chart-tools">
        <button title="Zoom in" onClick={() => zoomAt(size.w / 2, size.h / 2, 1.4)}><ZoomIn size={16} /></button>
        <button title="Zoom out" onClick={() => zoomAt(size.w / 2, size.h / 2, 1 / 1.4)}><ZoomOut size={16} /></button>
        <button title="Fit to screen" onClick={fit}><Maximize size={16} /></button>
        <button title="Export SVG (vector, with source links)" onClick={() => exportSvg(false)} disabled={!!busy}><FileCode2 size={16} /></button>
        <button title="Export PNG" onClick={() => exportSvg(true)} disabled={!!busy}><FileImage size={16} /></button>
      </div>
      <canvas ref={miniRef} className="minimap" width={140} height={140} onClick={onMiniClick} />
      <div className="chart-note">
        {ordered.length} vertices · {visibleInter.length.toLocaleString()} interactions drawn as {lineCount.toLocaleString()} lines (one per pair and type)
        {capped > 0 && ` · ${capped.toLocaleString()} more beyond the 50,000 draw cap (listed in the table)`}
        {props.note && ` · ${props.note}`}
        {busy && ` · exporting ${busy}…`}
      </div>
      {tipIt && tipType && (
        <div
          className="tooltip"
          style={{ left: Math.min(tip!.x + 14, size.w - 350), top: Math.min(tip!.y + 14, size.h - 170) }}
          onPointerEnter={() => tipHide.current && (clearTimeout(tipHide.current), (tipHide.current = null))}
          onPointerLeave={() => setTip(null)}
        >
          <div className="t-type">
            <svg width="28" height="8"><line x1="0" y1="4" x2="28" y2="4" stroke="var(--casing)" strokeWidth="5" /><line x1="0" y1="4" x2="28" y2="4" stroke={tipType.hex} strokeWidth="3" strokeDasharray={tipType.dash.join(' ')} /></svg>
            {tipType.name} <span className="muted">({tipType.colorName})</span>
          </div>
          <div style={{ marginTop: 4 }}>
            <b>{entById.get(tipIt.s)?.name ?? tipIt.s}</b> {tipBoth ? '↔' : '→'} <b>{entById.get(tipIt.t)?.name ?? tipIt.t}</b>
          </div>
          {tipB!.members.length === 1 ? (
            <>
              <div className="small">Date: {tipIt.date ?? 'not recorded'} · Amount: {fmtAmount(tipIt.amount, tipIt.currency)}</div>
              <div className="small">Confidence {Math.round(tipIt.conf * 100)}%{tipIt.media ? ' · media-reported' : ''}</div>
              <div className="small" style={{ marginTop: 4 }}>
                Source: {sourceNames[tipIt.src] ?? tipIt.src} · <a href={tipIt.url} target="_blank" rel="noopener noreferrer">Source ↗</a>
              </div>
            </>
          ) : (
            <>
              <div className="small">
                {tipB!.members.length.toLocaleString()} records · total {fmtAmount(tipB!.amount, tipB!.currency === 'mixed' ? 'mixed currencies' : tipB!.currency)}
                {tipDates.length > 0 && ` · ${tipDates[0]} to ${tipDates[tipDates.length - 1]}`}
              </div>
              <ul className="tip-list">
                {tipB!.members.slice(0, 6).map((m) => (
                  <li key={m.id}>
                    <span className="mono tiny">{m.date ?? 'n.d.'}</span> {fmtAmount(m.amount, m.currency)}{m.media ? ' (media)' : ''} ·{' '}
                    <a href={m.url} target="_blank" rel="noopener noreferrer">{sourceNames[m.src] ?? m.src} ↗</a>
                  </li>
                ))}
              </ul>
              {tipB!.members.length > 6 && (
                <button className="ghost tiny" style={{ padding: 0 }} onClick={() => { const e = entById.get(tipIt.s); if (e) selectVertex(e); }}>
                  + {(tipB!.members.length - 6).toLocaleString()} more records — open entity panel
                </button>
              )}
            </>
          )}
          <div className="tiny muted">Line thickness reflects the {tipB!.members.length > 1 ? 'summed disclosed amount and record count' : 'disclosed amount'}.</div>
        </div>
      )}
    </div>
  );
}
