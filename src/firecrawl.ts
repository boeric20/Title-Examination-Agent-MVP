import Firecrawl from "@mendable/firecrawl-js";
import { z } from "zod";

let client: Firecrawl | null = null;

export function firecrawl(): Firecrawl {
  if (!client) {
    const apiKey = process.env.FIRECRAWL_API_KEY;
    if (!apiKey) throw new Error("FIRECRAWL_API_KEY is not set.");
    client = new Firecrawl({ apiKey, timeoutMs: 120_000, maxRetries: 2 });
  }
  return client;
}

/** For tests: inject a stub client. */
export function setFirecrawlClient(stub: Firecrawl | null): void {
  client = stub;
}

/**
 * Scrape a page that renders its results with JavaScript and return markdown.
 * maxAge: 0 forces a live fetch: title work must not use a cached index page.
 */
export async function scrapeMarkdown(url: string, waitForMs = 5000): Promise<string> {
  const doc = await firecrawl().scrape(url, {
    formats: ["markdown"],
    onlyMainContent: false,
    waitFor: waitForMs,
    maxAge: 0,
  });
  return doc.markdown ?? "";
}

/** Scrape a page and return both markdown and the raw HTML (for IDs the markdown drops). */
export async function scrapeMarkdownAndHtml(url: string, waitForMs = 5000): Promise<{ markdown: string; rawHtml: string }> {
  const doc = await firecrawl().scrape(url, {
    formats: ["markdown", "rawHtml"],
    onlyMainContent: false,
    waitFor: waitForMs,
    maxAge: 0,
  });
  return { markdown: doc.markdown ?? "", rawHtml: doc.rawHtml ?? "" };
}

/**
 * Scrape a page, then run `script` in it after `waitMs` and return both the
 * page markdown and the script's return value (null if it returned nothing).
 */
export async function scrapeWithScript(
  url: string,
  waitMs: number,
  script: string,
): Promise<{ markdown: string; scriptResult: unknown }> {
  const doc = await firecrawl().scrape(url, {
    formats: ["markdown"],
    onlyMainContent: false,
    maxAge: 0,
    actions: [
      { type: "wait", milliseconds: waitMs },
      { type: "executeJavascript", script },
    ],
  });
  const returns = (doc.actions as { javascriptReturns?: Array<{ value?: unknown }> } | undefined)?.javascriptReturns;
  return { markdown: doc.markdown ?? "", scriptResult: returns?.[0]?.value ?? null };
}

/**
 * Firecrawl's schema validator rejects zod's default draft 2020-12 `$schema`
 * marker, so export as draft-07 and drop the marker.
 */
export function agentJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, { target: "draft-7" }) as Record<string, unknown>;
  return rest;
}

/**
 * Run a Firecrawl agent against one site to drive a search form the code
 * cannot reach by URL (JavaScript apps, disclaimer gates). The agent is
 * confined to the given URL's site and returns data shaped by `schema`.
 */
export async function runBrowserAgent<T extends z.ZodType>(args: {
  url: string;
  prompt: string;
  schema: T;
  maxCredits?: number;
}): Promise<{ data: z.infer<T> | null; error?: string; creditsUsed?: number }> {
  const maxCredits = args.maxCredits ?? Number(process.env.FIRECRAWL_AGENT_MAX_CREDITS ?? 300);
  const res = await firecrawl().agent({
    urls: [args.url],
    strictConstrainToURLs: true,
    prompt: args.prompt,
    schema: agentJsonSchema(args.schema),
    maxCredits,
    timeout: 600, // seconds; leaves headroom inside Netlify's 15 minute background limit
    pollInterval: 5,
  });
  if (res.status !== "completed") {
    return { data: null, error: res.error ?? `agent ${res.status}`, creditsUsed: res.creditsUsed };
  }
  const parsed = args.schema.safeParse(res.data);
  if (!parsed.success) {
    return { data: null, error: `agent output failed validation: ${parsed.error.message}`, creditsUsed: res.creditsUsed };
  }
  return { data: parsed.data, creditsUsed: res.creditsUsed };
}
