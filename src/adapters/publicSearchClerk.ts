import { isProbateRelated, type ClerkSource } from "../counties.js";
import { scrapeMarkdown } from "../firecrawl.js";
import { cell, findTable, splitParties, toIsoDate, totalResults } from "../parse/markdownTable.js";
import type { CountyId, InstrumentRecord, SourceAttempt } from "../types.js";

type PublicSearchSource = Extract<ClerkSource, { kind: "publicsearch" }>;
export type InstrumentDraft = Omit<InstrumentRecord, "ref">;

const PAGE_LIMIT = 100;

/** PublicSearch shows "--/--/--" when an instrument has no book/volume/page. */
export function blankIfPlaceholder(value: string | null): string | null {
  return value && /[A-Z0-9]/i.test(value) ? value : null;
}

export function publicSearchUrl(source: PublicSearchSource, searchValue: string, offset: number): string {
  const params = new URLSearchParams({
    department: "RP", // Real Property / Official Public Records
    limit: String(PAGE_LIMIT),
    offset: String(offset),
    keywordSearch: "false",
    searchOcrText: "false",
    searchType: "quickSearch",
    searchValue,
  });
  return `${source.baseUrl}/results?${params.toString()}`;
}

/** Parse one PublicSearch results page into instrument drafts. */
export function parsePublicSearchResults(
  markdown: string,
  county: CountyId,
  source: PublicSearchSource,
  sourceUrl: string,
  searchedName: string,
): InstrumentDraft[] {
  const table = findTable(markdown, ["Grantor", "Grantee", "Doc Type", "Recorded Date"]);
  if (!table) return [];
  const out: InstrumentDraft[] = [];
  for (const row of table.rows) {
    const grantor = splitParties(cell(table, row, "Grantor"));
    const grantee = splitParties(cell(table, row, "Grantee"));
    const docType = cell(table, row, "Doc Type");
    const docNumber = cell(table, row, "Doc Number");
    const legal = splitParties(cell(table, row, "Legal Description"));
    if (!docType && !docNumber) continue;
    out.push({
      county,
      source: source.name,
      sourceUrl,
      searchedName,
      grantors: grantor.names,
      grantees: grantee.names,
      partiesTruncated: grantor.truncated || grantee.truncated,
      docType,
      recordedDate: toIsoDate(cell(table, row, "Recorded Date")),
      docNumber,
      bookVolumePage: blankIfPlaceholder(cell(table, row, "Book/Volume/Page")),
      legalDescription: legal.names[0] ?? null,
      legalTruncated: legal.truncated,
      isProbateRelated: isProbateRelated(docType, [...grantor.names, ...grantee.names]),
      extractionMethod: "table-parse",
    });
  }
  return out;
}

/** Search the grantor/grantee index for one name, paging until done or `maxRows`. */
export async function searchPublicSearch(
  county: CountyId,
  source: PublicSearchSource,
  searchValue: string,
  maxRows: number,
): Promise<{ instruments: InstrumentDraft[]; attempts: SourceAttempt[] }> {
  const instruments: InstrumentDraft[] = [];
  const attempts: SourceAttempt[] = [];
  let total: number | null = null;

  for (let offset = 0; offset < maxRows; offset += PAGE_LIMIT) {
    const url = publicSearchUrl(source, searchValue, offset);
    try {
      const md = await scrapeMarkdown(url, 5000);
      total ??= totalResults(md);
      const rows = parsePublicSearchResults(md, county, source, url, searchValue);
      instruments.push(...rows);
      if (rows.length < PAGE_LIMIT || (total !== null && offset + PAGE_LIMIT >= total)) break;
    } catch (err) {
      attempts.push({ source: source.name, url, kind: "clerk", query: searchValue, status: "error", rows: 0, note: String(err) });
      break;
    }
  }

  const capped = total !== null && total > instruments.length;
  attempts.push({
    source: source.name,
    url: publicSearchUrl(source, searchValue, 0),
    kind: "clerk",
    query: searchValue,
    status: instruments.length ? "ok" : "empty",
    rows: instruments.length,
    note: capped
      ? `Index reports ${total} hits; pulled ${instruments.length}. Raise maxInstrumentsPerName or use a fuller name.`
      : undefined,
  });
  return { instruments, attempts };
}
