import type { GEntity, GInteraction } from '../../lib/api';

export interface Pt {
  x: number;
  y: number;
}

export interface Layout {
  n: number;
  R: number;
  /** inner polygon radius (0.5R) */
  r: number;
  /** badge size in world units */
  B: number;
  pos: Pt[];
  angle: number[];
  inner: Pt[];
  index: Map<number, number>;
  /** world-space half extent including labels, for fit-to-screen */
  extent: number;
}

/**
 * Outer polygon: regular n-gon, vertex i at angle 2πi/n − π/2, radius R = max(2000, n·64/2π) so 40-unit badges never overlap.
 * Inner polygon: regular n-gon at radius 0.5R, rotated by π/n, so each inner vertex sits on the ray through an outer side's midpoint.
 */
export function computeLayout(ids: number[]): Layout {
  const n = ids.length;
  const R = Math.max(2000, (n * 64) / (2 * Math.PI));
  const chord = 2 * R * Math.sin(Math.PI / Math.max(n, 3));
  const B = Math.max(40, Math.min(chord * 0.6, R * 0.18));
  const pos: Pt[] = [];
  const angle: number[] = [];
  const inner: Pt[] = [];
  const index = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n - Math.PI / 2;
    angle.push(a);
    pos.push({ x: R * Math.cos(a), y: R * Math.sin(a) });
    const ai = a + Math.PI / n;
    inner.push({ x: 0.5 * R * Math.cos(ai), y: 0.5 * R * Math.sin(ai) });
    index.set(ids[i], i);
  }
  return { n, R, r: 0.5 * R, B, pos, angle, inner, index, extent: R + B * 0.6 + Math.max(B * 2.2, R * 0.28) };
}

export interface LineGeom {
  /** representative interaction id (first member of the bundle) */
  id: number;
  type: number;
  bundle: Bundle;
  /** start/end */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** quadratic control point when bowed (adjacent vertices) */
  cx?: number;
  cy?: number;
  width: number;
}

/** All interactions of one type between one pair of vertices, drawn as a single line (so a pair has at most 17 parallels). */
export interface Bundle {
  type: number;
  members: GInteraction[];
  /** sum of disclosed amounts, or null when none disclosed */
  amount: number | null;
  /** single currency when all disclosed amounts share it */
  currency: string | null;
}

export interface PairGroup {
  a: number; // vertex index (lower)
  b: number;
  items: Bundle[];
  adjacent: boolean;
}

export function groupPairs(layout: Layout, interactions: GInteraction[]): PairGroup[] {
  const groups = new Map<string, PairGroup>();
  const bundles = new Map<string, Bundle>();
  const n = layout.n;
  for (const it of interactions) {
    const ia = layout.index.get(it.s);
    const ib = layout.index.get(it.t);
    if (ia === undefined || ib === undefined || ia === ib) continue;
    const [a, b] = ia < ib ? [ia, ib] : [ib, ia];
    const key = `${a}:${b}`;
    let g = groups.get(key);
    if (!g) {
      const d = b - a;
      g = { a, b, items: [], adjacent: d === 1 || d === n - 1 || n === 3 };
      groups.set(key, g);
    }
    const bk = `${key}:${it.type}`;
    let bu = bundles.get(bk);
    if (!bu) {
      bu = { type: it.type, members: [], amount: null, currency: null };
      bundles.set(bk, bu);
      g.items.push(bu);
    }
    bu.members.push(it);
    if (it.amount != null) {
      bu.amount = (bu.amount ?? 0) + it.amount;
      if (bu.currency === null) bu.currency = it.currency;
      else if (it.currency && it.currency !== bu.currency) bu.currency = 'mixed';
    }
  }
  for (const g of groups.values()) {
    g.items.sort((x, y) => x.type - y.type);
    for (const bu of g.items) bu.members.sort((x, y) => (y.date ?? '').localeCompare(x.date ?? '') || x.id - y.id);
  }
  return [...groups.values()];
}

/** Line width in screen px: scales gently with total amount and record count, thinner at high vertex counts. */
export function lineWidth(amount: number | null, n: number, count = 1): number {
  const base = 1 + (amount && amount > 0 ? Math.min(3, Math.log10(1 + amount / 1e5) * 0.6) : 0) + Math.min(1.5, Math.log10(count) * 0.6);
  const k = n > 400 ? 0.45 : n > 150 ? 0.65 : n > 60 ? 0.85 : 1;
  return base * k;
}

/**
 * Parallel lines for a pair: evenly spaced, offset perpendicular to the chord, never overlapping at the current zoom
 * (spacing ≥ widest line + 1.5 px). Adjacent pairs bow inward with nested arcs.
 */
