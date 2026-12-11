import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { pandaiTotal, parsePandaiJsonRows, parsePandaiResults, pandaiSearchUrl } from "../src/adapters/pandaiCad.js";
import { blankIfPlaceholder, parsePublicSearchResults, publicSearchDocumentIds, publicSearchLegalUrl, publicSearchUrl } from "../src/adapters/publicSearchClerk.js";
import { cropPng, parseDocumentSummary } from "../src/adapters/publicSearchDocument.js";
import { parseTrueProdigyDetail } from "../src/adapters/trueProdigyDetail.js";
import { docCategory, selectDocuments, surveyKey, tractMatch, tractQueries } from "../src/documents/select.js";
import { dedupeInstruments } from "../src/collect.js";
import { TitleExamRequest, type InstrumentRecord } from "../src/types.js";
import { PNG } from "pngjs";
import { COUNTIES, isProbateRelated, nameMatchesParties, nameSearchVariants } from "../src/counties.js";
import { cleanCell, splitParties, splitRow, toIsoDate, totalResults } from "../src/parse/markdownTable.js";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

test("splitRow honors escaped pipes", () => {
  assert.deepEqual(splitRow("| a | b \\| c | d |"), [" a ", " b | c ", " d "]);
});

test("cleanCell strips heading markers, highlights, images and links", () => {
  assert.equal(cleanCell("###### 322"), "322");
  assert.equal(cleanCell("_DOE_ JOHN+2, and 2 more"), "DOE JOHN+2, and 2 more");
  assert.equal(cleanCell("![](x.svg) [text](http://a)"), "text");
});

test("splitParties detects truncated party lists", () => {
  assert.deepEqual(splitParties("ROE RICHARD+1, and 1 more"), { names: ["ROE RICHARD"], truncated: true });
  assert.deepEqual(splitParties("FIRST STATE BANK"), { names: ["FIRST STATE BANK"], truncated: false });
});

test("toIsoDate and totalResults", () => {
  assert.equal(toIsoDate("3/4/1985"), "1985-03-04");
  assert.equal(totalResults('101-200 of 3,468 results for "X"'), 3468);
});

test("PublicSearch results parse into instruments", () => {
  const src = COUNTIES.reeves.clerk;
  assert.equal(src.kind, "publicsearch");
  if (src.kind !== "publicsearch") return;
  const rows = parsePublicSearchResults(fixture("publicsearch-results.md"), "reeves", src, "https://x", "DOE");
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[0], {
    county: "reeves",
    source: src.name,
    sourceUrl: "https://x",
    searchedName: "DOE",
    grantors: ["ROE RICHARD"],
    grantees: ["DOE JOHN"],
    partiesTruncated: true,
    docType: "WARRANTY DEED",
    recordedDate: "1985-03-04",
    docNumber: "85-1001",
    bookVolumePage: "DR/450/12",
    legalDescription: "SEC 10 BLK C18 PSL",
    legalTruncated: false,
    isProbateRelated: false,
    nameMatch: "party",
    documentId: null,
    documentUrl: null,
    extractionMethod: "table-parse",
  });
  assert.equal(rows[1]!.legalDescription, "SEC 10 BLK C18 PSL");
  assert.equal(rows[1]!.legalTruncated, true);
  assert.equal(rows[2]!.isProbateRelated, true);
  assert.equal(rows[3]!.docType, "EASEMENT");
});

test("PublicSearch URL carries paging parameters", () => {
  const src = COUNTIES.midland.clerk;
  if (src.kind !== "publicsearch") throw new Error("expected publicsearch");
  const url = new URL(publicSearchUrl(src, "DOE JOHN", 200));
  assert.equal(url.origin, "https://midland.tx.publicsearch.us");
  assert.equal(url.searchParams.get("offset"), "200");
  assert.equal(url.searchParams.get("limit"), "100");
  assert.equal(url.searchParams.get("searchValue"), "DOE JOHN");
});

test("Pritchard & Abbott CAD results parse into parcels", () => {
  const src = COUNTIES.loving.cad;
  if (src.kind !== "pandai") throw new Error("expected pandai");
  const rows = parsePandaiResults(fixture("pandai-results.md"), "loving", src, "https://x", 2026);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]!.cadPropertyId, "322");
  assert.equal(rows[0]!.ownerName, "DOE JOHN REVOCABLE TR");
  assert.equal(rows[0]!.abstractNumber, "1371"); // from the legal, not the CAD's internal abstract column
  assert.equal(rows[0]!.acres, 320);
  assert.equal(rows[0]!.detailUrl, "http://www.lovingcad.org/Home/Details?parcelId=322&ownershipId=561");
  assert.equal(rows[1]!.marketValue, 800);
  assert.equal(rows[1]!.acres, 1160.5);
  assert.ok(pandaiSearchUrl(src, { keyword: "DOE JOHN" }, 2026).includes("Keyword=DOE+JOHN"));
});

