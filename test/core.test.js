import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_SETTINGS,
  MAX_MODEL_CHARS,
  buildAnytypeCreateArgs,
  buildCherryHandoffPrompt,
  buildPaperPrompt,
  cleanText,
  isUnsupportedUrl,
  looksLikePdf,
  normalizeIsoDate,
  normalizePaper,
  parseErrorMessage,
  parseMcpResponseText,
  parseStrictJson,
  sampleSourceText,
  serializeError,
  summarizeSource,
  trimSlash,
  unwrapMcpToolJson
} from "../core.js";

const source = {
  kind: "webpage",
  title: "Source Title",
  url: "https://example.com/paper",
  byline: "Ada Lovelace",
  siteName: "Example Journal",
  excerpt: "A short source excerpt.",
  text: "This is source text. ".repeat(100),
  metadata: {
    canonical: "https://example.com/canonical",
    citation_title: "Citation Title"
  }
};

test("parseStrictJson accepts fenced or prefixed model JSON", () => {
  const parsed = parseStrictJson("```json\n{\"title\":\"A\",\"keywords\":[\"x\"]}\n```");
  assert.equal(parsed.title, "A");
  assert.deepEqual(parsed.keywords, ["x"]);
});

test("parseStrictJson reports invalid model output with stable code", () => {
  assert.throws(
    () => parseStrictJson("not json"),
    (error) => error.code === "MODEL_INVALID_JSON" && /did not return JSON/.test(error.message)
  );
});

test("normalizePaper falls back to source metadata and normalizes dates", () => {
  const paper = normalizePaper(
    {
      title: "  Model Paper  ",
      authors: ["Ada", "Alan"],
      publication: "Conf",
      publication_date: "2026-06-03",
      abstract: "  Abstract\n\ntext  ",
      keywords: "llm，notes; mcp",
      markdown_body: ""
    },
    source
  );

  assert.equal(paper.title, "Model Paper");
  assert.equal(paper.authors, "Ada, Alan");
  assert.equal(paper.paper_url, "https://example.com/canonical");
  assert.match(paper.publication_date, /^2026-06-03T/);
  assert.deepEqual(paper.keywords, ["llm", "notes", "mcp"]);
  assert.match(paper.markdown_body, /^# Model Paper/);
});

test("buildAnytypeCreateArgs maps Paper fields to Anytype property payload", () => {
  const paper = normalizePaper(
    {
      title: "Paper",
      authors: "Ada",
      publication: "Journal",
      publication_date: "2026-06-03T00:00:00.000Z",
      paper_url: "https://example.com/paper",
      abstract: "Abstract",
      keywords: ["agent", "mcp"],
      markdown_body: "## Note\nBody"
    },
    source
  );

  const args = buildAnytypeCreateArgs(DEFAULT_SETTINGS, paper, source, "2026-06-04T06:00:00.000Z");
  assert.equal(args.space_id, DEFAULT_SETTINGS.spaceId);
  assert.equal(args.type_key, "paper");
  assert.equal(args.template_id, DEFAULT_SETTINGS.templateId);
  assert.equal(args.name, "Paper");
  assert.deepEqual(args.icon, { format: "emoji", emoji: "📄" });
  assert.deepEqual(args.properties.find((item) => item.key === "paper_url"), {
    key: "paper_url",
    url: "https://example.com/paper"
  });
  assert.match(args.body, /## Clipper Metadata/);
  assert.match(args.body, /Keywords: agent, mcp/);
});

test("buildCherryHandoffPrompt contains Cherry background task instructions and Anytype ids", () => {
  const prompt = buildCherryHandoffPrompt(DEFAULT_SETTINGS, source);
  assert.match(prompt, /请在后台/);
  assert.match(prompt, new RegExp(DEFAULT_SETTINGS.spaceId));
  assert.match(prompt, new RegExp(DEFAULT_SETTINGS.templateId));
  assert.match(prompt, /mcp__anytype__apiCreateObject/);
  assert.match(prompt, /Source Text/);
});

test("parseMcpResponseText handles event-stream data payloads", () => {
  const parsed = parseMcpResponseText('event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}\n');
  assert.equal(parsed.result.ok, true);
});

test("unwrapMcpToolJson parses Anytype tool text content", () => {
  const unwrapped = unwrapMcpToolJson({
    content: [
      {
        type: "text",
        text: "{\"id\":\"object-1\",\"name\":\"Paper\"}"
      }
    ]
  });
  assert.deepEqual(unwrapped, { id: "object-1", name: "Paper" });
});

test("URL helpers distinguish unsupported pages and PDFs", () => {
  assert.equal(isUnsupportedUrl("chrome://extensions"), true);
  assert.equal(isUnsupportedUrl("https://example.com"), false);
  assert.equal(looksLikePdf("https://example.com/paper.pdf?download=1"), true);
  assert.equal(looksLikePdf("https://example.com/paper"), false);
});

test("prompt truncates long source text", () => {
  const prompt = buildPaperPrompt({ ...source, text: "x".repeat(MAX_MODEL_CHARS + 1000) });
  assert.equal(prompt.includes("x".repeat(MAX_MODEL_CHARS + 1)), false);
  assert.match(prompt, /Output strict JSON/);
});

test("sampleSourceText keeps head middle and tail for long input", () => {
  const text = `${"A".repeat(100)}${"B".repeat(100)}${"C".repeat(100)}`;
  const sampled = sampleSourceText(text, 90);
  assert.ok(sampled.length > 90);
  assert.match(sampled, /^A+/);
  assert.match(sampled, /B+/);
  assert.match(sampled, /C+$/);
  assert.match(sampled, /content truncated/);
});

test("small utility functions keep stable behavior", () => {
  assert.equal(cleanText([" a ", "", "b"]), "a, b");
  assert.equal(trimSlash("http://127.0.0.1:23333///"), "http://127.0.0.1:23333");
  assert.equal(normalizeIsoDate("not a date"), "");
  assert.equal(parseErrorMessage("{\"error\":{\"message\":\"bad key\"}}"), "bad key");
  assert.deepEqual(summarizeSource(source), {
    kind: "webpage",
    title: "Source Title",
    url: "https://example.com/paper",
    length: source.text.length,
    excerpt: "A short source excerpt."
  });
  assert.deepEqual(serializeError(Object.assign(new Error("nope"), { code: "NOPE" })), {
    code: "NOPE",
    message: "nope"
  });
});
