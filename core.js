export const DEFAULT_SETTINGS = {
  cherryBaseUrl: "http://127.0.0.1:23333",
  apiKey: "",
  model: "silicon:Qwen/Qwen3.5-397B-A17B",
  mcpServerId: "",
  spaceId: "",
  spaceName: "",
  typeKey: "",
  typeId: "",
  typeName: "",
  templateId: "",
  templateName: "",
  timeoutContentScriptSec: 20,
  timeoutPdfFetchSec: 60,
  timeoutPdfParseSec: 120,
  timeoutModelSec: 300,
  timeoutMcpSec: 120,
  maxModelChars: 8000,
  uiLocale: "auto"
};

export const CHERRY_SETTING_KEYS = ["cherryBaseUrl", "apiKey", "model"];

export const ADVANCED_SETTING_KEYS = [
  "timeoutContentScriptSec",
  "timeoutPdfFetchSec",
  "timeoutPdfParseSec",
  "timeoutModelSec",
  "timeoutMcpSec",
  "maxModelChars"
];

export const OPTIONS_SETTING_KEYS = [...CHERRY_SETTING_KEYS, ...ADVANCED_SETTING_KEYS, "uiLocale"];

export function resolveUiLocale(value) {
  if (value === "en" || value === "zh") return value;
  return "auto";
}

export const LAST_TARGET_STORAGE_KEY = "clipperLastTarget";

export const MAX_MODEL_CHARS = 8000;
export const PREVIEW_MODAL_CHARS = MAX_MODEL_CHARS;
export const MCP_PROTOCOL_VERSION = "2024-11-05";

export function clampInt(value, min, max, fallback) {
  const parsed = Number.parseInt(String(value ?? "").trim(), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function resolveTimeouts(settings = {}) {
  return {
    contentScript: clampInt(settings.timeoutContentScriptSec, 5, 120, DEFAULT_SETTINGS.timeoutContentScriptSec) * 1000,
    pdfFetch: clampInt(settings.timeoutPdfFetchSec, 10, 300, DEFAULT_SETTINGS.timeoutPdfFetchSec) * 1000,
    pdfParse: clampInt(settings.timeoutPdfParseSec, 30, 600, DEFAULT_SETTINGS.timeoutPdfParseSec) * 1000,
    model: clampInt(settings.timeoutModelSec, 30, 900, DEFAULT_SETTINGS.timeoutModelSec) * 1000,
    mcp: clampInt(settings.timeoutMcpSec, 10, 600, DEFAULT_SETTINGS.timeoutMcpSec) * 1000
  };
}

export function resolveMaxModelChars(settings = {}) {
  return clampInt(settings.maxModelChars, 2000, 32000, DEFAULT_SETTINGS.maxModelChars);
}

export function normalizeOptionsSettings(raw = {}) {
  const normalized = { ...raw };
  for (const key of OPTIONS_SETTING_KEYS) {
    if (key === "cherryBaseUrl") {
      normalized.cherryBaseUrl = trimSlash(String(raw.cherryBaseUrl ?? DEFAULT_SETTINGS.cherryBaseUrl));
      continue;
    }
    if (key === "uiLocale") {
      normalized.uiLocale = resolveUiLocale(raw.uiLocale);
      continue;
    }
    if (key === "apiKey" || key === "model") {
      normalized[key] = String(raw[key] ?? DEFAULT_SETTINGS[key] ?? "").trim();
      continue;
    }
    if (key === "maxModelChars") {
      normalized.maxModelChars = resolveMaxModelChars(raw);
      continue;
    }
    if (key.startsWith("timeout")) {
      const timeouts = resolveTimeouts(raw);
      const map = {
        timeoutContentScriptSec: timeouts.contentScript / 1000,
        timeoutPdfFetchSec: timeouts.pdfFetch / 1000,
        timeoutPdfParseSec: timeouts.pdfParse / 1000,
        timeoutModelSec: timeouts.model / 1000,
        timeoutMcpSec: timeouts.mcp / 1000
      };
      normalized[key] = map[key];
    }
  }
  return normalized;
}

export function buildPaperPrompt(source, templateReference = "", maxChars = MAX_MODEL_CHARS) {
  const text = sampleSourceText(source.text || "", maxChars);
  const metadata = JSON.stringify(source.metadata || {}, null, 2).slice(0, 12000);
  const template = cleanText(templateReference).slice(0, 6000);

  return `Convert the current source into an Anytype Paper note.

Output strict JSON with exactly these keys:
{
  "title": "paper title",
  "authors": "authors as plain text",
  "publication": "journal/conference/site",
  "publication_date": "ISO 8601 date if known, otherwise empty string",
  "paper_url": "canonical URL",
  "abstract": "abstract or concise summary",
  "keywords": ["keyword"],
  "markdown_body": "Markdown body matching a paper reading note"
}

Rules:
- Prefer factual metadata from citation fields.
- Do not invent authors, publication venue, publication date, DOI, or results.
- Do not invent institutions, teams, metrics, datasets, conclusions, or paper claims that are not present in the source text.
- If the source is a blog/article about a paper, distinguish article author from paper authors. Use only explicit paper authors when present; otherwise use the article byline and make the publication the source site.
- If a field is not explicit in the source, use an empty string for that JSON field and write "未明确" inside markdown_body.
- If this is not an academic paper, still produce a useful research-note style summary.
- markdown_body must be Chinese and must fill this exact reading-note structure:
  # {title}
  ## 0. 基本信息
  | 项目 | 内容 |
  | --- | --- |
  | 论文标题 | ... |
  | 论文链接 | ... |
  | 代码 / 数据 | ... |
  | 作者 / 单位 | ... |
  | 发表时间 | ... |
  | 关键词 | ... |
  ## 1. 一句话概括
  ...
  ## 2. 研究背景
  ### 2.1 为什么研究这个问题？
  ...
  ### 2.2 这个问题的难点是什么？
  ...
  ## 3. 现有方法的问题
  | 问题 | 简单说明 |
  | --- | --- |
  | 问题 1 | ... |
  | 问题 2 | ... |
  | 问题 3 | ... |
  ## 4. 作者的方法
  ### 4.1 方法名称
  ...
  ### 4.2 核心思路
  ...
  ## 5. 关键结论
  ...
  ## 6. 可借鉴点
  ...
  ## 7. 我的疑问
  ...
- Do not include reasoning, analysis, comments, or Markdown fences outside the JSON object.
- Do not leave template placeholders such as 【问题】, 问题 1, 待补充 unless the source truly does not provide the information; use "未明确" instead.
${template ? "- Use the Template Reference only as writing structure guidance. Do not copy placeholder text from it.\n" : ""}
${template ? `Template Reference:\n${template}\n` : ""}

Source:
Title: ${source.title}
URL: ${source.url}
Byline: ${source.byline || ""}
Site: ${source.siteName || ""}
Excerpt: ${source.excerpt || ""}
Metadata:
${metadata}

Text:
${text}`;
}

export function sampleSourceText(text, maxChars = MAX_MODEL_CHARS) {
  const normalized = normalizeWhitespace(text);
  if (normalized.length <= maxChars) return normalized;

  const headSize = Math.floor(maxChars * 0.55);
  const middleSize = Math.floor(maxChars * 0.2);
  const tailSize = maxChars - headSize - middleSize;
  const middleStart = Math.max(0, Math.floor(normalized.length / 2 - middleSize / 2));

  return [
    normalized.slice(0, headSize),
    "\n\n[... content truncated by Anytype Clipper ...]\n\n",
    normalized.slice(middleStart, middleStart + middleSize),
    "\n\n[... content truncated by Anytype Clipper ...]\n\n",
    normalized.slice(-tailSize)
  ].join("");
}

export function parseStrictJson(content) {
  const trimmed = String(content || "").trim();
  try {
    return JSON.parse(trimmed);
  } catch (_) {
    const match = trimmed.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return JSON.parse(match[0]);
      } catch (error) {
        throw typedError("MODEL_INVALID_JSON", `The model returned invalid JSON: ${error.message}`);
      }
    }
    throw typedError("MODEL_INVALID_JSON", "The model did not return JSON.");
  }
}