test("isProbateRelated", () => {
  assert.equal(isProbateRelated("AFFIDAVIT OF HEIRSHIP", []), true);
  assert.equal(isProbateRelated("WARRANTY DEED", ["DOE JOHN ESTATE OF"]), true);
  assert.equal(isProbateRelated("OIL AND GAS LEASE", ["DOE JOHN"]), false);
});

test("blankIfPlaceholder", () => {
  assert.equal(blankIfPlaceholder("--/--/--"), null);
  assert.equal(blankIfPlaceholder("OPR/1410/567"), "OPR/1410/567");
});

test("pandaiTotal reads the DataTables entry count", () => {
  assert.equal(pandaiTotal("Showing 1 to 100 of 379 entries"), 379);
  assert.equal(pandaiTotal("no table"), null);
});

test("Pritchard & Abbott JSON rows map to parcels and dedupe", () => {
  const src = COUNTIES.loving.cad;
  if (src.kind !== "pandai") throw new Error("expected pandai");
  const row = {
    parcelId: "460", ownershipId: "787", sequence: 2, ownerId: "R100002", name: "ROE MINERALS  LLC",
    mailingAddress: "1 MAIN ST   OKLAHOMA CITY OK 73102 ", account: "03000-02600-02200-000000",
    propertyTypeDescription: "Real", legal1: "AB 1122 BLK C-26 SEC 22 PSL", abstractNumber: "760",
    abstractSubdiv: "PSL", acres: 160, marketValue: 800,
  };
  const rows = parsePandaiJsonRows([row, { ...row }], "loving", src, "https://x", 2026);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.ownerName, "ROE MINERALS LLC");
  assert.equal(rows[0]!.mailingAddress, "1 MAIN ST OKLAHOMA CITY OK 73102");
  assert.equal(rows[0]!.abstractNumber, "1122");
  assert.equal(rows[0]!.acres, 160);
  assert.equal(rows[0]!.detailUrl, "http://www.lovingcad.org/Home/Details?parcelId=460&ownershipId=787");
});

test("agent JSON schema has no $schema marker", async () => {
  const { agentJsonSchema } = await import("../src/firecrawl.js");
  const { z } = await import("zod");
  const out = agentJsonSchema(z.object({ a: z.string().nullable() }));
  assert.equal("$schema" in out, false);
  assert.equal(out.type, "object");
});

test("probate flag ignores estate trusts and real estate", () => {
  assert.equal(isProbateRelated("WARRANTY DEED", ["DOE RICHARD ESTATE TRUST"]), false);
  assert.equal(isProbateRelated("WARRANTY DEED", ["ACME REAL ESTATE LLC"]), false);
  assert.equal(isProbateRelated("WARRANTY DEED", ["DOE RICHARD DECEASED ESTATE"]), true);
  assert.equal(isProbateRelated("DEED", ["DOE JOHN ESTATE OF"]), true);
});

test("name match separates party hits from legal-description hits", () => {
  assert.equal(nameMatchesParties("DOE", ["DOE JOHN", "ROE RICHARD"]), "party");
  assert.equal(nameMatchesParties("DOE ESTATE", ["SMITH MARY ESTATE"]), "legal-only");
});

test("document IDs come from the result checkboxes in row order", () => {
  const html = '<input aria-label="Document 111, not selected"><input aria-label="Document 222, selected">';
  assert.deepEqual(publicSearchDocumentIds(html), ["111", "222"]);
});

test("document summary panel parses parties, full legals and references", () => {
  const s = parseDocumentSummary(fixture("publicsearch-document.md"));
  assert.equal(s.docType, "WARRANTY DEED");
  assert.equal(s.pages, 3);
  assert.equal(s.recordedDate, "2021-03-10");
  assert.equal(s.instrumentDate, "2021-01-15");
  assert.equal(s.bookVolumePage, null);
  assert.equal(s.parties.length, 4);
  assert.deepEqual(s.parties[0], { name: "DOE JOHN CO TRUSTEE OF THE RICHARD DOE ESTATE TRUST", role: "GRANTOR" });
  assert.equal(s.parties[3]!.role, "GRANTEE");
  // Full text from the link title, not the truncated "REEVES..." label.
  assert.equal(s.legalDescriptions[0], "AN UNDIVIDED ONE-THIRD INTEREST IN SECTIONS 23 26 27 28 35 AND 48 BLOCK 58 PUBLIC SCHOOL LAND REEVES COUNTY TEXAS");
  assert.equal(s.legalDescriptions.length, 3);
  assert.deepEqual(s.marginalReferences, []);
});

