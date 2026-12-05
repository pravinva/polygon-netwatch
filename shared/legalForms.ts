export type StructuralFamily = 'corporate' | 'government_soe' | 'ngo_charity' | 'fund_trust_pac' | 'other';
export type Classification = 'financial' | 'tech' | 'un' | 'humanitarian' | 'media' | 'other';

export interface LegalFormRule {
  abbrev: string;
  label: string;
  family: StructuralFamily;
  /** Lower-case substrings matched against legal-form / instance-of labels. */
  match: string[];
  /** Where the abbreviation's meaning is defined (free source). */
  definitionUrl: string;
}

const ELF = 'https://www.gleif.org/en/about-lei/code-lists/iso-20275-entity-legal-forms-code-list';

/** Order matters: first match wins, so specific forms precede generic ones. */
export const LEGAL_FORM_RULES: LegalFormRule[] = [
  { abbrev: 'PAC', label: 'Political Action Committee', family: 'fund_trust_pac', match: ['political action committee', 'super pac'], definitionUrl: 'https://www.wikidata.org/wiki/Q1062083' },
  { abbrev: 'SWF', label: 'Sovereign Wealth Fund', family: 'fund_trust_pac', match: ['sovereign wealth fund'], definitionUrl: 'https://www.wikidata.org/wiki/Q1061648' },
  { abbrev: 'PMC', label: 'Private Military Company', family: 'corporate', match: ['private military company', 'private military contractor'], definitionUrl: 'https://en.wikipedia.org/wiki/Private_military_company' },
  { abbrev: 'SOE', label: 'State-Owned Enterprise', family: 'government_soe', match: ['state-owned enterprise', 'state owned enterprise', 'government-owned corporation', 'state enterprise', 'public enterprise', 'crown corporation'], definitionUrl: 'https://www.wikidata.org/wiki/Q270791' },
  { abbrev: 'CB', label: 'Central Bank', family: 'government_soe', match: ['central bank'], definitionUrl: 'https://www.wikidata.org/wiki/Q66344' },
  { abbrev: 'IGO', label: 'Intergovernmental Organization', family: 'government_soe', match: ['intergovernmental organization', 'specialized agency of the united nations', 'united nations', 'international financial institution', 'multilateral development bank'], definitionUrl: 'https://www.wikidata.org/wiki/Q245065' },
  { abbrev: 'STATE', label: 'Sovereign State', family: 'government_soe', match: ['sovereign state', 'country', 'member state'], definitionUrl: 'https://www.wikidata.org/wiki/Q3624078' },
  { abbrev: 'FED', label: 'Federal Agency', family: 'government_soe', match: ['federal agency', 'united states federal', 'executive department'], definitionUrl: 'https://www.wikidata.org/wiki/Q20857065' },
  { abbrev: 'GOV', label: 'Government Body', family: 'government_soe', match: ['government agency', 'government organization', 'ministry', 'regulator', 'regulatory', 'department of', 'public body', 'authority'], definitionUrl: 'https://www.wikidata.org/wiki/Q327333' },
  { abbrev: 'PSB', label: 'Public Science Body', family: 'government_soe', match: ['research institute', 'public research', 'national laboratory', 'standards organization'], definitionUrl: 'https://www.wikidata.org/wiki/Q31855' },
  { abbrev: 'NGO', label: 'Non-Governmental Organization', family: 'ngo_charity', match: ['non-governmental organization', 'non-governmental organisation', 'ngo', 'humanitarian'], definitionUrl: 'https://www.wikidata.org/wiki/Q79913' },
  { abbrev: 'CHAR', label: 'Charity', family: 'ngo_charity', match: ['charitable', 'charity', '501(c)', 'incorporated charitable'], definitionUrl: 'https://www.wikidata.org/wiki/Q708676' },
  { abbrev: 'FDN', label: 'Foundation', family: 'ngo_charity', match: ['foundation', 'stiftung', 'fondation', 'fundación'], definitionUrl: 'https://www.wikidata.org/wiki/Q157031' },
  { abbrev: 'NPO', label: 'Nonprofit Organization', family: 'ngo_charity', match: ['nonprofit', 'non-profit', 'not-for-profit', 'eingetragener verein', 'association'], definitionUrl: 'https://www.wikidata.org/wiki/Q163740' },
  { abbrev: 'TRUST', label: 'Trust', family: 'fund_trust_pac', match: ['trust', 'unit trust', 'reit'], definitionUrl: 'https://www.wikidata.org/wiki/Q575726' },
  { abbrev: 'FUND', label: 'Investment Fund', family: 'fund_trust_pac', match: ['investment fund', 'hedge fund', 'mutual fund', 'pension fund', 'private equity', 'venture capital', 'fund'], definitionUrl: 'https://www.wikidata.org/wiki/Q180490' },
  { abbrev: 'COOP', label: 'Cooperative', family: 'corporate', match: ['cooperative', 'co-operative', 'genossenschaft'], definitionUrl: 'https://www.wikidata.org/wiki/Q4539' },
  { abbrev: 'PLC', label: 'Public Limited Company', family: 'corporate', match: ['public limited company', ' plc'], definitionUrl: ELF },
  { abbrev: 'LLC', label: 'Limited Liability Company', family: 'corporate', match: ['limited liability company', ' llc', 'l.l.c.'], definitionUrl: ELF },
  { abbrev: 'GmbH', label: 'Gesellschaft mit beschränkter Haftung', family: 'corporate', match: ['gesellschaft mit beschränkter haftung', 'gmbh'], definitionUrl: ELF },
  { abbrev: 'AG', label: 'Aktiengesellschaft', family: 'corporate', match: ['aktiengesellschaft', ' ag'], definitionUrl: ELF },
  { abbrev: 'SE', label: 'Societas Europaea', family: 'corporate', match: ['societas europaea', 'european company'], definitionUrl: ELF },
  { abbrev: 'SA', label: 'Société Anonyme / Sociedad Anónima', family: 'corporate', match: ['société anonyme', 'sociedad anónima', 'sociedade anônima', 's.a.', ' sa'], definitionUrl: ELF },
  { abbrev: 'SpA', label: 'Società per Azioni', family: 'corporate', match: ['società per azioni', 's.p.a.'], definitionUrl: ELF },
  { abbrev: 'NV', label: 'Naamloze Vennootschap', family: 'corporate', match: ['naamloze vennootschap', ' n.v.', ' nv'], definitionUrl: ELF },
  { abbrev: 'BV', label: 'Besloten Vennootschap', family: 'corporate', match: ['besloten vennootschap', ' b.v.', ' bv'], definitionUrl: ELF },
  { abbrev: 'KK', label: 'Kabushiki Kaisha', family: 'corporate', match: ['kabushiki kaisha', 'kabushiki gaisha', 'k.k.'], definitionUrl: ELF },
  { abbrev: 'AB', label: 'Aktiebolag', family: 'corporate', match: ['aktiebolag'], definitionUrl: ELF },
  { abbrev: 'ASA', label: 'Allmennaksjeselskap', family: 'corporate', match: ['allmennaksjeselskap', ' asa'], definitionUrl: ELF },
  { abbrev: 'PTY', label: 'Proprietary Limited Company', family: 'corporate', match: ['proprietary limited', 'pty ltd', 'pty. ltd'], definitionUrl: ELF },
  { abbrev: 'LTD', label: 'Private Limited Company', family: 'corporate', match: ['private limited company', 'limited company', ' ltd', 'limited'], definitionUrl: ELF },
  { abbrev: 'LP', label: 'Limited Partnership', family: 'fund_trust_pac', match: ['limited partnership', ' l.p.', ' lp'], definitionUrl: ELF },
  { abbrev: 'INC', label: 'Incorporated / Corporation', family: 'corporate', match: ['corporation', 'incorporated', ' inc', ' corp', 'public company', 'joint-stock company', 'business', 'enterprise', 'company'], definitionUrl: ELF },
  { abbrev: 'PROJ', label: 'Project', family: 'other', match: ['project', 'programme', 'program'], definitionUrl: 'https://www.wikidata.org/wiki/Q170584' },
  { abbrev: 'COLL', label: 'Collective', family: 'other', match: ['collective', 'consortium', 'alliance', 'coalition'], definitionUrl: 'https://www.wikidata.org/wiki/Q1497649' },
];

