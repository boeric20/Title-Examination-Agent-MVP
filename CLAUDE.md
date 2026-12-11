# CLAUDE.md

## Claude API key

- The API key is in the environment variable `TITLE_AGENT_ANTHROPIC_KEY`.
- Do not rely on `ANTHROPIC_API_KEY`. The Claude Code cloud runtime filters that name out of sessions, so it is never set there.
- Always pass the key explicitly when creating the client:

```python
import os
from anthropic import Anthropic

client = Anthropic(api_key=os.environ["TITLE_AGENT_ANTHROPIC_KEY"])
```

- Never print, log, or commit the key.

## Network

- `api.anthropic.com` must stay on the cloud environment's allowed hosts ("Default ISM"), or API calls are blocked.