test("True Prodigy detail page parses labelled fields and land acres", () => {
  const md = [
    "### General Info", "#### Account", "Property ID:", "", "569619", "", "Geographic ID:", "", "1-81-289025", "", "Tax Office ID:", "", "Type:", "", "MN",
    "", "Agent:", "", "Legal Description:", "", "AB 5041 PSL BLK 57 SEC 40", "", "Property Use:", "", "#### Owner", "", "Name:", "", "DOE JOHN TR", "",
    "Secondary Name:", "", "Mailing Address:", "", "1 MAIN ST LUBBOCK TX", "", "Owner ID:", "", "723730", "",
    "### Land", "", "| Land | Description | Acres | SQFT | Market Value | Special Use Value |", "| --- | --- | --- | --- | --- | --- |",
    "| 1 | RANGE | 320.5 | 0 | 100 | 10 |", "| 2 | RANGE | 10 | 0 | 5 | 1 |",
  ].join("\n");
  const d = parseTrueProdigyDetail(md);
  assert.equal(d.propertyId, "569619");
  assert.equal(d.type, "MN");
  assert.equal(d.legalDescription, "AB 5041 PSL BLK 57 SEC 40");
  assert.equal(d.ownerName, "DOE JOHN TR");
  assert.equal(d.ownerId, "723730");
  assert.equal(d.mailingAddress, "1 MAIN ST LUBBOCK TX");
  assert.equal(d.acres, 330.5);
});

test("tract match reads section lists, blocks and abstracts", () => {
  const req = { section: "26", block: "58", abstractNumber: undefined };
  assert.equal(tractMatch("AN UNDIVIDED ONE-THIRD INTEREST IN SECTIONS 23 26 27 28 35 AND 48 BLOCK 58 PUBLIC SCHOOL LAND", req), "match");
  assert.equal(tractMatch("Survey- Name: PSL Section: 26 Block: 58", req), "match");
  assert.equal(tractMatch("SEC 10 BLK C18 PSL", req), "other");
  assert.equal(tractMatch("MULTIPLE PROPERTIES SEE INSTRUMENT", req), "unknown");
  assert.equal(tractMatch("ABST NO. 4386, SVY PSL", { abstractNumber: "4386" }), "match");
  assert.equal(tractMatch("SEC 10 BLK C18", {}), "unknown");
});

test("document categories", () => {
  assert.equal(docCategory("DEED OF TRUST"), "lien");
  assert.equal(docCategory("PL/ROWA"), "easement");
  assert.equal(docCategory("SURF/LSE"), "easement");
  assert.equal(docCategory("SPECIAL WARRANTY DEED"), "conveyance");
  assert.equal(docCategory("CC/LWT"), "probate");
  assert.equal(docCategory("OIL AND GAS LEASE"), "lease");
});

test("selection drops other tracts and legal-only name hits, ranks easements and deeds first", () => {
  const base: InstrumentRecord = {
    ref: "INST-1", county: "reeves", source: "s", sourceUrl: "u", searchedName: "DOE", grantors: [], grantees: [], partiesTruncated: false,
    docType: "WARRANTY DEED", recordedDate: "2000-01-01", docNumber: "1", bookVolumePage: null, legalDescription: "SEC 26 BLK 58",
    legalTruncated: false, isProbateRelated: false, nameMatch: "party", documentId: "1", documentUrl: "https://x/doc/1", extractionMethod: "table-parse",
  };
  const rows: InstrumentRecord[] = [
    { ...base, ref: "INST-1", docType: "OIL AND GAS LEASE" },
    { ...base, ref: "INST-2", docType: "RIGHT OF WAY" },
    { ...base, ref: "INST-3", legalDescription: "SEC 10 BLK 57" },
    { ...base, ref: "INST-4", legalDescription: "SEE INSTRUMENT", nameMatch: "legal-only" },
    { ...base, ref: "INST-5", documentUrl: null },
  ];
  const req = TitleExamRequest.parse({ county: "reeves", ownerNames: ["DOE"], section: "26", block: "58", maxDocumentsToRead: 10 });
  const { selected } = selectDocuments(rows, req);
  assert.deepEqual(selected.map((s) => s.instrument.ref), ["INST-2", "INST-1"]);
});

