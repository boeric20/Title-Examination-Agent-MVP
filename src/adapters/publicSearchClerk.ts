import { isProbateRelated, nameMatchesParties, type ClerkSource } from "../counties.js";
import { scrapeMarkdownAndHtml } from "../firecrawl.js";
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

/**
 * Internal document IDs of the result rows, in row order. Each row has a
 * checkbox labelled "Document 96891336, not selected".
 */
export function publicSearchDocumentIds(rawHtml: string): string[] {
  return [...rawHtml.matchAll(/aria-label="Document (\d+), (?:not )?selected/g)].map((m) => m[1]!);
}

export function publicSearchDocumentUrl(source: PublicSearchSource, documentId: string): string {
  return `${source.baseUrl}/doc/${documentId}`;
}

/** Parse one PublicSearch results page into instrument drafts. */
export function parsePublicSearchResults(
  markdown: string,
  county: CountyId,
  source: PublicSearchSource,
  sourceUrl: string,
  searchedName: string,
  documentIds: string[] = [],
): InstrumentDraft[] {
  const table = findTable(markdown, ["Grantor", "Grantee", "Doc Type", "Recorded Date"]);
  if (!table) return [];
  // Only trust the IDs when they line up one-to-one with the table rows.
  const ids = documentIds.length === table.rows.length ? documentIds : [];
  const out: InstrumentDraft[] = [];
  for (const [i, row] of table.rows.entries()) {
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
      // Truncated party lists can hide the matching name, so those stay "unknown".
      nameMatch:
        nameMatchesParties(searchedName, [...grantor.names, ...grantee.names]) === "party"
          ? "party"
          : grantor.truncated || grantee.truncated
            ? "unknown"
            : "legal-only",
      documentId: ids[i] ?? null,
      documentUrl: ids[i] ? publicSearchDocumentUrl(source, ids[i]) : null,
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
      const { markdown: md, rawHtml } = await scrapeMarkdownAndHtml(url, 5000);
      total ??= totalResults(md);
      const rows = parsePublicSearchResults(md, county, source, url, searchValue, publicSearchDocumentIds(rawHtml));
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
