import type { InstrumentRecord, TitleExamRequest } from "../types.js";

export type DocCategory = "conveyance" | "easement" | "probate" | "lien" | "other" | "lease";

/** Order matters: the first matching rule wins. */
const CATEGORY_RULES: Array<[DocCategory, RegExp]> = [
  ["lien", /DEED OF TRUST|\bD\/?T\b|LIEN|MORTGAGE|JUDGMENT|\bABST(RACT)? OF JUDG|TAX (LIEN|WARRANT)|LIS PENDENS|MECHANIC/i],
  ["easement", /(?<!L)EASE|\bROW\b|R\/W|RIGHT[- ]OF[- ]WAY|PIPE ?LINE|\bPL\/|SURF(ACE)?[ /]*(USE|LSE|LEASE|DAMAGE)|SURF\/LSE|DAMAGE|LICENSE|SUA\b/i],
  ["probate", /HEIR|PROBATE|\bWILL\b|\bLWT\b|TESTAMENT|MUNIMENT|LETTERS|EXECUT|ADMINIST|DEATH|GUARDIAN|CERTIFICATE|TRUST (AGREEMENT|CERT|MEMO)|AFFIDAVIT OF FACTS/i],
  ["conveyance", /DEED|\bWD\b|WD\/|GEN\/WD|\bQCD\b|QUIT ?CLAIM|CONVEY|PATENT|PARTITION|\bGIFT\b|CORRECTION|\bD\/W\b|^D$|ASSIGNMENT OF MINERAL/i],
  ["lease", /LEASE|LSE|\bO&?GL\b|\bOGL\b|RATIF|POOL|UNIT|DIVISION ORDER|\bRDO\b/i],
];

export function docCategory(docType: string | null): DocCategory {
  if (!docType) return "other";
  for (const [cat, re] of CATEGORY_RULES) if (re.test(docType)) return cat;
  return "other";
}

const CATEGORY_WEIGHT: Record<DocCategory, number> = {
  conveyance: 6,
  easement: 6,
  probate: 5,
  lien: 4,
  other: 3,
  lease: 2,
};

/** Numbers following a section keyword: "SECTIONS 23 26 27 AND 48", "SEC 10", "Section: 26". */
function sectionNumbers(legal: string): string[] {
  const out: string[] = [];
  for (const m of legal.matchAll(/\bSEC(?:TION)?S?\.?:?\s*((?:\d+[A-Z]?(?:\s*(?:,|&|AND)\s*|\s+)?)+)/gi)) {
    out.push(...(m[1]!.match(/\d+/g) ?? []));
  }
  return out;
}

function blockNumbers(legal: string): string[] {
  return [...legal.matchAll(/\bBL(?:OC)?K\.?:?\s*([A-Z]?-?\d+[A-Z]?)/gi)].map((m) => m[1]!.replace(/-/g, "").toUpperCase());
}

function abstractNumbers(legal: string): string[] {
  return [...legal.matchAll(/\b(?:AB(?:ST(?:RACT)?)?\.?\s*(?:NO\.?)?\s*-?|A-)\s*:?\s*0*(\d+)\b/gi)].map((m) => m[1]!);
}

/**
 * Common Permian survey names and their index spellings. Block numbers repeat
 * across surveys (PSL Block 58 and T&P Block 58 are different land), so a
 * legal that names a different survey is not the subject tract.
 */
const SURVEYS: Array<{ key: string; re: RegExp }> = [
  { key: "PSL", re: /\bPSL\b|PUBLIC SCHOOL LAND/i },
  { key: "T&P", re: /\bT\s*&\s*P\b|T&PRR|T&P\s*RR|TEXAS\s*(&|AND)\s*PACIFIC/i },
  { key: "H&GN", re: /\bH\s*&\s*G\s*N\b|HOUSTON\s*(&|AND)\s*GREAT\s*NORTHERN/i },
  { key: "GC&SF", re: /\bGC\s*&\s*SF\b|GULF,?\s*COLORADO/i },
  { key: "T&STL", re: /\bT\s*&\s*ST\s*L\b/i },
  { key: "CCSD&RGNG", re: /\bCCSD\b/i },
  { key: "UNIVERSITY", re: /\bUNIVERSITY\s+LANDS?\b|\bUL\b/i },
];

export function surveyKey(text: string | undefined | null): string | null {
  if (!text) return null;
  return SURVEYS.find((s) => s.re.test(text))?.key ?? null;
}

/** True when the legal names a known survey and none of them is the subject's. */
function surveyConflict(legal: string, subjectSurvey: string | undefined): boolean {
  const want = surveyKey(subjectSurvey);
  if (!want) return false;
  const named = SURVEYS.filter((s) => s.re.test(legal)).map((s) => s.key);
  return named.length > 0 && !named.includes(want);
}

