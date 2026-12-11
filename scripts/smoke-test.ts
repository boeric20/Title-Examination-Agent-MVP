// Cheap check that both API keys work. Costs a few Haiku tokens and 1 Firecrawl credit.
import { anthropicClient, firecrawlClient } from "../netlify/functions/_shared/clients.ts";

const msg = await anthropicClient().messages.create({
  model: "claude-haiku-5-5",
  max_tokens: 10,
  messages: [{ role: "user", content: "Reply with OK" }],
});
console.log("Anthropic:", msg.content[0].type === "text" ? msg.content[0].text : msg.content[0], msg.usage);

const fc = firecrawlClient();
console.log("Firecrawl credits:", await fc.getCreditUsage());
const doc = await fc.scrape("https://example.com", { formats: ["markdown"] });
console.log("Firecrawl scrape:", doc.markdown?.slice(0, 60));