export function normalizePaper(raw, source) {
  const title = cleanText(raw.title) || source.title || "Untitled Paper";
  const keywords = Array.isArray(raw.keywords)
    ? raw.keywords.map(cleanText).filter(Boolean)
    : String(raw.keywords || "").split(/[,，;；]/).map(cleanText).filter(Boolean);

  return {
    title,
    authors: cleanText(raw.authors),
    publication: cleanText(raw.publication),
    publication_date: normalizeIsoDate(raw.publication_date),
    paper_url: cleanText(raw.paper_url) || source.metadata?.canonical || source.url,
    abstract: cleanText(raw.abstract),
    keywords,
    markdown_body: String(raw.markdown_body || "").trim() || fallbackMarkdown(title, source)
  };
}

export function buildAnytypeCreateArgs(settings, paper, source, capturedAt = new Date().toISOString()) {
  const properties = [
    prop("authors", "text", paper.authors),
    prop("publication", "text", paper.publication),
    prop("publication_date", "date", paper.publication_date),
    prop("paper_url", "url", paper.paper_url),
    prop("abstract", "text", paper.abstract)
  ].filter(Boolean);

  return {
    space_id: settings.spaceId,
    type_key: settings.typeKey || "paper",
    name: paper.title,
    body: composeAnytypeBody(paper, source, capturedAt),
    icon: {
      format: "emoji",
      emoji: "📄"
    },
    properties
  };
}

export function buildAnytypeUpdateArgs(settings, objectId, paper, source, capturedAt = new Date().toISOString()) {
  const properties = [
    prop("authors", "text", paper.authors),
    prop("publication", "text", paper.publication),
    prop("publication_date", "date", paper.publication_date),
    prop("paper_url", "url", paper.paper_url),
    prop("abstract", "text", paper.abstract)
  ].filter(Boolean);

  return {
    space_id: settings.spaceId,
    object_id: objectId,
    type_key: settings.typeKey || "paper",
    name: paper.title,
    markdown: composeAnytypeBody(paper, source, capturedAt),
    icon: {
      format: "emoji",
      emoji: "📄"
    },
    properties
  };
}

