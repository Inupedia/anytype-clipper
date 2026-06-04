# Changelog

## 0.1.0

- Added Chrome MV3 extension for clipping webpages and directly accessible PDFs.
- Added Cherry Studio OpenAI-compatible model call.
- Added Anytype MCP object creation for the existing `Paper` type and paper-reading template.
- Added local Readability and PDF.js vendors.
- Added unit tests, manifest validation, and optional live smoke tests.
- Added visible save progress and per-step timeouts.
- Reduced default model input budget to keep Cherry Studio calls responsive on long webpages and PDFs.
- Changed save flow to start an extension background job that uses Cherry Studio's normal model proxy and Anytype MCP, avoiding Cherry Agent sessions.
- Added persisted latest-job status in the popup so users can see whether the background Paper creation is running, completed, or failed.
- Added options-page discovery for Cherry MCP servers and Anytype spaces, types, and templates instead of relying on hard-coded local IDs.
- Fixed Anytype template writes by updating the created object markdown after template creation, so generated notes replace template placeholders.
- Tightened the Paper prompt to preserve source uncertainty and avoid invented authors, institutions, metrics, and conclusions.
- Fixed Anytype object id detection for MCP responses that return the created object under `object.id`.
- Redesigned popup and options UI with local GSAP-powered motion for entry, progress, discovery, and status feedback.
- Stopped passing `template_id` to Anytype object creation; the selected template is now used only as LLM writing guidance to avoid duplicated template text.
- Increased long-running model/PDF/MCP timeouts and simplified the popup save flow to submit a background job without showing step-by-step progress.
