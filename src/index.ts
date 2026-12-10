import Anthropic from "@anthropic-ai/sdk";
import { analyzeRecords } from "./analyze.js";
import { collectRecords, type ProgressFn } from "./collect.js";
import { reviewDocuments } from "./documents/review.js";
import { renderMarkdown } from "./report.js";
import { TitleExamRequest, type TitleExamRequestInput, type TitleExamResult } from "./types.js";

export { COUNTIES } from "./counties.js";
export * from "./types.js";

/**
 * Run a full title examination: scrape CAD, clerk and probate sources with
 * Firecrawl, then have Claude assemble the ownership report.
 */
export async function runTitleExamination(
  input: TitleExamRequestInput,
  opts: { progress?: ProgressFn; anthropic?: Anthropic } = {},
): Promise<TitleExamResult> {
  const request = TitleExamRequest.parse(input);
  const progress = opts.progress ?? (() => {});

  const collected = await collectRecords(request, progress);
  if (collected.parcels.length === 0 && collected.instruments.length === 0) {
    throw new Error("No CAD accounts or clerk index entries were found. Check names (LASTNAME FIRSTNAME) and IDs, then retry.");
  }

  const anthropic = opts.anthropic ?? new Anthropic();
  collected.documents = await reviewDocuments(collected, { anthropic, progress });

  await progress("Analyzing records with Claude");
  const { report, model, unknownRefs } = await analyzeRecords(collected, anthropic);
  const completedAt = new Date().toISOString();
  const markdown = renderMarkdown({ collected, report, model, unknownRefs, completedAt });
  return { request, collected, report, unknownRefs, model, markdown, completedAt };
}
