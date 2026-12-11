import Anthropic from "@anthropic-ai/sdk";
import { createAnthropicClient } from "./anthropicClient.js";
import { analyzeRecords } from "./analyze.js";
import { collectRecords, type ProgressFn } from "./collect.js";
import { reviewDocuments } from "./documents/review.js";
import { renderMarkdown } from "./report.js";
import { TitleExamRequest, type CollectedRecords, type TitleExamRequestInput, type TitleExamResult } from "./types.js";

export { COUNTIES } from "./counties.js";
export * from "./types.js";

/**
 * Run a full title examination: scrape CAD, clerk and probate sources with
 * Firecrawl, then have Claude assemble the ownership report.
 */
export async function runTitleExamination(
  input: TitleExamRequestInput,
  opts: {
    progress?: ProgressFn;
    anthropic?: Anthropic;
    /** Called with the collected records before the analysis, so a failed analysis can be rerun without collecting again. */
    onCollected?: (collected: CollectedRecords) => void | Promise<void>;
  } = {},
): Promise<TitleExamResult> {
  const startedAt = Date.now();
  const request = TitleExamRequest.parse(input);
  const progress = opts.progress ?? (() => {});

  const collected = await collectRecords(request, progress);
  if (collected.parcels.length === 0 && collected.instruments.length === 0) {
    throw new Error("No CAD accounts or clerk index entries were found. Check names (LASTNAME FIRSTNAME) and IDs, then retry.");
  }

  const anthropic = opts.anthropic ?? createAnthropicClient();
  // Netlify background functions stop at 15 minutes. Leave room for the analysis call.
  const jobLimitMs = Number(process.env.JOB_TIME_LIMIT_MS ?? 14 * 60 * 1000);
  const analysisReserveMs = Number(process.env.ANALYSIS_RESERVE_MS ?? 5 * 60 * 1000);
  const timeBudgetMs = Math.max(0, startedAt + jobLimitMs - analysisReserveMs - Date.now());
  collected.documents = await reviewDocuments(collected, { anthropic, progress, timeBudgetMs });

  await opts.onCollected?.(collected);

  return analyzeCollected(collected, { progress, anthropic });
}

/** Run only the Claude analysis on records collected earlier (for example, after an analysis failure). */
export async function analyzeCollected(
  collected: CollectedRecords,
  opts: { progress?: ProgressFn; anthropic?: Anthropic } = {},
): Promise<TitleExamResult> {
  const progress = opts.progress ?? (() => {});
  await progress("Analyzing records with Claude");
  const { report, model, unknownRefs } = await analyzeRecords(collected, opts.anthropic ?? createAnthropicClient());
  const completedAt = new Date().toISOString();
  const markdown = renderMarkdown({ collected, report, model, unknownRefs, completedAt });
  return { request: collected.request, collected, report, unknownRefs, model, markdown, completedAt };
}
