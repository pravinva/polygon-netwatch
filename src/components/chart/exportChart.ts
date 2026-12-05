import type { GEntity, GInteraction } from '../../lib/api';
import { fmtAmount } from '../../lib/api';
import { TYPE_BY_ID, INTERACTION_TYPES } from '../../../shared/interactionTypes';
import { FAMILY_SHAPES } from '../../../shared/legalForms';
import { type Layout, type LineGeom, groupPairs, pairGeometry } from './geometry';
import { shapePath } from './Badge';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface ExportInput {
  layout: Layout;
  entities: GEntity[]; // in vertex order
  interactions: GInteraction[];
  enabled: Set<number>;
  dark: boolean;
  title: string;
  queryUrl: string;
  sourceNames: Record<string, string>;
  logoData?: Map<number, string>;
}

/** Full vector SVG built from data (not a screenshot). Every element is wrapped in a link to its source record. */
export function buildSvg(inp: ExportInput): string {
  const { layout, entities, dark } = inp;
  const fg = dark ? '#FFFFFF' : '#000000';
  const bg = dark ? '#000000' : '#FFFFFF';
  const ext = layout.extent;
  const legendW = ext * 0.9;
  const W = ext * 2 + legendW;
  const H = ext * 2;
  const k = layout.R / 900; // px → world for strokes
  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${-ext} ${-ext} ${W} ${H}" width="${Math.round(W / k / 2)}" height="${Math.round(H / k / 2)}">`);
  parts.push(`<defs><filter id="gray"><feColorMatrix type="saturate" values="0"/></filter></defs>`);
  parts.push(`<rect x="${-ext}" y="${-ext}" width="${W}" height="${H}" fill="${bg}"/>`);
  parts.push(`<title>${esc(inp.title)}</title>`);
  const poly = (pts: { x: number; y: number }[]) => pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  parts.push(`<a href="${esc(inp.queryUrl)}" target="_blank"><title>How this chart was built: query + methodology</title>`);
  parts.push(`<polygon points="${poly(layout.pos)}" fill="none" stroke="#808080" stroke-width="${k}"/>`);
  parts.push(`<polygon points="${poly(layout.inner)}" fill="none" stroke="#808080" stroke-width="${k}"/></a>`);

  const groups = groupPairs(layout, inp.interactions.filter((i) => inp.enabled.has(i.type)));
  const geoms: LineGeom[] = [];
  const scale = 1 / k;
  groups.forEach((g) => pairGeometry(layout, g, scale, geoms));
  const names = new Map(entities.map((e) => [e.id, e.name]));
  for (const l of geoms) {
    const it = l.bundle.members[0];
    const nrec = l.bundle.members.length;
    const t = TYPE_BY_ID[l.type];
    const d = l.cx !== undefined ? `M${l.x1.toFixed(1)},${l.y1.toFixed(1)} Q${l.cx.toFixed(1)},${l.cy!.toFixed(1)} ${l.x2.toFixed(1)},${l.y2.toFixed(1)}` : `M${l.x1.toFixed(1)},${l.y1.toFixed(1)} L${l.x2.toFixed(1)},${l.y2.toFixed(1)}`;
    const w = l.width * k;
    const dash = t.dash.length ? ` stroke-dasharray="${t.dash.map((x) => (x * w).toFixed(1)).join(' ')}"` : '';
    const tip = nrec > 1
      ? `${t.name}: ${names.get(it.s)} ↔ ${names.get(it.t)}; ${nrec} records, total ${fmtAmount(l.bundle.amount, l.bundle.currency)}; link opens the most recent record (all records in the Sources CSV)`
      : `${t.name}: ${names.get(it.s)} → ${names.get(it.t)}; ${it.date ?? 'date n/a'}; ${fmtAmount(it.amount, it.currency)}; source: ${inp.sourceNames[it.src] ?? it.src}`;
    parts.push(`<a href="${esc(it.url)}" target="_blank"><title>${esc(tip)}</title><path d="${d}" fill="none" stroke="${fg}" stroke-width="${(w + 2 * k).toFixed(2)}"${dash}/><path d="${d}" fill="none" stroke="${t.hex}" stroke-width="${w.toFixed(2)}"${dash}/></a>`);
  }

  entities.forEach((e, i) => {
    const p = layout.pos[i];
    const s = layout.B;
    const shape = FAMILY_SHAPES[e.family]?.shape ?? 'circle';
    const logo = inp.logoData?.get(e.id) ?? null;
    const x0 = p.x - s / 2;
    const y0 = p.y - s / 2;
    parts.push(`<a href="${esc(e.record_url)}" target="_blank"><title>${esc(`${e.name} (${e.abbrev}) — source: ${inp.sourceNames[e.source_id] ?? e.source_id}`)}</title><g transform="translate(${x0.toFixed(1)},${y0.toFixed(1)})">`);
    if (logo) {
      parts.push(`<circle cx="${s / 2}" cy="${s / 2}" r="${s / 2}" fill="#FFFFFF" stroke="${fg}" stroke-width="${s / 20}"/><image href="${logo}" x="${s * 0.15}" y="${s * 0.15}" width="${s * 0.7}" height="${s * 0.7}" filter="url(#gray)" preserveAspectRatio="xMidYMid meet"/>`);
    } else {
      const txt = e.abbrev.slice(0, 4);
      parts.push(`<path d="${shapePath(shape, s)}" fill="${bg}" stroke="${fg}" stroke-width="${s / 22}"/><text x="${s / 2}" y="${s / 2}" text-anchor="middle" dominant-baseline="central" font-family="IBM Plex Mono, monospace" font-weight="600" font-size="${s * (txt.length <= 2 ? 0.36 : txt.length === 3 ? 0.3 : 0.24)}" fill="${fg}">${esc(txt)}</text>`);
    }
    parts.push(`</g></a>`);
    const a = layout.angle[i];
    const lr = layout.R + s * 0.75;
    const lx = lr * Math.cos(a);
    const ly = lr * Math.sin(a);
    const deg = (a * 180) / Math.PI;
    const flip = Math.cos(a) < 0;
    const fs = Math.max(12 * k * 1.4, Math.min(s * 0.32, layout.R * 0.045));
    parts.push(`<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" transform="rotate(${(flip ? deg + 180 : deg).toFixed(2)} ${lx.toFixed(1)} ${ly.toFixed(1)})" text-anchor="${flip ? 'end' : 'start'}" dominant-baseline="central" font-family="IBM Plex Mono, monospace" font-size="${fs.toFixed(1)}" fill="${fg}"${e.status === 'dissolved' ? ' text-decoration="line-through"' : ''}>${esc(e.name.slice(0, 48))}</text>`);
  });

  // legend + footnote
  const lx = ext + ext * 0.05;
  let ly = -ext + ext * 0.06;
  const lh = ext * 0.07;
  const lfs = lh * 0.45;
  parts.push(`<text x="${lx}" y="${ly}" font-family="IBM Plex Mono, monospace" font-weight="600" font-size="${lfs * 1.2}" fill="${fg}">${esc(inp.title)}</text>`);
  ly += lh;
  for (const t of INTERACTION_TYPES) {
    if (!inp.enabled.has(t.id)) continue;
    const dash = t.dash.length ? ` stroke-dasharray="${t.dash.map((x) => x * lfs * 0.25).join(' ')}"` : '';
    parts.push(`<a href="${t.definitionUrl}" target="_blank"><title>Definition source: ${esc(t.definitionUrl)}</title><line x1="${lx}" y1="${ly}" x2="${lx + lh * 1.4}" y2="${ly}" stroke="${fg}" stroke-width="${lfs * 0.5}"/><line x1="${lx}" y1="${ly}" x2="${lx + lh * 1.4}" y2="${ly}" stroke="${t.hex}" stroke-width="${lfs * 0.32}"${dash}/><text x="${lx + lh * 1.7}" y="${ly}" dominant-baseline="central" font-family="IBM Plex Mono, monospace" font-size="${lfs}" fill="${fg}">${esc(`${t.colorName} — ${t.name}`)}</text></a>`);
    ly += lh * 0.8;
  }
  ly += lh * 0.5;
  parts.push(`<a href="${esc(inp.queryUrl)}" target="_blank"><text x="${lx}" y="${ly}" font-family="IBM Plex Mono, monospace" font-size="${lfs * 0.8}" fill="${fg}" text-decoration="underline">How this chart was built (API query) ↗</text></a>`);
  ly += lh * 0.7;
  parts.push(`<text x="${lx}" y="${ly}" font-family="IBM Plex Mono, monospace" font-size="${lfs * 0.7}" fill="#808080">${esc(`${entities.length} vertices, ${geoms.length} interactions. Free public sources only; coverage is partial.`)}</text>`);
  parts.push('</svg>');
  return parts.join('\n');
}

/** Fetch logos as data URLs (Commons serves CORS headers) so the SVG can be rasterised to PNG. */
export async function inlineLogos(entities: GEntity[], max = 250): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const todo = entities.filter((e) => e.logo_url).slice(0, max);
  await Promise.all(
    todo.map(async (e) => {
      try {
        const res = await fetch(e.logo_url!, { mode: 'cors' });
        if (!res.ok) return;
        const blob = await res.blob();
        const url = await new Promise<string>((resolve) => {
          const r = new FileReader();
          r.onload = () => resolve(String(r.result));
          r.readAsDataURL(blob);
        });
        out.set(e.id, url);
      } catch {
        /* falls back to monogram */
      }
    }),
  );
  return out;
}

export async function svgToPng(svg: string, maxPx = 4000): Promise<Blob> {
  const blob = new Blob([svg], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.src = url;
  await img.decode();
  const ratio = img.width / img.height;
  const w = Math.min(maxPx, Math.max(1600, img.width));
  const h = Math.round(w / ratio);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d')!.drawImage(img, 0, 0, w, h);
  URL.revokeObjectURL(url);
  return new Promise((resolve) => c.toBlob((b) => resolve(b!), 'image/png'));
}
