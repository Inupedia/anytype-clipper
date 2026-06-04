# Privacy Policy — Anytype Clipper

**Last updated:** 2026-06-04

Anytype Clipper is a browser extension that helps you save web pages and PDFs into Anytype through your own local Cherry Studio instance.

## What we collect

**Nothing on our servers.** This project has no backend, analytics, or telemetry. The extension does not send data to the extension authors.

## What stays on your device

- Cherry API key and extension settings (`chrome.storage.local`)
- Clip queue and recent job metadata (`chrome.storage.local`)

## What leaves your browser

When you clip or run a batch save, the extension may send:

- Extracted page or PDF text
- Page title, URL, and metadata needed for the note

…only to the **Cherry Studio API URL you configure** (default `http://127.0.0.1:23333`). Cherry Studio may forward content to the **model provider you chose in Cherry Studio**. The extension also calls **Anytype MCP** through Cherry Studio to create objects in **your** Anytype space.

## Third parties

- **Cherry Studio** — local gateway; subject to your Cherry and model provider settings
- **Anytype** — destination workspace you select in the popup
- **Model provider** (e.g. via Cherry) — only if configured in Cherry Studio

## Permissions

| Permission | Why |
| --- | --- |
| `activeTab` | Read the current tab when you open the popup |
| `storage` | Save settings, queue, and jobs locally |
| `tabs` | Open background tabs to read queued URLs |
| Host access to pages | Extract content from web/PDF URLs you clip |
| Host access to `127.0.0.1:23333` | Talk to local Cherry Studio |

## Contact

Open an issue on the [GitHub repository](https://github.com/Inupedia/anytype-clipper/issues).

## Changes

We may update this policy in the repository. The Chrome Web Store listing should link to this file on GitHub.
