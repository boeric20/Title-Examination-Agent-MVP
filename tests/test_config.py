import pytest

from title_agent.config import ConfigError, get_settings

KEYS = ("ANTHROPIC_API_KEY", "TITLE_AGENT_ANTHROPIC_KEY", "FIRECRAWL_API_KEY")


@pytest.fixture(autouse=True)
def clean_env(monkeypatch):
    for k in KEYS:
        monkeypatch.delenv(k, raising=False)


def test_standard_name_wins(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "a")
    monkeypatch.setenv("TITLE_AGENT_ANTHROPIC_KEY", "b")
    monkeypatch.setenv("FIRECRAWL_API_KEY", "f")
    assert get_settings().anthropic_api_key == "a"


def test_falls_back_to_cloud_env_name(monkeypatch):
    monkeypatch.setenv("TITLE_AGENT_ANTHROPIC_KEY", "b")
    monkeypatch.setenv("FIRECRAWL_API_KEY", "f")
    assert get_settings().anthropic_api_key == "b"


def test_missing_keys_named(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "  ")
    with pytest.raises(ConfigError, match="ANTHROPIC_API_KEY, FIRECRAWL_API_KEY"):
        get_settings()


def test_anthropic_base_url_pinned(monkeypatch):
    from title_agent.clients import anthropic_client

    monkeypatch.setenv("ANTHROPIC_API_KEY", "a")
    monkeypatch.setenv("FIRECRAWL_API_KEY", "f")
    monkeypatch.setenv("ANTHROPIC_BASE_URL", "https://example.invalid")
    assert str(anthropic_client().base_url).rstrip("/") == "https://api.anthropic.com"
