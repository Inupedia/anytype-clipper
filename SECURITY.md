# Security

## Secrets

Do not commit Cherry Studio API keys. The extension stores the API key only in `chrome.storage.local`.

For live smoke tests, pass the key through the environment:

```sh
CHERRY_API_KEY=... npm run smoke:live
```

## Network Boundary

The extension talks to:

- `http://127.0.0.1:23333/*` for Cherry Studio.
- The active webpage/PDF URL for content extraction.

No remote analytics, telemetry, or third-party backend is included.

## Reporting

Open a GitHub issue with reproduction steps. Do not paste API keys, private paper content, or Anytype object IDs that should remain private.
