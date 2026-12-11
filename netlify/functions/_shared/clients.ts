import Anthropic from "@anthropic-ai/sdk";
import Firecrawl from "@mendable/firecrawl-js";

// Key lookup order: the standard name (set this one in Netlify), then the
// name used in the Claude Code cloud environment.
function requireEnv(...names: string[]): string {
  for (const name of names) {
    const value = process.env[name];
    if (value) return value;
  }
  throw new Error(`Missing environment variable: one of ${names.join(", ")}`);
}

// baseURL is pinned so a stray ANTHROPIC_BASE_URL (set by some dev
// environments) can't redirect requests away from the public API.
export function anthropicClient(): Anthropic {
  return new Anthropic({
    apiKey: requireEnv("ANTHROPIC_API_KEY", "TITLE_AGENT_ANTHROPIC_KEY"),
    baseURL: "https://api.anthropic.com",
  });
}

export function firecrawlClient(): Firecrawl {
  return new Firecrawl({ apiKey: requireEnv("FIRECRAWL_API_KEY") });
}
