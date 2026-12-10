import type { CadSource } from "../counties.js";
import { scrapeWithScript } from "../firecrawl.js";
import { cell, findTable, firstLink, toNumber } from "../parse/markdownTable.js";
import type { CountyId, ParcelRecord, SourceAttempt } from "../types.js";

type PandaiSource = Extract<CadSource, { kind: "pandai" }>;
export type ParcelDraft = Omit<ParcelRecord, "ref">;

const PAGE_SIZE = 100;
/** Hard stop on accounts per query. */
const MAX_ROWS = 2000;

/**
 * Runs inside the results page. The table is a server-side DataTable that
 * pages with `page` (0-based) and `rows`, not DataTables' start/length, so
 * the script re-posts the table's own request once per page and returns
 * every row as JSON. Verified on lovingcad.org 2026-12-10 (379 of 379 rows).
 */
export const PANDAI_ROWS_SCRIPT = `(() => {
  if (typeof jQuery === 'undefined' || !jQuery.fn.DataTable || !jQuery('#id_search_list').length) {
    return JSON.stringify({ error: 'results table not found' });
  }
  const t = jQuery('#id_search_list').DataTable();
  const s = t.settings()[0];
  const base = t.ajax.params();
  const pause = (ms) => { const end = Date.now() + ms; while (Date.now() < end) {} };
  const rows = []; const errors = []; let total = null;
  // Does not rely on the table having drawn yet: request pages until a short
  // page, reading the total from the rows' own totalRecords field.
  for (let page = 0; page * ${PAGE_SIZE} < ${MAX_ROWS}; page++) {
    const so = JSON.parse(base.searchObj); so.page = String(page + 1); so.pageSize = '${PAGE_SIZE}';
    const p = Object.assign({}, base, { page, rows: '${PAGE_SIZE}', searchObj: JSON.stringify(so) });
    let r = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt) pause(1500 * attempt);
      r = jQuery.ajax({ url: s.ajax.url, type: 'POST', data: p, async: false, dataType: 'json' });
      if (r.status === 200 && r.responseJSON) break;
    }
    if (r.status !== 200 || !r.responseJSON) { errors.push('page ' + page + ': HTTP ' + r.status); if (total === null) break; continue; }
    const j = r.responseJSON; const d = Array.isArray(j) ? j : (j.data || j.aaData || []);
    if (d.length && total === null) total = Number(d[0].totalRecords) || null;
    rows.push(...d);
    if (d.length < ${PAGE_SIZE} || (total !== null && rows.length >= total)) break;
    pause(500);
  }
  return JSON.stringify({ total: total === null ? rows.length : total, rows, errors });
})()`;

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

/** The CAD's Abstract column is an internal code; the survey abstract is in the legal ("AB 1371"). */
function abstractFromLegal(legal: string | null): string | null {
  return legal?.match(/\b(?:AB(?:ST)?|A-)\s*(\d+)\b/i)?.[1] ?? null;
}

const str = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\s+/g, " ").trim();
  return s ? s : null;
};
const num = (v: unknown): number | null => (typeof v === "number" ? v : toNumber(str(v)));

/** Map the JSON rows the results table loads into parcel records. */
export function parsePandaiJsonRows(
  rows: Array<Record<string, unknown>>,
  county: CountyId,
  source: PandaiSource,
  sourceUrl: string,
  taxYear: number,
): ParcelDraft[] {
  const seen = new Set<string>();
  const out: ParcelDraft[] = [];
  for (const r of rows) {
    const parcelId = str(r.parcelId);
    if (!parcelId) continue;
    const ownershipId = str(r.ownershipId);
    const key = `${parcelId}|${ownershipId}|${str(r.sequence)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const legal = str(r.legal1);
    out.push({
      county,
      source: source.name,
      sourceUrl,
      cadPropertyId: parcelId,
      geoId: str(r.account),
      ownerId: str(r.ownerId),
      ownerName: str(r.name),
      mailingAddress: str(r.mailingAddress),
      propertyType: str(r.propertyTypeDescription),
      legalDescription: legal,
      abstractNumber: abstractFromLegal(legal) ?? str(r.abstractNumber),
      survey: str(r.abstractSubdiv),
      acres: num(r.acres),
      marketValue: num(r.marketValue),
      taxYear,
      detailUrl: ownershipId
        ? `${source.baseUrl}/Home/Details?parcelId=${encodeURIComponent(parcelId)}&ownershipId=${encodeURIComponent(ownershipId)}`
        : null,
      extractionMethod: "table-parse",
    });
  }
  return out;
}

/** Fallback: parse the first page of the rendered results table. */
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
      abstractNumber: abstractFromLegal(legal) ?? cell(table, row, "Abstract"),
      survey: cell(table, row, "Subdivision"),
      acres: toNumber(cell(table, row, "Acres")),
      marketValue: toNumber(cell(table, row, "Market Value")),
      taxYear,
      detailUrl: actionIdx >= 0 ? firstLink(table.rawRows[i]?.[actionIdx], "Details") : null,
      extractionMethod: "table-parse",
    });
  });
  return out;
}

/** "Showing 1 to 100 of 379 entries" -> 379 */
export function pandaiTotal(markdown: string): number | null {
  const m = markdown.match(/Showing\s+[\d,]+\s+to\s+[\d,]+\s+of\s+([\d,]+)\s+entries/i);
  return m ? Number(m[1]!.replace(/,/g, "")) : null;
}

type ScriptResult = { total?: number; rows?: Array<Record<string, unknown>>; errors?: string[]; error?: string };

function readScriptResult(value: unknown): ScriptResult | null {
  if (typeof value !== "string") return null;
  try {
    return JSON.parse(value) as ScriptResult;
  } catch {
    return null;
  }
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
        const { markdown, scriptResult } = await scrapeWithScript(url, 7000, PANDAI_ROWS_SCRIPT);
        const result = readScriptResult(scriptResult);
        const notes: string[] = [];
        let rows: ParcelDraft[];
        let total: number;
        if (result?.rows && (result.rows.length || !pandaiTotal(markdown))) {
          rows = parsePandaiJsonRows(result.rows, county, source, url, year);
          total = result.total ?? rows.length;
          if (result.errors?.length) notes.push(`Paging errors: ${result.errors.join("; ")}.`);
        } else {
          // Script failed: keep the first rendered page so the run still has data.
          rows = parsePandaiResults(markdown, county, source, url, year);
          total = pandaiTotal(markdown) ?? rows.length;
          notes.push(`Full paging failed (${result?.error ?? "no script result"}); first page only.`);
        }
        if (rows.length < total) notes.push(`Site reports ${total} accounts; pulled ${rows.length}. Narrow the search for full coverage.`);
        attempts.push({
          source: source.name,
          url,
          kind: "cad",
          query: `${q.label} (tax year ${year})`,
          status: rows.length ? "ok" : "empty",
          rows: rows.length,
          note: notes.length ? notes.join(" ") : undefined,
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