export function pairGeometry(layout: Layout, g: PairGroup, scale: number, out: LineGeom[]) {
  const A = layout.pos[g.a];
  const Bp = layout.pos[g.b];
  const dx = Bp.x - A.x;
  const dy = Bp.y - A.y;
  const len = Math.hypot(dx, dy) || 1;
  const px = -dy / len;
  const py = dx / len;
  const k = g.items.length;
  const widths = g.items.map((bu) => lineWidth(bu.amount, layout.n, bu.members.length));
  const maxW = Math.max(...widths);
  const chordPx = len * scale;
  let spacingPx = Math.max(maxW + 1.5, Math.min(layout.B * 0.08 * scale, 8));
  if (k * spacingPx > chordPx * 0.5) spacingPx = Math.max(0.3, (chordPx * 0.5) / k);
  const spacing = spacingPx / scale;
  if (!g.adjacent) {
    for (let j = 0; j < k; j++) {
      const o = (j - (k - 1) / 2) * spacing;
      out.push({ id: g.items[j].members[0].id, type: g.items[j].type, bundle: g.items[j], x1: A.x + px * o, y1: A.y + py * o, x2: Bp.x + px * o, y2: Bp.y + py * o, width: widths[j] });
    }
    return;
  }
  // inward normal: from chord midpoint toward the centre
  const mx = (A.x + Bp.x) / 2;
  const my = (A.y + Bp.y) / 2;
  const ml = Math.hypot(mx, my) || 1;
  const nx = -mx / ml;
  const ny = -my / ml;
  const bow0 = Math.max(len * 0.14, layout.B * 0.5);
  for (let j = 0; j < k; j++) {
    const depth = bow0 + j * spacing;
    out.push({ id: g.items[j].members[0].id, type: g.items[j].type, bundle: g.items[j], x1: A.x, y1: A.y, x2: Bp.x, y2: Bp.y, cx: mx + nx * depth * 2, cy: my + ny * depth * 2, width: widths[j] });
  }
}

/* ---------------- ordering ---------------- */

export type OrderMode = 'seriation' | 'alpha' | 'country' | 'manual';

const CLASS_ORDER = ['financial', 'tech', 'un', 'humanitarian', 'media', 'other'];

/** Group by classification, then greedily seriate within each group so heavily connected entities sit close together. */
export function orderEntities(entities: GEntity[], interactions: GInteraction[], mode: OrderMode, manual?: number[], pinnedFirst?: number): GEntity[] {
  let out: GEntity[];
  if (mode === 'manual' && manual?.length) {
    const byId = new Map(entities.map((e) => [e.id, e]));
    out = manual.map((id) => byId.get(id)).filter(Boolean) as GEntity[];
    const seen = new Set(out.map((e) => e.id));
    out.push(...entities.filter((e) => !seen.has(e.id)));
  } else if (mode === 'alpha') out = [...entities].sort((a, b) => a.name.localeCompare(b.name));
  else if (mode === 'country') out = [...entities].sort((a, b) => (a.country ?? 'ZZ').localeCompare(b.country ?? 'ZZ') || b.degree - a.degree);
  else {
    const adj = new Map<number, Map<number, number>>();
    const ids = new Set(entities.map((e) => e.id));
    for (const it of interactions) {
      if (!ids.has(it.s) || !ids.has(it.t)) continue;
      for (const [u, v] of [[it.s, it.t], [it.t, it.s]]) {
        if (!adj.has(u)) adj.set(u, new Map());
        adj.get(u)!.set(v, (adj.get(u)!.get(v) ?? 0) + 1);
      }
    }
    out = [];
    for (const cls of CLASS_ORDER) {
      const group = entities.filter((e) => (CLASS_ORDER.includes(e.classification) ? e.classification : 'other') === cls);
      if (!group.length) continue;
      const remaining = new Set(group.map((e) => e.id));
      const byId = new Map(group.map((e) => [e.id, e]));
      let cur = [...group].sort((a, b) => b.degree - a.degree)[0].id;
      while (remaining.size) {
        remaining.delete(cur);
        out.push(byId.get(cur)!);
        if (!remaining.size) break;
        const window = out.slice(-3).map((e) => e.id);
        let best = -1;
        let bestScore = -1;
        for (const cand of remaining) {
          let s = 0;
          for (const w of window) s += adj.get(w)?.get(cand) ?? 0;
          const score = s * 1000 + byId.get(cand)!.degree / 1e6;
          if (score > bestScore) {
            bestScore = score;
            best = cand;
          }
        }
        cur = best;
      }
    }
  }
  if (pinnedFirst !== undefined) {
    const i = out.findIndex((e) => e.id === pinnedFirst);
    if (i > 0) out = [out[i], ...out.slice(0, i), ...out.slice(i + 1)];
  }
  return out;
}