export function composeAnytypeBody(paper, source, capturedAt = new Date().toISOString()) {
  const keywords = paper.keywords.length ? paper.keywords.join(", ") : "";
  return [
    paper.markdown_body,
    "",
    "---",
    "",
    "## Clipper Metadata",
    `- Source: ${paper.paper_url || source.url}`,
    `- Captured from: ${source.kind}`,
    keywords ? `- Keywords: ${keywords}` : "",
    `- Captured at: ${capturedAt}`
  ].filter(Boolean).join("\n");
}

export function parseMcpResponseText(text) {
  const dataLines = String(text || "")
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.replace(/^data:\s?/, ""));

  const payload = dataLines.length ? dataLines.join("\n") : text;
  return JSON.parse(payload);
}

export function unwrapMcpToolJson(result) {
  const text = result?.content?.find((item) => item.type === "text")?.text;
  if (!text) return result || {};
  try {
    return JSON.parse(text);
  } catch (_) {
    return { text };
  }
}

export function normalizeCherryModels(payload) {
  const raw = payload?.data || payload?.models || [];
  return (Array.isArray(raw) ? raw : [])
    .map((item) => {
      const id = cleanText(item.id || item.model || item.name);
      const label = cleanText(item.display_name || item.displayName || item.title || item.name) || id;
      return { id, name: label };
    })
    .filter((item) => item.id)
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
}

export function normalizeMcpServers(payload) {
  const servers = payload?.data?.servers || payload?.servers || payload?.data || [];
  const list = Array.isArray(servers) ? servers : Object.values(servers);
  return list
    .filter((server) => server?.id)
    .map((server) => ({
      id: cleanText(server.id),
      name: cleanText(server.name) || cleanText(server.id),
      type: cleanText(server.type),
      url: cleanText(server.url)
    }));
}

export function normalizeAnytypeItems(payload) {
  const raw = payload?.data || payload?.items || payload?.objects || [];
  return (Array.isArray(raw) ? raw : [])
    .filter((item) => item?.id || item?.key)
    .map((item) => ({
      id: cleanText(item.id),
      key: cleanText(item.key),
      name: cleanText(item.name) || cleanText(item.key) || cleanText(item.id),
      archived: Boolean(item.archived),
      type: item.type || null
    }));
}

export function choosePreferred(items, currentValue, matcher = () => false) {
  return items.find((item) => item.id === currentValue || item.key === currentValue)
    || items.find(matcher)
    || items[0]
    || null;
}

export function extractAnytypeObjectId(value) {
  if (!value || typeof value !== "object") return "";
  return cleanText(
    value.id
      || value.object_id
      || value.objectId
      || value.object?.id
      || value.data?.id
      || value.data?.object?.id
      || value.details?.id
      || value.result?.id
      || value.result?.object?.id
  );
}

export function parseErrorMessage(text) {
  try {
    const json = JSON.parse(text);
    return json?.error?.message || json?.message || "";
  } catch (_) {
    return String(text || "").slice(0, 500);
  }
}

export function summarizeSource(source) {
  return {
    kind: source.kind,
    title: source.title,
    url: source.url,
    length: source.length || source.text?.length || 0,
    excerpt: source.excerpt || ""
  };
}

export function buildSourcePreview(source, maxChars = PREVIEW_MODAL_CHARS) {
  const totalLength = source.length || source.text?.length || 0;
  const fullText = source.text || "";
  const previewText = sampleSourceText(fullText, maxChars);
  return {
    ...summarizeSource(source),
    byline: cleanText(source.byline),
    siteName: cleanText(source.siteName),
    excerpt: cleanText(source.excerpt),
    previewText,
    totalLength,
    previewLength: previewText.length,
    isTruncated: fullText.length > previewText.length
  };
}

export function isUnsupportedUrl(url) {
  return /^(chrome|edge|brave|about|devtools|chrome-extension):/i.test(String(url || ""));
}

export function looksLikePdf(url) {
  return /\.pdf(?:[?#].*)?$/i.test(String(url || ""));
}

export function trimSlash(value) {
  return String(value || "").replace(/\/+$/, "");
}

export function normalizeWhitespace(text) {
  return String(text || "")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function cleanText(value) {
  if (Array.isArray(value)) return value.map(cleanText).filter(Boolean).join(", ");
  return normalizeWhitespace(value || "");
}

export function normalizeIsoDate(value) {
  const raw = cleanText(value);
  if (!raw) return "";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString();
}

export function fallbackMarkdown(title, source) {
  return `# ${title}\n\n## 一句话概括\n待补充。\n\n## 来源摘要\n${source.excerpt || "待补充。"}\n`;
}

export function typedError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

export function serializeError(error) {
  return {
    code: error?.code || "UNKNOWN_ERROR",
    message: error?.message || String(error)
  };
}

function prop(key, field, value) {
  if (!value) return null;
  return { key, [field]: value };
}
