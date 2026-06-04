import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_SETTINGS,
  normalizeOptionsSettings,
  resolveMaxModelChars,
  resolveTimeouts,
  MAX_MODEL_CHARS,
  buildAnytypeCreateArgs,
  buildAnytypeUpdateArgs,
  buildPaperPrompt,
  buildBatchPaperPrompt,
  buildCombinedBatchSource,
  estimateBatchModelInput,
  estimateTokensFromChars,
  sampleBatchSourceTexts,
  choosePreferred,
  cleanText,
  extractAnytypeObjectId,
  isUnsupportedUrl,
  looksLikePdf,
  normalizeClipQueue,
  findQueueDuplicate,
  canAddToClipQueue,
  MAX_CLIP_QUEUE,
  normalizeAnytypeItems,
  normalizeIsoDate,
  normalizeCherryModels,
  normalizeMcpServers,
  normalizePaper,
  parseErrorMessage,
  parseMcpResponseText,
  parseStrictJson,
  sampleSourceText,
  serializeError,
  buildSourcePreview,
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
  assert.equal(args.template_id, undefined);
  assert.equal(args.name, "Paper");
  assert.deepEqual(args.icon, { format: "emoji", emoji: "📄" });
  assert.deepEqual(args.properties.find((item) => item.key === "paper_url"), {
    key: "paper_url",
    url: "https://example.com/paper"
  });
  assert.match(args.body, /## Clipper Metadata/);
  assert.match(args.body, /Keywords: agent, mcp/);
});

