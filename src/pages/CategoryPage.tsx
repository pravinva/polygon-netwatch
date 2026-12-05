import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { CATEGORY_META } from '../lib/api';
import { useGraph } from '../lib/useGraph';
import { ChartWorkbench } from '../components/ChartWorkbench';
import { CoverageFooter } from '../components/CoverageFooter';
import { FilterBar, EMPTY_FILTERS, type Filters } from '../components/FilterBar';

export function CategoryPage({ scope, icon }: { scope: string; icon: ReactNode }) {
  const meta = CATEGORY_META[scope];
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const navigate = useNavigate();
  const params = { scope, n: 1000, classification: filters.classification, country: filters.country, legal_form: filters.legal_form, types: filters.types, from: filters.from, to: filters.to };
  const { graph, loading, error, newInteractionIds, newEntityIds, updatedAt } = useGraph(params, scope);
  return (
    <div className="page" key={scope}>
      <div className="page-head">
        {icon}
        <h1>{meta.title}</h1>
      </div>
      <p className="muted" style={{ margin: 0 }}>{meta.description}</p>
      <div className="panel"><div className="panel-body"><FilterBar value={filters} onChange={setFilters} showClassification={scope === 'all'} /></div></div>
      <ChartWorkbench
        graph={graph}
        loading={loading}
        error={error}
        title={`polygon-netwatch — ${meta.title}`}
        newInteractionIds={newInteractionIds}
        newEntityIds={newEntityIds}
        updatedAt={updatedAt}
        initialN="default"
        onFocusEntity={(id) => navigate(`/custom?tab=entity&focus=${id}`)}
      />
      <CoverageFooter category={scope} />
    </div>
  );
}
