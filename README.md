# Anytype Paper Clipper

Chrome MV3 extension that turns the current webpage or directly accessible PDF into an Anytype `Paper` object through Cherry Studio's local OpenAI-compatible API and Anytype MCP proxy.

## What It Does

- Extracts readable content from the active webpage with Mozilla Readability.
- Extracts text from directly accessible PDF URLs with PDF.js.
- Creates a Cherry Studio agent session for the clipped source.
- Sends the paper-note task to Cherry Studio so it can continue in the background.
- Instructs the Cherry session to create an Anytype object through the Anytype MCP tools using:
  - Space: `Personal Note Taking`
  - Type key: `paper`
  - Template: `📄 论文速读笔记`

## Requirements

- Chrome or Chromium-based browser with extension Developer mode.
- Cherry Studio API Server running at `http://127.0.0.1:23333`.
- Cherry Studio API key from Settings -> API Server.
- Anytype MCP server configured in Cherry Studio.

## Load The Extension

1. Run the setup once:

   ```sh
   npm install
   npm run vendor
   npm run ci
   ```

2. Open `chrome://extensions`.
3. Enable Developer mode.
4. Click Load unpacked.
5. Select this folder:

   ```text
   /Users/inupedia/Side Projects/anytype-paper-clipper
   ```

6. Open extension options and paste the Cherry Studio API key.

For `file://` pages, enable "Allow access to file URLs" on the extension details page.

## Configuration

Defaults are prefilled from the local Cherry Studio/Anytype setup:

| Field | Default |
| --- | --- |
| Cherry API | `http://127.0.0.1:23333` |
| Model | `silicon:Qwen/Qwen3.5-397B-A17B` |
| MCP server | `fp8q__QS_5DaKQXQ-YcAU` |
| Space | `Personal Note Taking` |
| Type key | `paper` |
| Template | `📄 论文速读笔记` |

The API key is stored only in `chrome.storage.local`; it is not committed or bundled into source files.

## Supported Sources

- Normal `http`/`https` webpages.
- Direct PDF URLs where the extension can `fetch` the PDF bytes.

Not supported in v0.1.0:

- Private documents that block extension access.
- Google Docs content behind app-specific rendering.
- Arbitrary local files beyond what Chrome allows for `file://` extension access.

## Architecture

```text
popup/options UI
  -> background service worker
    -> content script + Readability for webpages
    -> PDF.js for direct PDF URLs
    -> Cherry Studio /v1/agents/{agent}/sessions
    -> Cherry Studio /v1/agents/{agent}/sessions/{session}/messages
      -> Cherry Studio agent continues with Anytype MCP tools
```

Important handoff behavior:

- The popup waits only for source extraction and Cherry session creation.
- The Cherry session receives the full task prompt and continues independently.
- Anytype creation results should be checked in the Cherry Studio session.
- The extension no longer keeps the popup open waiting for the model and MCP write to finish.

## Development

```sh
npm install
npm run vendor
npm run check
npm test
npm run ci
```

Optional live smoke test against local Cherry Studio:

```sh
CHERRY_API_KEY=... npm run smoke:live
```

The live smoke test does not create Anytype objects. It checks `/v1/models` and MCP initialization only.

## Release To GitHub

1. Confirm checks pass:

   ```sh
   npm run ci
   ```

2. Confirm no secrets are present:

   ```sh
   npm run scan:secrets
   ```

3. Build a release zip:

   ```sh
   npm run pack:extension
   ```

4. Initialize and push:

   ```sh
   git init
   git add .
   git commit -m "Initial Anytype Paper Clipper"
   git branch -M main
   git remote add origin git@github.com:<owner>/anytype-paper-clipper.git
   git push -u origin main
   ```

5. Create a GitHub Release and upload `dist/anytype-paper-clipper-v0.1.0.zip`.
6. Add repository topics: `chrome-extension`, `anytype`, `cherry-studio`, `mcp`, `paper`.

## Privacy

This extension has no analytics, telemetry, or third-party backend. It sends extracted page/PDF text only to the configured local Cherry Studio API server. Cherry Studio may forward that content to the selected model provider depending on your Cherry Studio model configuration.
