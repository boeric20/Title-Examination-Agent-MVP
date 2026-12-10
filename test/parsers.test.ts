import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { pandaiTotal, parsePandaiJsonRows, parsePandaiResults, pandaiSearchUrl } from "../src/adapters/pandaiCad.js";
import { blankIfPlaceholder, parsePublicSearchResults, publicSearchUrl } from "../src/adapters/publicSearchClerk.js";
import { COUNTIES, isProbateRelated } from "../src/counties.js";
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
