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
  return [...legal.matchAll(/\b(?:AB(?:ST(?:RACT)?)?\.?\s*(?:NO\.?)?|A-)\s*:?\s*0*(\d+)\b/gi)].map((m) => m[1]!);
}

export type TractMatch = "match" | "unknown" | "other";

/**
 * Whether an index legal description names the subject tract. Without a
 * subject tract in the request every entry is "unknown" (owner-wide search).
 */
export function tractMatch(legal: string | null, req: Pick<TitleExamRequest, "section" | "block" | "abstractNumber">): TractMatch {
  const hasTract = Boolean(req.abstractNumber || (req.section && req.block));
  if (!hasTract) return "unknown";
  if (!legal || /SEE (INSTRUMENT|RECORD)|MULTIPLE/i.test(legal)) return "unknown";

  const abs = abstractNumbers(legal);
  if (req.abstractNumber && abs.includes(req.abstractNumber.replace(/^0+/, ""))) return "match";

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
