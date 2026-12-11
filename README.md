# Title Examination Agent MVP

Collects Reeves County public records with Firecrawl and organizes them with Claude into a
runsheet, chain of title, liens and encumbrances, and mineral and lease interests. Built in
Python to move into Landman Command's FastAPI backend.

Research output only. It is not a title opinion; title opinions, commitments, and policies
come from a licensed professional.

## Setup

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
```

Environment variables: `ANTHROPIC_API_KEY` (or `TITLE_AGENT_ANTHROPIC_KEY`) and `FIRECRAWL_API_KEY`.

## Checks

```bash
.venv/bin/python -m pytest -q
.venv/bin/python -m scripts.smoke_test
```

The smoke test costs a few Claude Haiku tokens and 1 Firecrawl credit.