const TOWNSHIP = /\b(?:TWP|TSP|TWNSHP|TOWNSHIP)\b|\bT-?\d+-?S\b/i;

export type TractMatch = "match" | "unknown" | "other";

/**
 * Whether an index legal description names the subject tract. Without a
 * subject tract in the request every entry is "unknown" (owner-wide search).
 */
export function tractMatch(
  legal: string | null,
  req: Pick<TitleExamRequest, "section" | "block" | "abstractNumber"> & { survey?: string },
): TractMatch {
  const hasTract = Boolean(req.abstractNumber || (req.section && req.block));
  if (!hasTract) return "unknown";
  if (!legal || /SEE (INSTRUMENT|RECORD)|MULTIPLE/i.test(legal)) return "unknown";

  // Abstract numbers are unique within a county, so they decide on their own.
  const abs = abstractNumbers(legal);
  if (req.abstractNumber && abs.includes(req.abstractNumber.replace(/^0+/, ""))) return "match";
  // A legal that names only other abstracts is another tract.
  if (req.abstractNumber && abs.length) return "other";
  if (surveyConflict(legal, req.survey)) return "other";
  // PSL blocks have no townships; "BLK 58 TWP 2" is railroad survey land.
  if (surveyKey(req.survey) === "PSL" && TOWNSHIP.test(legal) && !surveyKey(legal)) return "other";

  const secs = sectionNumbers(legal);
  const blks = blockNumbers(legal);
  if (req.section && req.block) {
    const sec = req.section.replace(/\D/g, "");
    const blk = req.block.replace(/-/g, "").toUpperCase();
    if (secs.includes(sec) && blks.includes(blk)) return "match";
  }
  // The legal names a tract, and it is not ours.
  if (abs.length || secs.length || blks.length) return "other";
  return "unknown";
}

/**
 * Legal description queries for the clerk's advanced search. The index
 * spells tracts many ways ("SEC 26 BLK 58 PSL", "SECTIONS 23, 26 ... BLOCK 58",
 * "Survey- Name: PSL Section: 26 Block: 58", "ABST NO. 4385"), and the site
 * matches whole words, so each spelling needs its own query.
 */
export function tractQueries(req: Pick<TitleExamRequest, "section" | "block" | "abstractNumber" | "survey">): string[] {
  const q: string[] = [];
  if (req.section && req.block) {
    const s = req.section.trim();
    const b = req.block.trim();
    q.push(`SEC ${s} BLK ${b}`, `SECTION ${s} BLOCK ${b}`, `SECTIONS ${s} BLOCK ${b}`, `SECTION ${s} BLK ${b}`);
    const sv = surveyKey(req.survey);
    if (sv === "PSL") q.push(`${s} ${b} PSL`);
    if (sv === "T&P") q.push(`${s} ${b} T&P`);
  }
  if (req.abstractNumber) q.push(req.abstractNumber.replace(/^0+/, ""));
  return [...new Set(q)];
}

export interface DocSelection {
  instrument: InstrumentRecord;
  category: DocCategory;
  tract: TractMatch;
  reason: string;
}

/**
 * Rank index entries for document review. Entries whose legal description
 * names a different tract are left out, as are entries that matched the
 * searched name only through a legal description (survey name) without
 * touching the subject tract.
 */
export function selectDocuments(instruments: InstrumentRecord[], req: TitleExamRequest): { selected: DocSelection[]; skipped: number } {
  const candidates: Array<DocSelection & { score: number }> = [];
  for (const i of instruments) {
    if (!i.documentUrl) continue;
    const tract = tractMatch(i.legalDescription, req);
    if (tract === "other") continue;
    if (i.nameMatch === "legal-only" && tract !== "match") continue;
    const category = i.isProbateRelated && docCategory(i.docType) === "other" ? "probate" : docCategory(i.docType);
    const score = CATEGORY_WEIGHT[category] + (tract === "match" ? 4 : 2);
    const reason = `${category}; ${tract === "match" ? "legal names the subject tract" : "tract not stated in the index"}`;
    candidates.push({ instrument: i, category, tract, reason, score });
  }
  candidates.sort(
    (a, b) => b.score - a.score || (b.instrument.recordedDate ?? "").localeCompare(a.instrument.recordedDate ?? ""),
  );
  const selected = candidates.slice(0, req.maxDocumentsToRead).map(({ score: _s, ...rest }) => rest);
  return { selected, skipped: candidates.length - selected.length };
}
