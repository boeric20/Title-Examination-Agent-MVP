import type { Config } from "@netlify/functions";
import { runTitleExamination } from "../../src/index.js";
import { authorized, isJobId, readJob, writeJob } from "../../src/netlify/jobs.js";

/**
 * Background function: runs the examination for a queued job and stores the
 * result in Netlify Blobs. The caller gets an immediate 202.
 */
export default async (req: Request): Promise<void> => {
  if (!authorized(req)) return;
  const { id } = (await req.json().catch(() => ({}))) as { id?: string };
  if (!isJobId(id ?? null)) return;
  const job = await readJob(id!);
  if (!job || job.status !== "queued") return; // Netlify retries failed invocations; never run a job twice.

  job.status = "running";
  await writeJob(job);

  try {
    const result = await runTitleExamination(job.request, {
      progress: async (message) => {
        job.progress.push({ at: new Date().toISOString(), message });
        await writeJob(job);
      },
    });
    job.result = result;
    job.status = "completed";
    job.progress.push({ at: new Date().toISOString(), message: "Report complete" });
  } catch (err) {
    job.status = "failed";
    job.error = err instanceof Error ? err.message : String(err);
    console.error(`title exam ${job.id} failed`, err);
  }
  await writeJob(job);
};

export const config: Config = { path: "/api/title-exams/run", method: "POST", background: true };
