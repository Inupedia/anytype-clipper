# Changelog

## 0.1.0

- Added Chrome MV3 extension for clipping webpages and directly accessible PDFs.
- Added Cherry Studio OpenAI-compatible model call.
- Added Anytype MCP object creation for the existing `Paper` type and paper-reading template.
- Added local Readability and PDF.js vendors.
- Added unit tests, manifest validation, and optional live smoke tests.
- Added visible save progress and per-step timeouts.
- Reduced default model input budget to keep Cherry Studio calls responsive on long webpages and PDFs.
- Changed save flow to hand off work to a Cherry Studio agent session instead of waiting in the popup for the full model/MCP write.
