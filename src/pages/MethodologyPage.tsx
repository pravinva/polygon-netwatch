import { INTERACTION_TYPES } from '../../shared/interactionTypes';
import { LEGAL_FORM_RULES, FAMILY_SHAPES } from '../../shared/legalForms';

export function MethodologyPage() {
  return (
    <div className="page prose" style={{ maxWidth: 900 }}>
      <h1>Methodology</h1>
      <h2>Geometry</h2>
      <p>
        Each chart is a regular n-gon (3 ≤ n ≤ 1000) of circumradius R = max(2000, n·64 / 2π) in chart units, so adjacent vertices are always at least 64 units apart.
        Vertex i sits at angle 2πi/n − π/2. A second, inner regular n-gon of radius 0.5R is rotated by π/n so that each inner vertex lies on the ray through the midpoint of an outer side.
        Lines between non-adjacent vertices are drawn as chords through the inner polygon region; lines between adjacent vertices bow inward as quadratic curves so they never sit on the outer edge.
      </p>
      <p>
        When two entities share several interactions, each is drawn as a parallel copy offset perpendicular to the chord. The spacing is at least the widest line plus 1.5 px, so parallel lines never overlap; adjacent-vertex bows are nested instead.
        Line thickness scales logarithmically with the disclosed amount (thin when no amount is disclosed), and every line has a 1 px casing in the background colour so crossings stay legible.
      </p>
      <h2>Vertex selection and ordering</h2>
      <p>
        Category pages rank entities by connectivity (number of sourced interactions, then amount-weighted degree). "Show max" picks the largest n for which the interactions among the top-n entities fit a measured 60 fps line budget on your device, up to 1,000 vertices and 50,000 lines.
        The default order is seriation: grouped by classification, then by connectivity within each group, which keeps dense communities together and shortens most chords. Alphabetical, country and manual (drag-to-reorder in the Custom Creator) orders are available.
      </p>
      <h2>Membership</h2>
      <p>
        An entity belongs to a category if its primary classification matches, or if it carries the category tag. Tags are propagated from interactions: counterparties of UN-system entities are tagged <em>un</em>; counterparties in grant/aid and financial-transfer flows are tagged <em>humanitarian</em>; owners, acquirers, lenders, contractors and litigants of media organisations are tagged <em>media</em>.
      </p>
      <h2>Provenance: no source, no draw</h2>
      <p>
        Every entity, attribute, logo and interaction is stored with at least one record URL from a free, public source. The ingestor rejects any element without one, and the charts read from database views that exclude elements whose links are dead unless a web.archive.org copy exists.
        Clicking a vertex or line opens its original record; the "Sources for this chart" drawer lists (and exports as CSV) every URL behind the current chart, including the API query that produced it.
        Media-reported interactions (GDELT) are capped at confidence 0.4 and labelled as such.
      </p>
      <h2>Interaction types</h2>
      <table>
        <thead><tr><th>Type</th><th>Colour</th><th>Dash</th><th>Definition</th></tr></thead>
        <tbody>
          {INTERACTION_TYPES.map((t) => (
            <tr key={t.id}>
              <td>{t.name}</td>
              <td><span className="swatch" style={{ borderTopColor: t.hex }} /> {t.colorName} <span className="mono tiny">{t.hex}</span></td>
              <td><svg width="60" height="6"><line x1="0" y1="3" x2="60" y2="3" stroke="currentColor" strokeWidth="2" strokeDasharray={t.dash.join(' ')} /></svg> <span className="tiny">{t.dashLabel}</span></td>
              <td><a href={t.definitionUrl} target="_blank" rel="noopener noreferrer">definition</a></td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2>Logos and monograms</h2>
      <p>
        Logos come only from Wikimedia Commons via Wikidata (P154), shown in grayscale with their file page and licence linked. Entities without a free logo get a monogram: the legal-form abbreviation inside a shape that encodes the structural family
        ({Object.entries(FAMILY_SHAPES).map(([f, s]) => `${f.replace('_', '/')} = ${s}`).join(', ')}). Each abbreviation links to its definition ({LEGAL_FORM_RULES.length} legal-form rules, from the GLEIF ISO 20275 ELF code list or Wikidata).
      </p>
      <h2>Coverage</h2>
      <p>
        The dataset is never complete. Each page footer shows how many entities and interactions are stored, which sources contributed, which were queried but returned nothing, and when data last changed. Sources that need a free registration key show as NEEDS KEY until it is configured.
      </p>
    </div>
  );
}
