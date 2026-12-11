/**
 * Run an examination from the command line and write the report to ./reports.
 *
 *   npm run exam -- --county loving --owner "DOE JOHN" --abstract 1371
 *   npm run exam -- --county reeves --owner "DOE JOHN" --owner "DOE MARY" --section 10 --block C18 --skip-browser
 *   Add --max-docs 5 to limit how many instruments are opened and read (default 40).
 *   The collected records are saved to reports/<county>-<time>-collected.json before the analysis.
 *   To rerun only the analysis: npm run exam -- --from-collected reports/<file>-collected.json
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { analyzeCollected, runTitleExamination, type CollectedRecords } from "../src/index.js";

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
    "from-collected": { type: "string" },
  },
});

const progress = (m: string) => console.error(`- ${m}`);
mkdirSync("reports", { recursive: true });
const result = values["from-collected"]
  ? await analyzeCollected(JSON.parse(readFileSync(values["from-collected"], "utf8")) as CollectedRecords, { progress })
  : await runTitleExamination(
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
  {
      progress,
      onCollected: (c) => {
        const file = `reports/${c.request.county}-${new Date().toISOString().replace(/[:.]/g, "-")}-collected.json`;
        writeFileSync(file, JSON.stringify(c, null, 2));
        console.error(`- Saved collected records to ${file}`);
      },
    },
);

const stamp = result.completedAt.replace(/[:.]/g, "-");
const base = `reports/${result.request.county}-${stamp}`;
writeFileSync(`${base}.md`, result.markdown);
writeFileSync(`${base}.json`, JSON.stringify(result, null, 2));
console.log(`Wrote ${base}.md and ${base}.json`);
if (result.unknownRefs.length) console.warn(`Warning: unsupported citations ${result.unknownRefs.join(", ")}`);
