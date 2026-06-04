export const DEFAULT_SETTINGS = {
  cherryBaseUrl: "http://127.0.0.1:23333",
  apiKey: "",
  model: "silicon:Qwen/Qwen3.5-397B-A17B",
  handoffAgentId: "cherry-claw-default",
  mcpServerId: "fp8q__QS_5DaKQXQ-YcAU",
  spaceId: "bafyreietu7ymgdzujweho4d2bfpsbr6pzf252gtbmsvibkecr7sw5hf3ae.17m77tggi2rxs",
  spaceName: "Personal Note Taking",
  typeKey: "paper",
  typeId: "bafyreicjikrbpmposjjdvj4zrna46vgml6abpdobiuo7fiwudxothsqg2u",
  templateId: "bafyreifrmh3n6mkfgwax2oak47k6bkri3d2dzz236effi33cb7xgzvmin4",
  templateName: "📄 论文速读笔记"
};

export const MAX_MODEL_CHARS = 8000;
export const MCP_PROTOCOL_VERSION = "2024-11-05";

export function buildPaperPrompt(source) {
  const text = sampleSourceText(source.text || "", MAX_MODEL_CHARS);
  const metadata = JSON.stringify(source.metadata || {}, null, 2).slice(0, 12000);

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
- If this is not an academic paper, still produce a useful research-note style summary.
- markdown_body should be Chinese, concise, and structured for quick paper reading.
- Do not include reasoning, analysis, comments, or Markdown fences outside the JSON object.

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

export function buildCherryHandoffPrompt(settings, source) {
  const text = sampleSourceText(source.text || "", MAX_MODEL_CHARS);
  const metadata = JSON.stringify(source.metadata || {}, null, 2).slice(0, 10000);

  return `请在后台把下面资料整理成 Anytype Paper 对象。

你必须完成这些动作：
1. 阅读 Source Metadata 和 Source Text。
2. 提取论文/资料信息：title、authors、publication、publication_date、paper_url、abstract、keywords。
3. 生成中文论文速读笔记正文，结构尽量匹配“论文速读笔记”模板。
4. 使用 Anytype MCP 工具创建对象，不要只回复我文本。
   - 首选工具：mcp__anytype__apiCreateObject（API-create-object）。
   - 如需确认上下文，可使用 mcp__anytype__apiListSpaces / mcp__anytype__apiListTypes / mcp__anytype__apiListTemplates。

Anytype 写入要求：
- space_id: ${settings.spaceId}
- type_key: ${settings.typeKey || "paper"}
- template_id: ${settings.templateId}
- name: 使用提取出的论文标题；没有标题时使用 Source Title。
- properties:
  - authors: text
  - publication: text
  - publication_date: date，必须是 ISO 8601；不知道就不要写这个属性
  - paper_url: url，优先使用 canonical/source URL
  - abstract: text
- body: 中文 Markdown，包含：一句话概括、研究背景、现有方法问题、作者方法、关键结论、可借鉴点、疑问。

重要约束：
- 不要编造作者、期刊、日期、DOI、结果。
- 如果资料不是论文，也按研究资料笔记处理。
- 完成 Anytype 创建后，在本 Cherry 会话里回复创建结果和 object id。

Source Title: ${source.title}
Source URL: ${source.url}
Source Kind: ${source.kind}
Source Byline: ${source.byline || ""}
Source Site: ${source.siteName || ""}
Source Excerpt: ${source.excerpt || ""}

Source Metadata:
${metadata}

Source Text (${text.length} sampled chars from ${String(source.text || "").length} chars):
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
    "\n\n[... content truncated by Anytype Paper Clipper ...]\n\n",
    normalized.slice(middleStart, middleStart + middleSize),
    "\n\n[... content truncated by Anytype Paper Clipper ...]\n\n",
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
    template_id: settings.templateId,
    name: paper.title,
    body: composeAnytypeBody(paper, source, capturedAt),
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
