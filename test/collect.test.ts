import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type Firecrawl from "@mendable/firecrawl-js";
import { findUnknownRefs, renderRecordsForPrompt } from "../src/analyze.js";
import { collectRecords } from "../src/collect.js";
import { setFirecrawlClient } from "../src/firecrawl.js";
import { renderMarkdown } from "../src/report.js";
import { TitleExamRequest, type OwnershipReport } from "../src/types.js";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

test("collectRecords for Reeves: clerk index via PublicSearch, CAD skipped when browser sources are off", async () => {
  const scraped: string[] = [];
  setFirecrawlClient({
    scrape: async (url: string) => {
      scraped.push(url);
      return { markdown: url.includes("ESTATE") ? "" : fixture("publicsearch-results.md") };
    },
  } as unknown as Firecrawl);

  const req = TitleExamRequest.parse({ county: "reeves", ownerNames: ["DOE JOHN"], skipBrowserSources: true });
  const c = await collectRecords(req);
  setFirecrawlClient(null);

  assert.equal(c.parcels.length, 0);
  assert.equal(c.instruments.length, 4);
  assert.deepEqual(c.instruments.map((i) => i.ref), ["INST-1", "INST-2", "INST-3", "INST-4"]);
  assert.ok(c.attempts.some((a) => a.kind === "cad" && a.status === "skipped"));
  assert.ok(c.attempts.some((a) => a.kind === "probate" && a.status === "manual"));
  assert.ok(scraped.every((u) => u.startsWith("https://reeves.tx.publicsearch.us/results?")));

  const prompt = renderRecordsForPrompt(c);
  assert.match(prompt, /INST-3 \| 2012-06-01 \| AFFIDAVIT OF HEIRSHIP/);

  const report: OwnershipReport = {
    summary: "s",
    subjectTract: { legalDescription: "SEC 10 BLK C18 PSL", abstractNumber: null, survey: "PSL", block: "C18", section: "10", grossAcres: 640, cadPropertyIds: [], sourceRefs: ["INST-1"] },
    currentSurfaceOwners: [{ name: "DOE MARY", interest: "unknown", vestingInstrument: null, mailingAddress: null, basis: "b", confidence: "low", sourceRefs: ["INST-3", "INST-99"] }],
    chainOfTitle: [],
    probateAndHeirship: [],
    encumbrancesAndBurdens: [],
    easements: [],
    reservationsAndSeverances: [],
    cadVsRecordDiscrepancies: [],
    curativeRequirements: [],
    gapsAndFurtherSearch: [],
  };
  assert.deepEqual(findUnknownRefs(report, c), ["INST-99"]);

  const md = renderMarkdown({ collected: c, report, model: "test", unknownRefs: ["INST-99"], completedAt: c.collectedAt });
  assert.match(md, /Not a title opinion/);
  assert.match(md, /INST-99/);
});
