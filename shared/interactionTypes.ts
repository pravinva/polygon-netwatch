export interface InteractionType {
  id: number;
  slug: string;
  name: string;
  colorName: string;
  hex: string;
  hueDeg: number;
  /** Canvas/SVG dash array in px at 1x line width; empty = solid. */
  dash: number[];
  dashLabel: string;
  definitionUrl: string;
}

export function hexToHue(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d === 0) return 0;
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return Math.round((h < 0 ? h + 360 : h) * 10) / 10;
}

const RAW: Omit<InteractionType, 'hueDeg'>[] = [
  { id: 1, slug: 'pac_donation', name: 'PAC / political donation', colorName: 'Vermilion', hex: '#E34234', dash: [], dashLabel: 'solid', definitionUrl: 'https://en.wikipedia.org/wiki/Political_action_committee' },
  { id: 2, slug: 'lobbying', name: 'Lobbying', colorName: 'Pumpkin', hex: '#FF7518', dash: [10, 4], dashLabel: 'long dash', definitionUrl: 'https://en.wikipedia.org/wiki/Lobbying' },
  { id: 3, slug: 'merger', name: 'Merger', colorName: 'Amber', hex: '#FFBF00', dash: [2, 3], dashLabel: 'dotted', definitionUrl: 'https://en.wikipedia.org/wiki/Mergers_and_acquisitions' },
  { id: 4, slug: 'acquisition', name: 'Acquisition', colorName: 'Peridot', hex: '#E6E200', dash: [10, 3, 2, 3], dashLabel: 'dash-dot', definitionUrl: 'https://en.wikipedia.org/wiki/Takeover' },
  { id: 5, slug: 'dissolution', name: 'Dissolution', colorName: 'Chartreuse', hex: '#7FFF00', dash: [10, 3, 2, 3, 2, 3], dashLabel: 'dash-dot-dot', definitionUrl: 'https://en.wikipedia.org/wiki/Dissolution_(law)' },
  { id: 6, slug: 'joint_venture', name: 'Joint venture', colorName: 'Harlequin', hex: '#3FFF00', dash: [5, 5], dashLabel: 'even dash', definitionUrl: 'https://en.wikipedia.org/wiki/Joint_venture' },
  { id: 7, slug: 'equity_investment', name: 'Equity stake / investment', colorName: 'Malachite', hex: '#0BDA51', dash: [20, 3], dashLabel: 'rail', definitionUrl: 'https://en.wikipedia.org/wiki/Equity_(finance)' },
  { id: 8, slug: 'loan_credit', name: 'Loan / credit', colorName: 'Jade', hex: '#00A86B', dash: [14, 4, 4, 4], dashLabel: 'long-short', definitionUrl: 'https://en.wikipedia.org/wiki/Loan' },
  { id: 9, slug: 'financial_transfer', name: 'Financial transfer', colorName: 'Turquoise', hex: '#30D5C8', dash: [1, 2], dashLabel: 'dense dots', definitionUrl: 'https://en.wikipedia.org/wiki/Wire_transfer' },
  { id: 10, slug: 'sale_trade', name: 'Sale / trade', colorName: 'Cerulean', hex: '#007BA7', dash: [6, 2, 6, 6], dashLabel: 'double dash', definitionUrl: 'https://en.wikipedia.org/wiki/Trade' },
  { id: 11, slug: 'contract_procurement', name: 'Contract / procurement', colorName: 'Azure', hex: '#007FFF', dash: [8, 8], dashLabel: 'wide-gap dash', definitionUrl: 'https://en.wikipedia.org/wiki/Procurement' },
  { id: 12, slug: 'outsourcing', name: 'Outsourcing / subcontracting', colorName: 'Zaffre', hex: '#0014A8', dash: [3, 3, 3, 9], dashLabel: 'dash pairs', definitionUrl: 'https://en.wikipedia.org/wiki/Outsourcing' },
  { id: 13, slug: 'licensing_ip', name: 'Licensing / IP', colorName: 'Ultramarine', hex: '#3F00FF', dash: [2, 8], dashLabel: 'sparse dots', definitionUrl: 'https://en.wikipedia.org/wiki/License' },
  { id: 14, slug: 'grant_aid', name: 'Grant / aid', colorName: 'Violet', hex: '#8F00FF', dash: [16, 4, 2, 4, 2, 4, 2, 4], dashLabel: 'long + three dots', definitionUrl: 'https://en.wikipedia.org/wiki/Grant_(money)' },
  { id: 15, slug: 'sanction', name: 'Sanction / regulatory action', colorName: 'Phlox', hex: '#DF00FF', dash: [24, 4, 4, 4], dashLabel: 'extra-long-short', definitionUrl: 'https://en.wikipedia.org/wiki/Economic_sanctions' },
  { id: 16, slug: 'litigation', name: 'Litigation / settlement', colorName: 'Rose', hex: '#FF007F', dash: [4, 2], dashLabel: 'short dash', definitionUrl: 'https://en.wikipedia.org/wiki/Lawsuit' },
  { id: 17, slug: 'board_partnership', name: 'Board interlock / partnership', colorName: 'Cerise', hex: '#DE3163', dash: [6, 3, 1, 3, 1, 3], dashLabel: 'dash-dot-dot-fine', definitionUrl: 'https://en.wikipedia.org/wiki/Interlocking_directorate' },
];

export const INTERACTION_TYPES: InteractionType[] = RAW.map((t) => ({ ...t, hueDeg: hexToHue(t.hex) }));

export const TYPE_BY_ID: Record<number, InteractionType> = Object.fromEntries(INTERACTION_TYPES.map((t) => [t.id, t]));
export const TYPE_BY_SLUG: Record<string, InteractionType> = Object.fromEntries(INTERACTION_TYPES.map((t) => [t.slug, t]));

/** Words that must never appear in a legend color name. */
export const BANNED_COLOR_WORDS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'brown', 'black', 'white', 'gray', 'grey', 'light', 'dark', 'pale', 'deep', 'bright'];
