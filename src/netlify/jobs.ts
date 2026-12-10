import { getStore } from "@netlify/blobs";
import { timingSafeEqual } from "node:crypto";
import type { TitleExamRequestInput, TitleExamResult } from "../types.js";

export type JobStatus = "queued" | "running" | "completed" | "failed";

export interface JobRecord {
  id: string;
  status: JobStatus;
  createdAt: string;
  updatedAt: string;
  request: TitleExamRequestInput;
  progress: Array<{ at: string; message: string }>;
  error?: string;
  result?: TitleExamResult;
}

export function jobStore() {
  return getStore({ name: "title-exams", consistency: "strong" });
}

export async function readJob(id: string): Promise<JobRecord | null> {
  return (await jobStore().get(id, { type: "json" })) as JobRecord | null;
}

export async function writeJob(job: JobRecord): Promise<void> {
  job.updatedAt = new Date().toISOString();
  await jobStore().setJSON(job.id, job);
}

/**
 * Bearer-token check. These endpoints spend Firecrawl and Anthropic credits,
 * so they must not be open to the internet.
 */
export function authorized(req: Request): boolean {
  const expected = process.env.TITLE_AGENT_TOKEN;
  if (!expected) return false;
  const given = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export const isJobId = (id: string | null): id is string =>
  !!id && /^[0-9a-f-]{36}$/i.test(id);
