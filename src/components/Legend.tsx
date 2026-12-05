import { INTERACTION_TYPES } from '../../shared/interactionTypes';
import { FAMILY_SHAPES, LEGAL_FORM_RULES, FALLBACK_FORM } from '../../shared/legalForms';
import { shapePath } from './chart/Badge';

export function Legend({ enabled, onToggle, counts, onAll }: { enabled: Set<number>; onToggle: (id: number) => void; counts: Record<number, number>; onAll: (on: boolean) => void }) {
  return (
    <div className="panel">
      <div className="panel-head">
        <h3 className="grow">Interaction types</h3>
        <button className="ghost tiny" onClick={() => onAll(true)}>all</button>
        <button className="ghost tiny" onClick={() => onAll(false)}>none</button>
      </div>
      <div className="panel-body" style={{ padding: 6 }}>
        {INTERACTION_TYPES.map((t) => (
          <div key={t.id} className={`legend-item${enabled.has(t.id) ? '' : ' off'}`} onClick={() => onToggle(t.id)} role="switch" aria-checked={enabled.has(t.id)} title={`${t.dashLabel}; hue ${t.hueDeg}°; click to toggle`}>
            <svg width="34" height="10" aria-hidden>
              <line x1="1" y1="5" x2="33" y2="5" stroke="var(--casing)" strokeWidth="5" />
              <line x1="1" y1="5" x2="33" y2="5" stroke={t.hex} strokeWidth="3" strokeDasharray={t.dash.map((d) => d * 1.2).join(' ')} />
            </svg>
            <span className="names">
              <span className="mono" style={{ fontSize: 11 }}>{t.colorName}</span>
              <span className="muted"> · {t.hex}</span>
              <br />
              {t.name}
            </span>
            <span className="row" style={{ gap: 6 }}>
              <span className="mono tiny">{counts[t.id] ?? 0}</span>
              <a className="src-link" href={t.definitionUrl} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} title="Definition source">def ↗</a>
            </span>
          </div>
        ))}
        <p className="tiny muted" style={{ margin: '6px 4px 0' }}>Each type also has a distinct dash pattern, so close hues stay distinguishable. These 17 hues are the only non-gray colours on the site.</p>
      </div>
    </div>
  );
}

export function LogoKey() {
  const forms = [...LEGAL_FORM_RULES, FALLBACK_FORM];
  return (
    <details className="panel">
      <summary className="panel-head" style={{ cursor: 'pointer' }}>
        <h3>Logo key</h3>
      </summary>
      <div className="panel-body stack">
        <p className="small" style={{ margin: 0 }}>Real logos (Wikimedia Commons via Wikidata P154) are shown in grayscale inside a ringed circle. Entities without a logo get a monogram of their legal/structural form; the badge shape encodes the structural family.</p>
        {Object.entries(FAMILY_SHAPES).map(([fam, v]) => (
          <div key={fam} className="row small">
            <svg width="22" height="22"><path d={shapePath(v.shape, 22)} fill="var(--bg)" stroke="var(--fg)" strokeWidth="1.5" /></svg>
            <span><b className="mono">{v.shape}</b> — {v.label}</span>
          </div>
        ))}
        <div className="table-wrap" style={{ maxHeight: 260 }}>
          <table>
            <thead><tr><th>Abbr.</th><th>Meaning</th><th>Source</th></tr></thead>
            <tbody>
              {forms.map((f) => (
                <tr key={f.abbrev + f.label}>
                  <td className="mono">{f.abbrev}</td>
                  <td>{f.label}</td>
                  <td><a className="src-link" href={f.definitionUrl} target="_blank" rel="noopener noreferrer">def ↗</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </details>
  );
}
