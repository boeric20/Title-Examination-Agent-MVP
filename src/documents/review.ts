import type Anthropic from "@anthropic-ai/sdk";
import { mkdirSync, writeFileSync } from "node:fs";
import { captureDocumentPages, fetchDocumentSummary } from "../adapters/publicSearchDocument.js";
import type { ProgressFn } from "../collect.js";
import { COUNTIES } from "../counties.js";
import type { CollectedRecords, DocumentReview } from "../types.js";
import { readDocumentImages } from "./read.js";
import { selectDocuments } from "./select.js";

export interface ReviewOptions {
  /** Claude client for reading page images. Null: capture only (no abstracts). */
  anthropic: Anthropic | null;
  progress?: ProgressFn;
  /** Stop starting new documents after this many ms (Netlify background functions end at 15 min). */
  timeBudgetMs?: number;
  /** Parallel documents. Keep within the Firecrawl plan's browser concurrency. */
  concurrency?: number;
  /** Write each captured page PNG here (local testing). */
  saveImagesDir?: string;
}

/**
 * Open the most relevant instruments on the clerk site: read each one's
 * summary panel, capture its pages, and have Claude abstract them.
 * PublicSearch counties only; other clerks are left to the index.
 */
export async function reviewDocuments(collected: CollectedRecords, opts: ReviewOptions): Promise<DocumentReview[]> {
  const req = collected.request;
  const progress = opts.progress ?? (() => {});
  const clerk = COUNTIES[req.county].clerk;
  if (!req.readDocuments || req.maxDocumentsToRead === 0 || clerk.kind !== "publicsearch") return [];

  const { selected, skipped } = selectDocuments(collected.instruments, req);
  await progress(`Reviewing ${selected.length} instruments on the clerk site${skipped ? ` (${skipped} more relevant entries left to the index)` : ""}`);

  const deadline = Date.now() + (opts.timeBudgetMs ?? Number(process.env.DOC_REVIEW_TIME_BUDGET_MS ?? 9 * 60 * 1000));
  const reviews: DocumentReview[] = [];
  const queue = [...selected];
  let done = 0;

  const worker = async (): Promise<void> => {
    for (let sel = queue.shift(); sel; sel = queue.shift()) {
      const i = sel.instrument;
      const review: DocumentReview = {
        ref: i.ref,
        docNumber: i.docNumber,
        documentUrl: i.documentUrl!,
        selectedBecause: sel.reason,
        summary: null,
        pagesRead: 0,
        pagesTotal: null,
        abstract: null,
      };
      reviews.push(review);
      if (Date.now() > deadline) {
        review.error = "Not opened: time budget reached.";
        continue;
      }
      try {
        review.summary = await fetchDocumentSummary(review.documentUrl);
        review.pagesTotal = review.summary.pages;
        const pages = Math.min(review.pagesTotal ?? 1, req.maxPagesPerDocument);
        const images = await captureDocumentPages(review.documentUrl, pages);
        review.pagesRead = images.length;
        if (opts.saveImagesDir) {
          mkdirSync(opts.saveImagesDir, { recursive: true });
          for (const img of images) {
            writeFileSync(`${opts.saveImagesDir}/${i.docNumber ?? i.ref}-p${img.page}.png`, Buffer.from(img.data, "base64"));
          }
        }
        if (opts.anthropic && images.length) {
          review.abstract = await readDocumentImages(opts.anthropic, i, review.summary, images, review.pagesTotal);
        }
      } catch (err) {
        review.error = err instanceof Error ? err.message : String(err);
      }
      done++;
      await progress(`Instrument ${done}/${selected.length}: ${i.docType ?? "?"} ${i.docNumber ?? ""}${review.error ? ` (error: ${review.error})` : ""}`);
    }
  };
  await Promise.all(Array.from({ length: opts.concurrency ?? Number(process.env.DOC_REVIEW_CONCURRENCY ?? 3) }, worker));

  // Keep the index order (oldest first) for the report.
  const order = new Map(collected.instruments.map((x, n) => [x.ref, n]));
  return reviews.sort((a, b) => (order.get(a.ref) ?? 0) - (order.get(b.ref) ?? 0));
}
