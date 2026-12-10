import { searchCadWithAgent, searchClerkWithAgent } from "./adapters/browserAgent.js";
import { searchPandaiCad, type ParcelDraft } from "./adapters/pandaiCad.js";
import { searchPublicSearch, type InstrumentDraft } from "./adapters/publicSearchClerk.js";
import { backfillFromDetailPages } from "./adapters/trueProdigyDetail.js";
import { COUNTIES } from "./counties.js";
import type { CollectedRecords, InstrumentRecord, ParcelRecord, SourceAttempt, TitleExamRequest } from "./types.js";

export type ProgressFn = (message: string) => void | Promise<void>;

/** Normalize a name for de-duplication and comparison. */
function normName(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Names worth a second clerk search: CAD owners not already searched, minus
 * entities whose names are so generic they flood the index.
 */
function followUpNames(parcels: ParcelDraft[], already: string[], limit: number): string[] {
  const seen = new Set(already.map(normName));
  const out: string[] = [];
  for (const p of parcels) {
    if (!p.ownerName) continue;
    const n = normName(p.ownerName);
    if (n.length < 4 || seen.has(n)) continue;
    seen.add(n);
    out.push(p.ownerName);
    if (out.length >= limit) break;
  }
  return out;
}

function dedupeInstruments(rows: InstrumentDraft[]): InstrumentDraft[] {
  const map = new Map<string, InstrumentDraft>();
  for (const r of rows) {
    const key = [r.docNumber, r.bookVolumePage, r.docType, r.recordedDate].join("|");
    const prev = map.get(key);
    if (!prev) {
      map.set(key, r);
    } else if (!prev.searchedName.includes(r.searchedName)) {
      prev.searchedName = `${prev.searchedName}; ${r.searchedName}`;
    }
  }
  return [...map.values()];
}

function dedupeParcels(rows: ParcelDraft[]): ParcelDraft[] {
  const map = new Map<string, ParcelDraft>();
  for (const r of rows) {
    const key = [r.cadPropertyId, r.ownerId, r.ownerName, r.propertyType].join("|");
    if (!map.has(key)) map.set(key, r);
  }
  return [...map.values()];
}

/** Sort oldest first so the chain reads in recording order. */
function byRecordedDate(a: InstrumentDraft, b: InstrumentDraft): number {
  return (a.recordedDate ?? "9999").localeCompare(b.recordedDate ?? "9999");
}

export async function collectRecords(req: TitleExamRequest, progress: ProgressFn = () => {}): Promise<CollectedRecords> {
  const county = COUNTIES[req.county];
  const attempts: SourceAttempt[] = [];
  let parcels: ParcelDraft[] = [];
  let instruments: InstrumentDraft[] = [];

  /* 1. Appraisal district ------------------------------------------- */
  await progress(`Searching ${county.cad.name}`);
  const legalHint =
    req.abstractNumber ? `A-${req.abstractNumber}` : req.section && req.block ? `SEC ${req.section} BLK ${req.block}` : null;

  if (county.cad.kind === "pandai") {
    const queries = [
      ...req.ownerNames.map((n) => ({ label: `owner "${n}"`, keyword: n })),
      ...req.cadPropertyIds.map((id) => ({ label: `property ID ${id}`, keyword: id })),
      ...(req.abstractNumber ? [{ label: `abstract ${req.abstractNumber}`, abstract: req.abstractNumber }] : []),
    ];
    const res = await searchPandaiCad(req.county, county.cad, queries);
    parcels.push(...res.parcels);
    attempts.push(...res.attempts);
  } else if (req.skipBrowserSources) {
    attempts.push({ source: county.cad.name, url: county.cad.searchUrl, kind: "cad", query: "-", status: "skipped", rows: 0, note: "skipBrowserSources was set." });
  } else {
    const res = await searchCadWithAgent(req.county, county.cad, {
      ownerNames: req.ownerNames,
      propertyIds: req.cadPropertyIds,
      legalHint,
    });
    parcels.push(...res.parcels);
    attempts.push(...res.attempts);
    if (county.cad.detailPage && res.parcels.length) {
      // The agent sometimes leaves fields blank on long result lists; re-read those accounts.
      await progress(`Checking ${county.cad.name} detail pages for blank fields`);
      const fill = await backfillFromDetailPages(county.cad, res.parcels);
      if (fill.attempted) {
        attempts.push({
          source: county.cad.name,
          url: county.cad.detailPage.urlTemplate,
          kind: "cad",
          query: "detail pages for accounts with blank fields",
          status: fill.errors === fill.attempted ? "error" : "ok",
          rows: fill.filled,
          note: `Re-read ${fill.attempted} account detail pages; filled ${fill.filled}${fill.errors ? `; ${fill.errors} failed` : ""}.`,
        });
      }
    }
  }
  parcels = dedupeParcels(parcels);

  /* 2. County clerk grantor/grantee index ---------------------------- */
  const names = [...req.ownerNames];
  names.push(...followUpNames(parcels, names, 5));

  if (names.length === 0) {
    attempts.push({ source: county.clerk.name, url: "", kind: "clerk", query: "-", status: "skipped", rows: 0, note: "No owner names to search: CAD returned no owners and none were given." });
  } else if (county.clerk.kind === "publicsearch") {
    for (const name of names) {
      await progress(`Searching ${county.clerk.name} for "${name}"`);
      const res = await searchPublicSearch(req.county, county.clerk, name, req.maxInstrumentsPerName);
      instruments.push(...res.instruments);
      attempts.push(...res.attempts);
    }
    // Estate search catches probate-style index entries ("SMITH JOHN ESTATE").
    for (const name of req.ownerNames) {
      const estate = `${name} ESTATE`;
      await progress(`Searching ${county.clerk.name} for "${estate}"`);
      const res = await searchPublicSearch(req.county, county.clerk, estate, 200);
      instruments.push(...res.instruments);
      attempts.push(...res.attempts.map((a) => ({ ...a, kind: "probate" as const })));
    }
  } else if (req.skipBrowserSources) {
    attempts.push({ source: county.clerk.name, url: county.clerk.searchUrl, kind: "clerk", query: names.join("; "), status: "skipped", rows: 0, note: "skipBrowserSources was set." });
  } else {
    await progress(`Searching ${county.clerk.name} (browser agent)`);
    const res = await searchClerkWithAgent(req.county, county.clerk, names, req.maxInstrumentsPerName);
    instruments.push(...res.instruments);
    attempts.push(...res.attempts);
  }
  instruments = dedupeInstruments(instruments).sort(byRecordedDate);

  /* 3. Courts: listed for manual follow-up ---------------------------- */
  for (const court of county.courts) {
    attempts.push({ source: court.name, url: court.url, kind: "probate", query: req.ownerNames.join("; ") || "-", status: "manual", rows: 0, note: court.note });
  }

  const finalParcels: ParcelRecord[] = parcels.map((p, i) => ({ ...p, ref: `CAD-${i + 1}` }));
  const finalInstruments: InstrumentRecord[] = instruments.map((r, i) => ({ ...r, ref: `INST-${i + 1}` }));
  await progress(`Collected ${finalParcels.length} CAD accounts and ${finalInstruments.length} index entries`);

  return { request: req, parcels: finalParcels, instruments: finalInstruments, documents: [], attempts, collectedAt: new Date().toISOString() };
}
