import type { Config } from "@netlify/functions";
import { randomUUID } from "node:crypto";
import { authorized, json, writeJob, type JobRecord } from "../../src/netlify/jobs.js";
import { TitleExamRequest } from "../../src/types.js";

/**
 * POST /api/title-exams
 * Body: TitleExamRequest JSON. Returns 202 with a job id; poll
 * GET /api/title-exams/status?id=<id> for progress and the report.
 */
export default async (req: Request): Promise<Response> => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!authorized(req)) return json({ error: "Unauthorized" }, 401);

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Body must be JSON." }, 400);
  }
  const parsed = TitleExamRequest.safeParse(body);
  if (!parsed.success) return json({ error: "Invalid request", issues: parsed.error.issues }, 400);

  const now = new Date().toISOString();
  const job: JobRecord = {
    id: randomUUID(),
    status: "queued",
    createdAt: now,
    updatedAt: now,
    request: parsed.data,
    progress: [{ at: now, message: "Queued" }],
  };
  await writeJob(job);

  // Hand off to the background function (up to 15 minutes of run time).
  const run = await fetch(new URL("/api/title-exams/run", req.url), {
    method: "POST",
    headers: { "content-type": "application/json", authorization: req.headers.get("authorization") ?? "" },
    body: JSON.stringify({ id: job.id }),
  });
  if (run.status !== 202) {
    job.status = "failed";
    job.error = `Could not start background run (HTTP ${run.status}).`;
    await writeJob(job);
    return json({ id: job.id, status: job.status, error: job.error }, 502);
  }

  return json({ id: job.id, status: "queued", statusUrl: `/api/title-exams/status?id=${job.id}` }, 202);
};

export const config: Config = { path: "/api/title-exams", method: "POST" };