/* ---------------- quadtree (vertex hit-testing) ---------------- */

export class QuadTree {
  private items: { x: number; y: number; i: number }[] = [];
  private kids: QuadTree[] | null = null;
  private x0: number;
  private y0: number;
  private size: number;
  private depth: number;
  constructor(x0: number, y0: number, size: number, depth = 0) {
    this.x0 = x0;
    this.y0 = y0;
    this.size = size;
    this.depth = depth;
  }
  insert(p: { x: number; y: number; i: number }): void {
    if (this.kids) return this.child(p).insert(p);
    this.items.push(p);
    if (this.items.length > 8 && this.depth < 10) {
      const h = this.size / 2;
      this.kids = [
        new QuadTree(this.x0, this.y0, h, this.depth + 1),
        new QuadTree(this.x0 + h, this.y0, h, this.depth + 1),
        new QuadTree(this.x0, this.y0 + h, h, this.depth + 1),
        new QuadTree(this.x0 + h, this.y0 + h, h, this.depth + 1),
      ];
      const its = this.items;
      this.items = [];
      its.forEach((it) => this.child(it).insert(it));
    }
  }
  private child(p: { x: number; y: number }) {
    const h = this.size / 2;
    return this.kids![(p.x >= this.x0 + h ? 1 : 0) + (p.y >= this.y0 + h ? 2 : 0)];
  }
  nearest(x: number, y: number, radius: number): number {
    let best = -1;
    let bestD = radius * radius;
    const visit = (t: QuadTree) => {
      if (x + radius < t.x0 || x - radius > t.x0 + t.size || y + radius < t.y0 || y - radius > t.y0 + t.size) return;
      for (const it of t.items) {
        const d = (it.x - x) ** 2 + (it.y - y) ** 2;
        if (d <= bestD) {
          bestD = d;
          best = it.i;
        }
      }
      t.kids?.forEach(visit);
    };
    visit(this);
    return best;
  }
}

export function buildQuadTree(layout: Layout): QuadTree {
  const s = layout.R * 2.6;
  const qt = new QuadTree(-s / 2, -s / 2, s);
  layout.pos.forEach((p, i) => qt.insert({ x: p.x, y: p.y, i }));
  return qt;
}

/* ---------------- clustering (level of detail for low-degree entities) ---------------- */

export interface ClusterResult {
  entities: GEntity[];
  interactions: GInteraction[];
  members: Map<number, GEntity[]>;
}

/** Collapses entities beyond the top `keep` (by degree) into one labelled cluster vertex per classification. */
export function clusterEntities(entities: GEntity[], interactions: GInteraction[], keep: number, expanded: Set<number>, queryUrl: string): ClusterResult {
  const sorted = [...entities].sort((a, b) => b.degree - a.degree);
  const kept = new Set(sorted.slice(0, keep).map((e) => e.id));
  const members = new Map<number, GEntity[]>();
  const clusterOf = new Map<number, number>();
  CLASS_ORDER.forEach((cls, ci) => {
    const cid = -(ci + 1);
    if (expanded.has(cid)) {
      sorted.filter((e) => !kept.has(e.id) && (CLASS_ORDER.includes(e.classification) ? e.classification : 'other') === cls).forEach((e) => kept.add(e.id));
      return;
    }
    const m = sorted.filter((e) => !kept.has(e.id) && (CLASS_ORDER.includes(e.classification) ? e.classification : 'other') === cls);
    if (!m.length) return;
    members.set(cid, m);
    m.forEach((e) => clusterOf.set(e.id, cid));
  });
  const clusterEnts: GEntity[] = [...members.entries()].map(([cid, m]) => ({
    id: cid,
    name: `Cluster: ${m.length} ${m[0].classification} entities`,
    abbrev: `+${m.length}`,
    form_label: 'Cluster of lower-connectivity entities (click to expand)',
    form_url: null,
    family: 'other',
    classification: m[0].classification,
    tags: ['cluster'],
    country: null,
    logo_url: null,
    logo_page_url: null,
    logo_license: null,
    status: 'active',
    degree: m.reduce((s, e) => s + e.degree, 0),
    wdeg: 0,
    parent_id: null,
    record_url: queryUrl,
    source_id: 'polygon_netwatch',
  }));
  const remap = (id: number) => clusterOf.get(id) ?? id;
  const inter = interactions
    .map((it) => ({ ...it, s: remap(it.s), t: remap(it.t) }))
    .filter((it) => it.s !== it.t);
  return { entities: [...entities.filter((e) => kept.has(e.id)), ...clusterEnts], interactions: inter, members };
}
