import type { CadSource } from "../counties.js";
import { scrapeMarkdown } from "../firecrawl.js";
import { toNumber } from "../parse/markdownTable.js";
import type { ParcelDraft } from "./pandaiCad.js";

type AgentCad = Extract<CadSource, { kind: "browser-agent" }>;

export interface TrueProdigyDetail {
  propertyId: string | null;
  geoId: string | null;
  type: string | null;
  legalDescription: string | null;
  ownerName: string | null;
  ownerId: string | null;
  mailingAddress: string | null;
  acres: number | null;
}

/**
 * Parse a True Prodigy property detail page. Fields render as a label line
 * ending in ":" followed by the value on the next non-blank line; a blank
 * field is followed directly by the next label.
 */
export function parseTrueProdigyDetail(markdown: string): TrueProdigyDetail {
  const lines = markdown.split("\n").map((l) => l.trim()).filter(Boolean);
  const value = (label: string, after = 0): string | null => {
    const i = lines.findIndex((l, idx) => idx >= after && l === `${label}:`);
    if (i < 0) return null;
    const next = lines[i + 1];
    if (!next || next.endsWith(":") || next.startsWith("#")) return null;
    return next;
  };
  const ownerSection = Math.max(0, lines.findIndex((l) => /^#+\s*Owner$/i.test(l)));

  // Land table: | Land | Description | Acres | SQFT | Market Value | Special Use Value |
  let acres: number | null = null;
  const header = lines.findIndex((l) => /^\|\s*Land\s*\|\s*Description\s*\|\s*Acres\s*\|/i.test(l));
  if (header >= 0) {
    for (let i = header + 2; i < lines.length && lines[i]!.startsWith("|"); i++) {
      const a = toNumber(lines[i]!.split("|")[3]?.trim() ?? null);
      if (a !== null) acres = (acres ?? 0) + a;
    }
  }

  return {
    propertyId: value("Property ID"),
    geoId: value("Geographic ID"),
    type: value("Type"),
    legalDescription: value("Legal Description"),
    ownerName: value("Name", ownerSection),
    ownerId: value("Owner ID"),
    mailingAddress: value("Mailing Address"),
    acres,
  };
}

const needsBackfill = (p: ParcelDraft): boolean =>
  !p.legalDescription || !p.geoId || !p.ownerId || (p.acres === null && /^(R|REAL)$/i.test(p.propertyType ?? ""));

/**
 * Re-read accounts the browser agent returned with blank fields from their
 * detail pages (1 scrape each). Fills blanks only; never overwrites a value.
 */
export async function backfillFromDetailPages(
  source: AgentCad,
  parcels: ParcelDraft[],
  maxPages = 60,
): Promise<{ filled: number; attempted: number; errors: number }> {
  if (!source.detailPage) return { filled: 0, attempted: 0, errors: 0 };
  const thisYear = new Date().getFullYear();
  const targets = parcels.filter((p) => p.cadPropertyId && needsBackfill(p)).slice(0, maxPages);
  let filled = 0;
  let errors = 0;

  const queue = [...targets];
  const worker = async (): Promise<void> => {
    for (let p = queue.shift(); p; p = queue.shift()) {
      const url =
        p.detailUrl ??
        source.detailPage!.urlTemplate.replace("{id}", encodeURIComponent(p.cadPropertyId!)).replace("{year}", String(p.taxYear ?? thisYear));
      try {
        const d = parseTrueProdigyDetail(await scrapeMarkdown(url, 6000));
        if (d.propertyId && d.propertyId !== p.cadPropertyId) continue; // wrong page: leave as is
        const before = JSON.stringify(p);
        p.geoId ??= d.geoId;
        p.ownerId ??= d.ownerId;
        p.ownerName ??= d.ownerName;
        p.mailingAddress ??= d.mailingAddress;
        p.propertyType ??= d.type;
        p.legalDescription ??= d.legalDescription;
        p.acres ??= d.acres;
        p.abstractNumber ??= d.legalDescription?.match(/\b(?:AB(?:ST)?|A-)\s*(\d+)\b/i)?.[1] ?? null;
        p.detailUrl ??= url;
        if (JSON.stringify(p) !== before) filled++;
      } catch {
        errors++;
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return { filled, attempted: targets.length, errors };
}
