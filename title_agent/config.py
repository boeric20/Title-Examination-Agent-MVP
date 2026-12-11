"""Runtime configuration. Secrets come from the environment only, never from code."""

from __future__ import annotations

import os
from dataclasses import dataclass

ANTHROPIC_API_URL = "https://api.anthropic.com"


class ConfigError(RuntimeError):
    """A required setting is missing."""


def _first_env(*names: str) -> str | None:
    for name in names:
        value = (os.environ.get(name) or "").strip()
        if value:
            return value
    return None


@dataclass(frozen=True)
class Settings:
    anthropic_api_key: str
    firecrawl_api_key: str


def get_settings() -> Settings:
    # ANTHROPIC_API_KEY is the name Landman Command and Render use. TITLE_AGENT_ANTHROPIC_KEY
    # is the name in the Claude Code cloud environment.
    anthropic_key = _first_env("ANTHROPIC_API_KEY", "TITLE_AGENT_ANTHROPIC_KEY")
    firecrawl_key = _first_env("FIRECRAWL_API_KEY")
    missing = [n for n, v in (("ANTHROPIC_API_KEY", anthropic_key), ("FIRECRAWL_API_KEY", firecrawl_key)) if not v]
    if missing:
        raise ConfigError(f"Missing environment variable(s): {', '.join(missing)}")
    return Settings(anthropic_api_key=anthropic_key, firecrawl_api_key=firecrawl_key)
