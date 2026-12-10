import type { CadSource } from "../counties.js";
import { scrapeMarkdown } from "../firecrawl.js";
import { cell, findTable, firstLink, toNumber } from "../parse/markdownTable.js";
import type { CountyId, ParcelRecord, SourceAttempt } from "../types.js";

type PandaiSource = Extract<CadSource, { kind: "pandai" }>;
export type ParcelDraft = Omit<ParcelRecord, "ref">;

const PAGE_SIZE = 100;

export function pandaiSearchUrl(
  source: PandaiSource,
  query: { keyword?: string; abstract?: string },
  taxYear: number,
): string {
  const params = new URLSearchParams({ TaxYear: String(taxYear), PageSize: String(PAGE_SIZE) });
  if (query.keyword) params.set("Keyword", query.keyword);
  if (query.abstract) params.set("Abstract", query.abstract);
  return `${source.baseUrl}/Home/Search?${params.toString()}`;
}

/** Parse the results table of a Pritchard & Abbott property search page. */
export function parsePandaiResults(
  markdown: string,
  county: CountyId,
  source: PandaiSource,
  sourceUrl: string,
  taxYear: number,
): ParcelDraft[] {
  const table = findTable(markdown, ["Parcel ID", "Owner Name", "Legal"]);
  if (!table) return [];
  const actionIdx = table.headers.findIndex((h) => h.toLowerCase() === "action");
  const out: ParcelDraft[] = [];
  table.rows.forEach((row, i) => {
    const parcelId = cell(table, row, "Parcel ID");
    if (!parcelId) return;
    const legal = cell(table, row, "Legal");
    const abstractFromLegal = legal?.match(/\b(?:AB(?:ST)?|A-)\s*(\d+)\b/i)?.[1] ?? null;
    const detailUrl = actionIdx >= 0 ? firstLink(table.rawRows[i]?.[actionIdx], "Details") : null;
    out.push({
      county,
      source: source.name,
      sourceUrl,
      cadPropertyId: parcelId,
      geoId: cell(table, row, "Account"),
      ownerId: cell(table, row, "Owner ID"),
      ownerName: cell(table, row, "Owner Name"),
      mailingAddress: cell(table, row, "Address"),
      propertyType: cell(table, row, "Property Type"),
      legalDescription: legal,
      abstractNumber: abstractFromLegal ?? cell(table, row, "Abstract"),
      survey: cell(table, row, "Subdivision"),
      acres: toNumber(cell(table, row, "Acres")),
      marketValue: toNumber(cell(table, row, "Market Value")),
      taxYear,
      detailUrl,
      extractionMethod: "table-parse",
    });
  });
  return out;
}

export async function searchPandaiCad(
  county: CountyId,
  source: PandaiSource,
  queries: Array<{ label: string; keyword?: string; abstract?: string }>,
): Promise<{ parcels: ParcelDraft[]; attempts: SourceAttempt[] }> {
  const parcels: ParcelDraft[] = [];
  const attempts: SourceAttempt[] = [];
  const thisYear = new Date().getFullYear();

  for (const q of queries) {
    // The current-year roll can be empty before certification; fall back one year.
    for (const year of [thisYear, thisYear - 1]) {
      const url = pandaiSearchUrl(source, q, year);
      try {
        const md = await scrapeMarkdown(url, 6000);
        const rows = parsePandaiResults(md, county, source, url, year);
        attempts.push({
          source: source.name,
          url,
          kind: "cad",
          query: `${q.label} (tax year ${year})`,
          status: rows.length ? "ok" : "empty",
          rows: rows.length,
          note: rows.length >= PAGE_SIZE ? `First ${PAGE_SIZE} rows only; narrow the search for full coverage.` : undefined,
        });
        if (rows.length) {
          parcels.push(...rows);
          break;
        }
      } catch (err) {
        attempts.push({ source: source.name, url, kind: "cad", query: q.label, status: "error", rows: 0, note: String(err) });
        break;
      }
    }
  }
  return { parcels, attempts };
}
