import type { Ingestor } from '../ingest/core.js';
import { q } from '../db.js';
import { isBlockedUrl } from '../../shared/policy.js';
import { isoDate, normName } from '../ingest/normalize.js';

/* ---------------- GDELT (media-reported, low confidence) ---------------- */

const KEYWORDS: [RegExp, string][] = [
  [/\b(acquir|acquisition|takeover|buys|bought|to buy)\w*/i, 'acquisition'],
  [/\bmerg(e|er|ing)\w*/i, 'merger'],
  [/\bjoint venture\b/i, 'joint_venture'],
  [/\b(sues|sued|lawsuit|settle|settlement|litigation|court)\w*/i, 'litigation'],
  [/\b(sanction|fined|fine|penalt|regulator|antitrust|probe)\w*/i, 'sanction'],
  [/\b(stake|invest)\w*/i, 'equity_investment'],
  [/\b(contract|awarded|tender)\w*/i, 'contract_procurement'],
  [/\b(licens|patent)\w*/i, 'licensing_ip'],
  [/\b(loan|credit facility|financing)\b/i, 'loan_credit'],
  [/\b(outsourc|subcontract)\w*/i, 'outsourcing'],
  [/\b(partner|alliance|partnership)\w*/i, 'board_partnership'],
];

export async function runGdelt(ing: Ingestor): Promise<void> {
  const n = ing.mode === 'seed' ? 60 : 12;
  const rows = await q<{ ext_key: string; name: string; name_norm: string }>(
    `select ext_key, name, name_norm from entities where length(name_norm) >= 4 and classification <> 'other'
     order by degree desc limit 4000`,
  );
  // dictionary of tracked names that are distinctive enough to match in headlines
  const dict = rows.filter((r) => r.name_norm.length >= 5 && r.name_norm.split(' ').length <= 6).map((r) => ({ ...r, re: new RegExp(`\\b${r.name_norm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i') }));
  const offset = Math.floor(Date.now() / (15 * 60_000)) % Math.max(1, Math.floor(Math.min(rows.length, 600) / n));
  const targets = rows.slice(offset * n, offset * n + n);
  for (const t of targets) {
    if (ing.outOfTime()) break;
    const query = `"${t.name.replace(/"/g, '')}" (acquisition OR merger OR "joint venture" OR lawsuit OR sanctions OR stake OR contract)`;
    let res: any;
    try {
      res = await ing.http.json<any>(`https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(query)}&mode=artlist&format=json&maxrecords=50&timespan=${ing.mode === 'seed' ? '3months' : '1d'}&sourcelang=english`);
    } catch (e) {
      ing.log(`GDELT ${t.name}: ${(e as Error).message.slice(0, 80)}`);
      continue;
    }
    for (const a of res.articles ?? []) {
      if (!a.url || isBlockedUrl(a.url)) continue;
      const title = String(a.title ?? '');
      const norm = normName(title);
      const other = dict.find((d) => d.ext_key !== t.ext_key && d.re.test(norm));
      if (!other) continue;
      const kw = KEYWORDS.find(([re]) => re.test(title));
      if (!kw) continue;
      const tPos = norm.indexOf(t.name_norm);
      const oPos = norm.search(other.re);
      const [src, dst] = tPos >= 0 && tPos <= oPos ? [t.ext_key, other.ext_key] : [other.ext_key, t.ext_key];
      ing.interaction({
        extKey: `gdelt:${normName(a.url).slice(0, 180)}:${src}:${dst}`,
        source: src,
        target: dst,
        type: kw[1],
        date: isoDate(String(a.seendate ?? '').replace(/^(\d{4})(\d{2})(\d{2}).*/, '$1-$2-$3')),
        description: `Media-reported: "${title.slice(0, 220)}" (${a.domain ?? ''})`,
        confidence: 0.3,
        mediaReported: true,
        prov: [{ url: a.url }],
      });
    }
  }
  await ing.flush();
}

/* ---------------- CourtListener (free token) ---------------- */

export async function runCourtListener(ing: Ingestor): Promise<void> {
  const token = process.env.COURTLISTENER_TOKEN!;
  const rows = await q<{ ext_key: string; name: string; name_norm: string }>(
    `select ext_key, name, name_norm from entities where classification <> 'other' and length(name_norm) >= 4 order by degree desc limit 3000`,
  );
  const dict = rows.filter((r) => r.name_norm.length >= 5).map((r) => ({ ...r, re: new RegExp(`\\b${r.name_norm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i') }));
  const n = ing.mode === 'seed' ? 80 : 15;
  const offset = Math.floor(Date.now() / 3_600_000) % Math.max(1, Math.floor(Math.min(rows.length, 800) / n));
  for (const t of rows.slice(offset * n, offset * n + n)) {
    if (ing.outOfTime()) break;
    try {
      const res = await ing.http.json<any>(`https://www.courtlistener.com/api/rest/v4/search/?type=r&q=${encodeURIComponent(`caseName:("${t.name.replace(/"/g, '')}")`)}&order_by=dateFiled desc`, {
        headers: { Authorization: `Token ${token}` },
      });
      for (const c of res.results ?? []) {
        const caseName = String(c.caseName ?? '');
        const parts = caseName.split(/\s+v\.?\s+/i);
        if (parts.length !== 2) continue;
        const [p1, p2] = parts.map(normName);
        const tIs1 = p1.includes(t.name_norm);
        const otherSide = tIs1 ? p2 : p1;
        const other = dict.find((d) => d.ext_key !== t.ext_key && d.re.test(otherSide));
        if (!other) continue;
        const url = `https://www.courtlistener.com${c.docket_absolute_url ?? c.absolute_url ?? ''}`;
        const [plaintiff, defendant] = tIs1 ? [t.ext_key, other.ext_key] : [other.ext_key, t.ext_key];
        ing.interaction({
          extKey: `cl:${c.docket_id ?? url}`,
          source: plaintiff,
          target: defendant,
          type: 'litigation',
          date: isoDate(c.dateFiled),
          description: `${caseName} (${c.court ?? c.court_id ?? 'US court'}, docket ${c.docketNumber ?? ''})`,
          confidence: 0.85,
          prov: [{ url }],
        });
      }
    } catch (e) {
      ing.log(`CourtListener ${t.name}: ${(e as Error).message.slice(0, 80)}`);
    }
  }
  await ing.flush();
}