test("cropPng crops to the viewer rectangle", () => {
  const src = new PNG({ width: 800, height: 600 });
  const out = PNG.sync.read(cropPng(PNG.sync.write(src), { x: 100, y: 50, width: 400, height: 500 }));
  assert.equal(out.width, 400);
  assert.equal(out.height, 500);
});

test("tractQueries spells the subject tract the ways the index does", () => {
  const q = tractQueries({ section: "26", block: "58", survey: "Public School Land", abstractNumber: "04385" });
  assert.deepEqual(q, ["SEC 26 BLK 58", "SECTION 26 BLOCK 58", "SECTIONS 26 BLOCK 58", "SECTION 26 BLK 58", "26 58 PSL", "4385"]);
  assert.deepEqual(tractQueries({ section: "26", block: "58" }).length, 4);
  assert.deepEqual(tractQueries({}), []);
});

test("surveyKey and survey conflicts keep other surveys' Block 58 out", () => {
  assert.equal(surveyKey("PSL"), "PSL");
  assert.equal(surveyKey("T&P RR CO"), "T&P");
  assert.equal(surveyKey("APSLEY"), null);
  const req = { section: "26", block: "58", survey: "PSL" };
  assert.equal(tractMatch("SEC 26 BLK 58 T&P RR CO SURVEY TWP 1", req), "other");
  assert.equal(tractMatch("SEC 26 BLK 58 PSL", req), "match");
  assert.equal(tractMatch("SEC 26 BLK 58", req), "match");
  assert.equal(tractMatch("SEC 26, BLK 58, TOWNSHIP 2 SOUTH", req), "other");
  assert.equal(tractMatch("SEE EXHIBIT A, SEC 26, BLK 58, T3S, A-3681", req), "other");
  assert.equal(tractMatch("SECTIONS 23, 24, 25, 26 IN BLK 58 TSP 10 PSL", req), "match");
  const withAbs = { ...req, abstractNumber: "4385" };
  assert.equal(tractMatch("ABST NO. 3681, SVY JA STEEN SUR, SVY BLK 58, SEC 26", withAbs), "other");
  assert.equal(tractMatch("SEC 26, BLK 58, TWP 2, AB-3681", withAbs), "other");
  assert.equal(tractMatch("ABST NO. 4385, SVY PSL, SVY BLK 58, SEC 26", withAbs), "match");
  // Abstract match decides even when a survey name differs.
  assert.equal(tractMatch("A-4385 T&P", { ...req, abstractNumber: "4385" }), "match");
});

test("publicSearchLegalUrl builds an advanced legal search", () => {
  const u = new URL(publicSearchLegalUrl(COUNTIES.reeves.clerk as never, "SEC 26 BLK 58", 100));
  assert.equal(u.searchParams.get("searchType"), "advancedSearch");
  assert.equal(u.searchParams.get("legalDescription"), "SEC 26 BLK 58");
  assert.equal(u.searchParams.get("offset"), "100");
});

test("dedupeInstruments keeps the strongest match and fills doc links", () => {
  const base = {
    county: "reeves", source: "x", sourceUrl: "u", docNumber: "15-00939", bookVolumePage: null, docType: "EASEMENT",
    recordedDate: "2015-03-01", grantors: ["A"], grantees: ["B"], morePartiesThanShown: false, legalDescription: "SEC 26 BLK 58",
    moreTractsThanShown: false, probateRelated: false,
  } as const;
  const out = dedupeInstruments([
    { ...base, searchedName: "legal: SEC 26 BLK 58", nameMatch: "tract-search", documentId: "1", documentUrl: "https://x/doc/1" },
    { ...base, searchedName: "DOE", nameMatch: "legal-only", documentId: null, documentUrl: null },
  ] as never);
  assert.equal(out.length, 1);
  assert.equal(out[0]!.nameMatch, "tract-search");
  assert.equal(out[0]!.documentUrl, "https://x/doc/1");
  assert.match(out[0]!.searchedName, /DOE/);
});

test("abbreviated CAD names get a spelled-out clerk search and still match parties", () => {
  assert.deepEqual(nameSearchVariants("BRACKENRIDGE GEO W FND"), ["BRACKENRIDGE GEO W FND", "BRACKENRIDGE GEORGE W FOUNDATION"]);
  assert.deepEqual(nameSearchVariants("DOE JOHN"), ["DOE JOHN"]);
  assert.equal(nameMatchesParties("BRACKENRIDGE GEO W FND", ["BRACKENRIDGE GEORGE W FOUNDATION"]), "party");
  assert.equal(nameMatchesParties("SMITH WM", ["SMITH WILLIAM"]), "party");
  assert.equal(nameMatchesParties("SMITH WM", ["SMITH WALTER"]), "legal-only");
});
