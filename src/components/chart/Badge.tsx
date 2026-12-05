import { useState } from 'react';
import type { Family } from '../../lib/api';
import { FAMILY_SHAPES } from '../../../shared/legalForms';

export function shapePath(shape: string, s: number): string {
  const h = s / 2;
  switch (shape) {
    case 'square':
      return `M1,1 H${s - 1} V${s - 1} H1 Z`;
    case 'diamond':
      return `M${h},1 L${s - 1},${h} L${h},${s - 1} L1,${h} Z`;
    case 'hexagon': {
      const r = h - 1;
      return Array.from({ length: 6 }, (_, i) => {
        const a = (Math.PI / 3) * i - Math.PI / 2;
        return `${i ? 'L' : 'M'}${(h + r * Math.cos(a)).toFixed(2)},${(h + r * Math.sin(a)).toFixed(2)}`;
      }).join(' ') + ' Z';
    }
    case 'triangle':
      return `M${h},1 L${s - 1},${s - 1} L1,${s - 1} Z`;
    default:
      return `M${h},1 A${h - 1},${h - 1} 0 1 1 ${h - 0.01},1 Z`;
  }
}

/** Grayscale entity badge: real logo (CSS grayscale, ringed) or a generated monogram whose shape encodes the structural family. */
export function EntityBadge({ size, abbrev, family, logoUrl, mode, title }: { size: number; abbrev: string; family: Family; logoUrl?: string | null; mode: 'monogram' | 'full'; title?: string }) {
  const [failed, setFailed] = useState(false);
  const shape = FAMILY_SHAPES[family]?.shape ?? 'circle';
  if (mode === 'full' && logoUrl && !failed) {
    return (
      <span className="badge" style={{ display: 'block', width: size, height: size, borderRadius: '50%', border: `${Math.max(1, size / 20)}px solid var(--fg)`, background: 'var(--white)', overflow: 'hidden' }} title={title}>
        <img className="logo-img" src={logoUrl} alt="" width={size} height={size} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} style={{ width: '100%', height: '100%', padding: size * 0.12 }} />
      </span>
    );
  }
  const text = abbrev.length > 4 ? abbrev.slice(0, 4) : abbrev;
  const fs = size * (text.length <= 2 ? 0.36 : text.length === 3 ? 0.3 : 0.24);
  return (
    <svg className="badge" width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ display: 'block' }}>
      <title>{title}</title>
      <path d={shapePath(shape, size)} fill="var(--bg)" stroke="var(--fg)" strokeWidth={Math.max(1, size / 22)} />
      {size >= 14 && (
        <text x={size / 2} y={size / 2 + (shape === 'triangle' ? size * 0.12 : 0)} textAnchor="middle" dominantBaseline="central" fontFamily="IBM Plex Mono, monospace" fontWeight={600} fontSize={fs} fill="var(--fg)">
          {text}
        </text>
      )}
    </svg>
  );
}