test("buildAnytypeUpdateArgs overwrites template body with generated markdown", () => {
  const paper = normalizePaper(
    {
      title: "Paper",
      authors: "Ada",
      publication: "Journal",
      publication_date: "2026-06-03T00:00:00.000Z",
      paper_url: "https://example.com/paper",
      abstract: "Abstract",
      keywords: ["rag"],
      markdown_body: "# Paper\n\n## 1. 一句话概括\nBody"
    },
    source
  );

  const args = buildAnytypeUpdateArgs(DEFAULT_SETTINGS, "object-1", paper, source, "2026-06-04T06:00:00.000Z");
  assert.equal(args.object_id, "object-1");
  assert.equal(args.type_key, "paper");
  assert.equal(args.name, "Paper");
  assert.match(args.markdown, /## 1\. 一句话概括/);
  assert.match(args.markdown, /## Clipper Metadata/);
  assert.equal(args.template_id, undefined);
  assert.deepEqual(args.properties.find((item) => item.key === "abstract"), {
    key: "abstract",
    text: "Abstract"
  });
});

test("default settings use Cherry model proxy instead of Cherry agents", () => {
  assert.equal(DEFAULT_SETTINGS.model.startsWith("silicon:"), true);
  assert.equal(Object.hasOwn(DEFAULT_SETTINGS, "handoffAgentId"), false);
  assert.equal(DEFAULT_SETTINGS.mcpServerId, "");
  assert.equal(DEFAULT_SETTINGS.timeoutModelSec, 300);
  assert.equal(DEFAULT_SETTINGS.maxModelChars, 8000);
});

test("resolveTimeouts clamps seconds and converts to milliseconds", () => {
  const timeouts = resolveTimeouts({
    timeoutContentScriptSec: 3,
    timeoutPdfFetchSec: 999,
    timeoutModelSec: "120"
  });
  assert.equal(timeouts.contentScript, 5000);
  assert.equal(timeouts.pdfFetch, 300000);
  assert.equal(timeouts.model, 120000);
});

test("normalizeOptionsSettings persists clamped advanced values", () => {
  const normalized = normalizeOptionsSettings({
    cherryBaseUrl: "http://127.0.0.1:23333/",
    timeoutMcpSec: 9999,
    maxModelChars: 100
  });
  assert.equal(normalized.cherryBaseUrl, "http://127.0.0.1:23333");
  assert.equal(normalized.timeoutMcpSec, 600);
  assert.equal(normalized.maxModelChars, 2000);
  assert.equal(resolveMaxModelChars(normalized), 2000);
});

test("normalizeCherryModels maps OpenAI-style model list payloads", () => {
  const models = normalizeCherryModels({
    data: [
      { id: "silicon:Qwen/Qwen3", display_name: "Qwen 3" },
      { id: "openai:gpt-4o" }
    ]
  });
  assert.equal(models.length, 2);
  assert.equal(models[0].id, "openai:gpt-4o");
  assert.equal(models[1].name, "Qwen 3");
});

test("parseMcpResponseText handles event-stream data payloads", () => {
  const parsed = parseMcpResponseText('event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"ok":true}}\n');
  assert.equal(parsed.result.ok, true);
});

test("buildSourcePreview includes sampled text for the content modal", () => {
  const preview = buildSourcePreview({
    kind: "webpage",
    title: "Paper",
    url: "https://example.com",
    byline: "Ada",
    siteName: "Example",
    excerpt: "Short excerpt.",
    text: "alpha ".repeat(5000),
    length: 30000
  });
  assert.equal(preview.totalLength, 30000);
  assert.equal(preview.isTruncated, true);
  assert.match(preview.previewText, /content truncated by Anytype Clipper/);
  assert.equal(preview.byline, "Ada");
});

test("discovery helpers normalize Cherry MCP and Anytype list payloads", () => {
  const servers = normalizeMcpServers({
    success: true,
    data: {
      servers: {
        abc: {
          id: "abc",
          name: "anytype",
          type: "streamableHttp",
          url: "http://127.0.0.1/mcp"
        }
      }
    }
  });
  assert.deepEqual(servers, [
    {
      id: "abc",
      name: "anytype",
      type: "streamableHttp",
      url: "http://127.0.0.1/mcp"
    }
  ]);

  const items = normalizeAnytypeItems({
    data: [
      { id: "space-1", name: "Personal Note Taking" },
      { id: "type-1", key: "paper", name: "Paper", archived: false }
    ]
  });
  assert.equal(items[0].name, "Personal Note Taking");
  assert.equal(items[1].key, "paper");
  assert.equal(choosePreferred(items, "missing", (item) => item.key === "paper").id, "type-1");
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

test("extractAnytypeObjectId handles nested MCP object responses", () => {
  assert.equal(extractAnytypeObjectId({ id: "top" }), "top");
  assert.equal(extractAnytypeObjectId({ object: { id: "nested-object" } }), "nested-object");
  assert.equal(extractAnytypeObjectId({ data: { object: { id: "nested-data-object" } } }), "nested-data-object");
  assert.equal(extractAnytypeObjectId({ details: { id: "details" } }), "details");
  assert.equal(extractAnytypeObjectId(null), "");
});

test("URL helpers distinguish unsupported pages and PDFs", () => {
  assert.equal(isUnsupportedUrl("chrome://extensions"), true);
  assert.equal(isUnsupportedUrl("https://example.com"), false);
  assert.equal(looksLikePdf("https://example.com/paper.pdf?download=1"), true);
  assert.equal(looksLikePdf("https://example.com/paper"), false);
});

test("prompt truncates long source text", () => {
  const prompt = buildPaperPrompt({ ...source, text: "x".repeat(MAX_MODEL_CHARS + 1000) }, "模板参考：论文速读笔记");
  assert.equal(prompt.includes("x".repeat(MAX_MODEL_CHARS + 1)), false);
  assert.match(prompt, /Output strict JSON/);
  assert.match(prompt, /## 0\. 基本信息/);
  assert.match(prompt, /Do not invent institutions/);
  assert.match(prompt, /Template Reference/);
  assert.match(prompt, /Use the Template Reference only as writing structure guidance/);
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

test("batch input estimate and prompt cover multiple sources", () => {
  const lengths = [12000, 9000, 7000];
  const stats = estimateBatchModelInput(lengths, 8000);
  assert.equal(stats.pageCount, 3);
  assert.equal(stats.totalChars, 28000);
  assert.ok(stats.modelChars <= 8000);
  assert.ok(stats.estimatedTokens > 0);
  assert.equal(stats.truncated, true);

  const sources = lengths.map((length, index) => ({
    kind: "webpage",
    title: `Article ${index + 1}`,
    url: `https://example.com/${index + 1}`,
    text: "x".repeat(length),
    excerpt: "",
    byline: "",
    siteName: "Example",
    metadata: {}
  }));
  const sampled = sampleBatchSourceTexts(sources, 8000);
  assert.equal(sampled.length, 3);
  assert.ok(sampled.every((part) => part.sampledLength <= part.budget + 120));

  const prompt = buildBatchPaperPrompt(sampled, "");
  assert.match(prompt, /Collected sources:/);
  assert.match(prompt, /Source 1/);
  assert.match(prompt, /Source 3/);
  assert.match(prompt, /Synthesize them into ONE/);

  const combined = buildCombinedBatchSource(sources);
  assert.match(combined.title, /3/);
  assert.ok(combined.text.includes("Source 1"));
});

test("estimateTokensFromChars returns a positive integer", () => {
  assert.equal(estimateTokensFromChars(0), 1);
  assert.ok(estimateTokensFromChars(3200) >= 900);
});

test("clip queue helpers normalize, dedupe, and enforce limits", () => {
  const queue = normalizeClipQueue([
    { id: "q_1", url: "https://a.test/1" },
    { bad: true },
    { id: "q_2", url: "https://a.test/2" }
  ]);
  assert.equal(queue.length, 2);
  assert.equal(findQueueDuplicate(queue, "https://a.test/1")?.id, "q_1");

  const dup = canAddToClipQueue(queue, "https://a.test/2");
  assert.equal(dup.ok, false);
  assert.equal(dup.code, "QUEUE_DUPLICATE");

  const blocked = canAddToClipQueue(queue, "chrome://settings");
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, "UNSUPPORTED_URL");

  const fullQueue = Array.from({ length: MAX_CLIP_QUEUE }, (_, index) => ({
    id: `q_${index}`,
    url: `https://fill.test/${index}`
  }));
  const full = canAddToClipQueue(fullQueue, "https://new.test/x");
  assert.equal(full.ok, false);
  assert.equal(full.code, "QUEUE_FULL");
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