export const FALLBACK_FORM: LegalFormRule = { abbrev: 'ORG', label: 'Organization (form unknown)', family: 'other', match: [], definitionUrl: 'https://www.wikidata.org/wiki/Q43229' };

export function matchLegalForm(...texts: (string | null | undefined)[]): LegalFormRule {
  const hay = ' ' + texts.filter(Boolean).join(' | ').toLowerCase() + ' ';
  for (const rule of LEGAL_FORM_RULES) {
    if (rule.match.some((m) => hay.includes(m))) return rule;
  }
  return FALLBACK_FORM;
}

export const FAMILY_SHAPES: Record<StructuralFamily, { shape: 'circle' | 'square' | 'hexagon' | 'diamond' | 'triangle'; label: string }> = {
  corporate: { shape: 'circle', label: 'Corporate (companies, PMCs, cooperatives)' },
  government_soe: { shape: 'square', label: 'Government, SOE, central bank, IGO, state' },
  ngo_charity: { shape: 'hexagon', label: 'NGO, charity, foundation, nonprofit' },
  fund_trust_pac: { shape: 'diamond', label: 'Fund, trust, PAC, partnership' },
  other: { shape: 'triangle', label: 'Other / form not recorded in sources' },
};

const CLASS_KEYWORDS: [Classification, string[]][] = [
  ['un', ['united nations', 'specialized agency', 'world bank', 'international monetary fund', 'imf', 'unicef', 'undp', 'unhcr', 'world health organization', 'world food programme']],
  ['humanitarian', ['humanitarian', 'non-governmental', 'charit', 'relief', 'foundation', 'nonprofit', 'non-profit', 'aid agency', 'red cross', 'red crescent', 'development aid']],
  ['media', ['newspaper', 'broadcast', 'television', 'radio', 'news agency', 'publishing', 'publisher', 'media', 'magazine', 'film studio', 'press agency', 'news']],
  ['financial', ['bank', 'insurance', 'insurer', 'reinsur', 'investment', 'asset management', 'fund', 'stock exchange', 'exchange', 'financial', 'credit rating', 'brokerage', 'payment', 'fintech', 'securities', 'holding company']],
  ['tech', ['software', 'semiconductor', 'technology', 'telecom', 'internet', 'computer', 'electronics', 'artificial intelligence', 'cloud', 'data', 'video game', 'information technology', 'cybersecurity', 'standards organization', 'research institute']],
];

export function classify(...texts: (string | null | undefined)[]): Classification {
  const hay = texts.filter(Boolean).join(' | ').toLowerCase();
  for (const [c, kws] of CLASS_KEYWORDS) if (kws.some((k) => hay.includes(k))) return c;
  return 'other';
}
