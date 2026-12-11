import Anthropic from "@anthropic-ai/sdk";

/**
 * Claude client with the key and address set explicitly.
 *
 * Key: ANTHROPIC_API_KEY (Netlify, Render, local .env) or TITLE_AGENT_ANTHROPIC_KEY (the Claude
 * Code cloud environment, which filters out ANTHROPIC_API_KEY).
 * Address: pinned, so an ANTHROPIC_BASE_URL set by a dev environment can't redirect the calls.
 */
export function createAnthropicClient(): Anthropic {
  const apiKey = (process.env.ANTHROPIC_API_KEY || process.env.TITLE_AGENT_ANTHROPIC_KEY || "").trim();
  if (!apiKey) throw new Error("Missing ANTHROPIC_API_KEY (or TITLE_AGENT_ANTHROPIC_KEY).");
  return new Anthropic({ apiKey, baseURL: "https://api.anthropic.com" });
}
