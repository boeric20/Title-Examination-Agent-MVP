"""Cheap check that both API keys work: a few Haiku tokens and 1 Firecrawl credit."""

from title_agent.clients import EXTRACTION_MODEL, anthropic_client, firecrawl_client


def main() -> None:
    msg = anthropic_client().messages.create(
        model=EXTRACTION_MODEL,
        max_tokens=10,
        messages=[{"role": "user", "content": "Reply with OK"}],
    )
    print("Anthropic:", msg.model, msg.content[0].text, f"in={msg.usage.input_tokens} out={msg.usage.output_tokens}")

    fc = firecrawl_client()
    usage = fc.get_credit_usage()
    print("Firecrawl credits remaining:", usage.remaining_credits)
    doc = fc.scrape("https://example.com", formats=["markdown"])
    print("Firecrawl scrape:", (doc.markdown or "")[:60])


if __name__ == "__main__":
    main()
