/**
 * Run an examination from the command line and write the report to ./reports.
 *
 *   npm run exam -- --county loving --owner "DOE JOHN" --abstract 1371
 *   npm run exam -- --county reeves --owner "DOE JOHN" --owner "DOE MARY" --section 10 --block C18 --skip-browser
 *   Add --max-docs 5 to limit how many instruments are opened and read (default 40).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { runTitleExamination } from "../src/index.js";

const { values } = parseArgs({
  options: {
    county: { type: "string" },
    owner: { type: "string", multiple: true, default: [] },
    "property-id": { type: "string", multiple: true, default: [] },
    abstract: { type: "string" },
    survey: { type: "string" },
    block: { type: "string" },
    section: { type: "string" },
    acres: { type: "string" },
    legal: { type: "string" },
    purpose: { type: "string" },
    "max-per-name": { type: "string" },
    "skip-browser": { type: "boolean", default: false },
    "max-docs": { type: "string" },
  },
});

const result = await runTitleExamination(
  {
    county: values.county as "midland" | "reeves" | "loving",
    ownerNames: values.owner,
    cadPropertyIds: values["property-id"],
    abstractNumber: values.abstract,
    survey: values.survey,
    block: values.block,
    section: values.section,
    grossAcres: values.acres ? Number(values.acres) : undefined,
    legalDescription: values.legal,
    projectPurpose: values.purpose,
    maxInstrumentsPerName: values["max-per-name"] ? Number(values["max-per-name"]) : undefined,
    skipBrowserSources: values["skip-browser"],
    maxDocumentsToRead: values["max-docs"] ? Number(values["max-docs"]) : undefined,
  },
  { progress: (m) => console.error(`- ${m}`) },
);

mkdirSync("reports", { recursive: true });
const stamp = result.completedAt.replace(/[:.]/g, "-");
const base = `reports/${result.request.county}-${stamp}`;
writeFileSync(`${base}.md`, result.markdown);
writeFileSync(`${base}.json`, JSON.stringify(result, null, 2));
console.log(`Wrote ${base}.md and ${base}.json`);
if (result.unknownRefs.length) console.warn(`Warning: unsupported citations ${result.unknownRefs.join(", ")}`);
