"""API clients for Claude and Firecrawl."""

from __future__ import annotations

import anthropic
from firecrawl import Firecrawl

from .config import ANTHROPIC_API_URL, Settings, get_settings

# Cheapest current model; used for the smoke test and as the starting point for extraction.
EXTRACTION_MODEL = "claude-haiku-5-5"


def anthropic_client(settings: Settings | None = None) -> anthropic.Anthropic:
    settings = settings or get_settings()
    # base_url is pinned so an ANTHROPIC_BASE_URL set by a dev environment can't redirect calls.
    return anthropic.Anthropic(api_key=settings.anthropic_api_key, base_url=ANTHROPIC_API_URL)


def firecrawl_client(settings: Settings | None = None) -> Firecrawl:
    settings = settings or get_settings()
    return Firecrawl(api_key=settings.firecrawl_api_key)
