import type { Config } from "@netlify/functions";
import { authorized, isJobId, json, readJob } from "../../src/netlify/jobs.js";

/**
 * GET /api/title-exams/status?id=<id>[&format=markdown]
 * JSON by default (status, progress, structured report); format=markdown
 * returns the rendered ownership report once the job has completed.
 */
export default async (req: Request): Promise<Response> => {
  if (!authorized(req)) return json({ error: "Unauthorized" }, 401);
  const url = new URL(req.url);
  const id = url.searchParams.get("id");
  if (!isJobId(id)) return json({ error: "Missing or invalid id" }, 400);

  const job = await readJob(id);
  if (!job) return json({ error: "Not found" }, 404);

  if (url.searchParams.get("format") === "markdown") {
    if (job.status !== "completed" || !job.result) return json({ id, status: job.status, error: job.error }, 409);
    return new Response(job.result.markdown, { headers: { "content-type": "text/markdown; charset=utf-8" } });
  }
  return json(job);
};

export const config: Config = { path: "/api/title-exams/status", method: "GET" };
