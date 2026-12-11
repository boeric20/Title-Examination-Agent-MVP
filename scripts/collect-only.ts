/**
 * Scrape-only test: runs the Firecrawl collection stage (CAD, clerk index,
 * probate flags) without the Claude analysis, and writes what was found.
 * Needs FIRECRAWL_API_KEY only.
 *
 *   npx tsx --env-file=.env scripts/collect-only.ts --county reeves --owner "DOE JOHN" --skip-browser
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { collectRecords } from "../src/collect.js";
import { reviewDocuments } from "../src/documents/review.js";
import { selectDocuments } from "../src/documents/select.js";
import { TitleExamRequest } from "../src/types.js";

const { values } = parseArgs({
  options: {
    county: { type: "string" },
    owner: { type: "string", multiple: true, default: [] },
    "property-id": { type: "string", multiple: true, default: [] },
    abstract: { type: "string" },
    "max-per-name": { type: "string" },
    "skip-browser": { type: "boolean", default: false },
    section: { type: "string" },
    survey: { type: "string" },
    "no-tract-search": { type: "boolean" },
    block: { type: "string" },
    /** Open the selected instruments and save page images (no Claude call). */
    "capture-docs": { type: "boolean", default: false },
    "max-docs": { type: "string" },
  },
});

const request = TitleExamRequest.parse({
  county: values.county,
  ownerNames: values.owner,
  cadPropertyIds: values["property-id"],
  abstractNumber: values.abstract,
  maxInstrumentsPerName: values["max-per-name"] ? Number(values["max-per-name"]) : undefined,
  skipBrowserSources: values["skip-browser"],
  section: values.section,
  survey: values.survey,
  tractSearch: !values["no-tract-search"],
  block: values.block,
  readDocuments: values["capture-docs"],
  maxDocumentsToRead: values["max-docs"] ? Number(values["max-docs"]) : undefined,
});

const started = Date.now();
const collected = await collectRecords(request, (m) => console.error(`- ${m}`));
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const { selected } = selectDocuments(collected.instruments, request);
console.log(`\nInstruments selected for review (${selected.length}):`);
for (const s of selected) console.log(`  ${s.instrument.ref} ${s.instrument.recordedDate} ${s.instrument.docType} ${s.instrument.docNumber}: ${s.reason}`);
if (request.readDocuments) {
  collected.documents = await reviewDocuments(collected, {
    anthropic: null,
    progress: (m) => console.error(`- ${m}`),
    saveImagesDir: `reports/docs-${request.county}-${stamp}`,
  });
}

console.log(`\nDone in ${Math.round((Date.now() - started) / 1000)}s`);
console.log(`CAD accounts: ${collected.parcels.length}`);
console.log(`Clerk index entries: ${collected.instruments.length} (probate-flagged: ${collected.instruments.filter((i) => i.isProbateRelated).length})`);
console.log("\nSources:");
for (const a of collected.attempts) console.log(`  [${a.kind}] ${a.source}: ${a.status}, ${a.rows} rows${a.note ? ` (${a.note})` : ""}`);

mkdirSync("reports", { recursive: true });
const file = `reports/collect-${request.county}-${stamp}.json`;
writeFileSync(file, JSON.stringify(collected, null, 2));
console.log(`\nWrote ${file}`);
