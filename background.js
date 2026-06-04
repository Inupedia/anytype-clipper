import {
  DEFAULT_SETTINGS,
  MCP_PROTOCOL_VERSION,
  buildAnytypeCreateArgs,
  buildCherryHandoffPrompt,
  buildPaperPrompt,
  isUnsupportedUrl,
  looksLikePdf,
  normalizePaper,
  normalizeWhitespace,
  parseErrorMessage,
  parseMcpResponseText,
  parseStrictJson,
  sampleSourceText,
  serializeError,
  summarizeSource,
  trimSlash,
  typedError,
  unwrapMcpToolJson
} from "./core.js";

let mcpSessionId = null;

const TIMEOUTS = {
  contentScript: 15000,
  pdfFetch: 30000,
  pdfParse: 45000,
  model: 60000,
  mcp: 45000,
  cherrySession: 30000,
  cherryMessage: 600000
};

const noop = () => {};

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  const patch = {};
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    if (existing[key] === undefined || existing[key] === "") patch[key] = value;
  }
  if (Object.keys(patch).length) await chrome.storage.local.set(patch);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "SAVE_CURRENT_TAB") {
    saveCurrentTab(message.tabId)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: serializeError(error) }));
    return true;
  }

  if (message?.type === "PREVIEW_CURRENT_TAB") {
    previewCurrentTab(message.tabId)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: serializeError(error) }));
    return true;
  }

  return false;
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "paper-save") return;

  port.onMessage.addListener((message) => {
    if (message?.type !== "START_SAVE") return;

    const progress = (step, detail = "") => {
      try {
        port.postMessage({ type: "PROGRESS", step, detail, at: new Date().toISOString() });
      } catch (_) {
        // The popup may have been closed. The save operation can still finish.
      }
    };

    saveCurrentTab(message.tabId, progress)
      .then((result) => safePost(port, { type: "DONE", result }))
      .catch((error) => safePost(port, { type: "ERROR", error: serializeError(error) }));
  });
});

function safePost(port, message) {
  try {
    port.postMessage(message);
  } catch (_) {
    // The popup may have been closed before the long-running save completed.
  }
}

async function getSettings() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  return { ...DEFAULT_SETTINGS, ...stored };
}

async function previewCurrentTab(tabId) {
  const tab = await getTab(tabId);
  const source = await extractSource(tab);
  return summarizeSource(source);
}

async function saveCurrentTab(tabId, progress = noop) {
  progress("settings", "读取插件配置");
  const settings = await getSettings();
  if (!settings.apiKey) {
    throw typedError("API_KEY_MISSING", "Cherry Studio API Key is empty. Open the extension options and paste it first.");
  }

  progress("tab", "读取当前标签页");
  const tab = await getTab(tabId);

  progress("extract", looksLikePdf(tab.url || "") ? "正在解析 PDF" : "正在抽取网页正文");
  const source = await extractSource(tab);
  if (!source.text || source.text.length < 80) {
    throw typedError("EXTRACTION_EMPTY", "No readable text was extracted from the current page.");
  }
  progress("extract_done", `已抽取 ${source.text.length} 字`);

  progress("cherry_session", "正在创建 Cherry Studio 后台会话");
  const session = await createCherrySession(settings, source);

  progress("cherry_message", "正在启动 Cherry Studio 后台处理");
  const task = startCherrySessionMessage(settings, session.id, buildCherryHandoffPrompt(settings, source));
  progress("done", "已把任务交给 Cherry Studio，会话将继续后台处理");

  return {
    handoff: true,
    agentId: settings.handoffAgentId,
    sessionId: session.id,
    messageId: task.messageId,
    name: session.name || source.title,
    source: summarizeSource(source)
  };
}

async function getTab(tabId) {
  if (tabId) return chrome.tabs.get(tabId);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw typedError("NO_ACTIVE_TAB", "No active tab found.");
  return tab;
}

async function extractSource(tab) {
  const url = tab.url || "";
  if (isUnsupportedUrl(url)) {
    throw typedError("UNSUPPORTED_URL", "Chrome internal pages cannot be clipped.");
  }

  if (looksLikePdf(url)) {
    return extractPdfFromUrl(url, tab.title || url);
  }

  try {
    const response = await withTimeout(
      chrome.tabs.sendMessage(tab.id, { type: "EXTRACT_CURRENT_PAGE" }),
      TIMEOUTS.contentScript,
      "PAGE_EXTRACTION_TIMEOUT",
      "Reading the current page timed out."
    );
    if (response?.ok && response.source) return response.source;
    throw new Error(response?.error || "Content script did not return page content.");
  } catch (error) {
    throw typedError(
      "PAGE_EXTRACTION_FAILED",
      `Failed to read this page. Reload it and try again. Detail: ${error.message || error}`
    );
  }
}

async function extractPdfFromUrl(url, fallbackTitle) {
  let pdfjs;
  try {
    pdfjs = await import(chrome.runtime.getURL("vendor/pdf.mjs"));
  } catch (error) {
    throw typedError("PDFJS_MISSING", `PDF support is not installed correctly: ${error.message || error}`);
  }

  try {
    pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("vendor/pdf.worker.mjs");
    const response = await fetchWithTimeout(url, {}, TIMEOUTS.pdfFetch, "PDF_FETCH_TIMEOUT", "Fetching the PDF timed out.");
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = await response.arrayBuffer();
    const loadingTask = pdfjs.getDocument({ data });
    const pdf = await withTimeout(
      loadingTask.promise,
      TIMEOUTS.pdfParse,
      "PDF_PARSE_TIMEOUT",
      "Parsing the PDF timed out."
    );
    const parts = [];

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const text = content.items.map((item) => item.str || "").join(" ");
      parts.push(`## Page ${pageNumber}\n${normalizeWhitespace(text)}`);
    }

    const title = pdf._pdfInfo?.info?.Title || fallbackTitle || url;
    const text = normalizeWhitespace(parts.join("\n\n"));
    return {
      kind: "pdf",
      title,
      url,
      byline: "",
      siteName: new URL(url).hostname,
      excerpt: "",
      text,
      length: text.length,
      metadata: {
        documentTitle: title,
        canonical: url
      }
    };
  } catch (error) {
    throw typedError("PDF_EXTRACTION_FAILED", `This PDF could not be read by the extension: ${error.message || error}`);
  }
}

async function generatePaper(settings, source, progress = noop) {
  const sampledText = sampleSourceText(source.text || "");
  progress("model_prepare", `发送给模型 ${sampledText.length} / ${source.text.length} 字`);
  const prompt = buildPaperPrompt(source);
  const response = await fetchWithTimeout(`${trimSlash(settings.cherryBaseUrl)}/v1/chat/completions`, {
    method: "POST",
    headers: jsonHeaders(settings),
    body: JSON.stringify({
      model: settings.model,
      messages: [
        {
          role: "system",
          content: "You extract academic-paper notes. Return only strict JSON. Do not include reasoning, Markdown fences, or commentary."
        },
        {
          role: "user",
          content: prompt
        }
      ],
      temperature: 0.2,
      max_tokens: 1500
    })
  }, TIMEOUTS.model, "MODEL_TIMEOUT", "Cherry Studio model request timed out.");

  const json = await readJsonResponse(response, "MODEL_REQUEST_FAILED");
  const content = json?.choices?.[0]?.message?.content;
  if (!content) throw typedError("MODEL_EMPTY_RESPONSE", "The model returned no content.");

  progress("parse_model", "正在解析模型返回的 JSON");
  const parsed = parseStrictJson(content);
  return normalizePaper(parsed, source);
}

async function createCherrySession(settings, source) {
  const payload = {
    name: `Paper: ${String(source.title || "Untitled").slice(0, 80)}`,
    model: settings.model,
    accessible_paths: [],
    instructions: [
      "你是 Anytype Paper Clipper 后台处理 agent。",
      "用户会提交网页或 PDF 抽取内容。",
      "你的任务是整理资料，并用 Anytype MCP 创建 Paper 对象。",
      "必须优先使用 mcp__anytype__apiCreateObject；必要时可先用 list/search 工具确认 space/type/template。",
      "写入完成后，在会话中回复创建结果和 object id。"
    ].join("\n"),
    mcps: [settings.mcpServerId],
    configuration: {
      permission_mode: "bypassPermissions",
      max_turns: 20
    }
  };

  const response = await fetchWithTimeout(`${trimSlash(settings.cherryBaseUrl)}/v1/agents/${encodeURIComponent(settings.handoffAgentId)}/sessions`, {
    method: "POST",
    headers: jsonHeaders(settings),
    body: JSON.stringify(payload)
  }, TIMEOUTS.cherrySession, "CHERRY_SESSION_TIMEOUT", "Creating the Cherry Studio session timed out.");

  return readJsonResponse(response, "CHERRY_SESSION_FAILED");
}

async function createCherrySessionMessage(settings, sessionId, content) {
  const response = await fetchWithTimeout(
    `${trimSlash(settings.cherryBaseUrl)}/v1/agents/${encodeURIComponent(settings.handoffAgentId)}/sessions/${encodeURIComponent(sessionId)}/messages`,
    {
      method: "POST",
      keepalive: true,
      headers: jsonHeaders(settings),
      body: JSON.stringify({ content })
    },
    TIMEOUTS.cherryMessage,
    "CHERRY_MESSAGE_TIMEOUT",
    "Submitting the task to Cherry Studio timed out."
  );

  return readJsonResponse(response, "CHERRY_MESSAGE_FAILED");
}

function startCherrySessionMessage(settings, sessionId, content) {
  const messageId = `clipper_${Date.now()}`;
  createCherrySessionMessage(settings, sessionId, content)
    .then((message) => {
      console.info("Anytype Paper Clipper Cherry task accepted", {
        sessionId,
        messageId: message.id
      });
    })
    .catch((error) => {
      console.error("Anytype Paper Clipper Cherry task failed", {
        sessionId,
        code: error?.code,
        message: error?.message || String(error)
      });
    });

  return { messageId };
}

async function createAnytypePaper(settings, paper, source, progress = noop) {
  const args = buildAnytypeCreateArgs(settings, paper, source);
  const result = await callMcpTool(settings, "API-create-object", args, true, progress);
  return unwrapMcpToolJson(result);
}

async function callMcpTool(settings, name, argumentsObject, retry = true, progress = noop) {
  if (!mcpSessionId) await initializeMcp(settings, progress);
  progress("mcp_tool", `正在调用 MCP 工具：${name}`);
  const response = await mcpPost(settings, {
    jsonrpc: "2.0",
    id: Date.now(),
    method: "tools/call",
    params: {
      name,
      arguments: argumentsObject
    }
  });

  if (!response.ok && retry && (response.status === 400 || response.status === 404)) {
    mcpSessionId = null;
    progress("mcp_retry", "MCP session 失效，正在重新初始化");
    return callMcpTool(settings, name, argumentsObject, false, progress);
  }

  const json = await readMcpResponse(response, "MCP_TOOL_FAILED");
  if (json.error) {
    if (retry && /not initialized|session/i.test(json.error.message || "")) {
      mcpSessionId = null;
      progress("mcp_retry", "MCP session 失效，正在重新初始化");
      return callMcpTool(settings, name, argumentsObject, false, progress);
    }
    throw typedError("MCP_TOOL_FAILED", json.error.message || `MCP tool ${name} failed.`);
  }
  return json.result;
}

async function initializeMcp(settings, progress = noop) {
  progress("mcp_init", "正在初始化 Anytype MCP session");
  const response = await mcpPost(settings, {
    jsonrpc: "2.0",
    id: 0,
    method: "initialize",
    params: {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: {
        name: "anytype-paper-clipper",
        version: "0.1.0"
      }
    }
  }, false);

  const sessionId = response.headers.get("mcp-session-id");
  const json = await readMcpResponse(response, "MCP_INITIALIZE_FAILED");
  if (json.error) throw typedError("MCP_INITIALIZE_FAILED", json.error.message || "MCP initialize failed.");
  if (!sessionId) throw typedError("MCP_INITIALIZE_FAILED", "Cherry Studio did not return an mcp-session-id header.");
  mcpSessionId = sessionId;
}

async function mcpPost(settings, body, includeSession = true) {
  const headers = {
    ...jsonHeaders(settings),
    Accept: "application/json, text/event-stream"
  };
  if (includeSession && mcpSessionId) headers["mcp-session-id"] = mcpSessionId;

  return fetchWithTimeout(`${trimSlash(settings.cherryBaseUrl)}/v1/mcps/${settings.mcpServerId}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify(body)
  }, TIMEOUTS.mcp, "MCP_TIMEOUT", "Cherry Studio MCP request timed out.");
}

async function readMcpResponse(response, code) {
  const text = await response.text();
  if (!response.ok) {
    throw typedError(code, parseErrorMessage(text) || `HTTP ${response.status}`);
  }

  try {
    return parseMcpResponseText(text);
  } catch (error) {
    throw typedError(code, `Invalid MCP response: ${error.message}`);
  }
}

async function readJsonResponse(response, code) {
  const text = await response.text();
  if (!response.ok) {
    throw typedError(code, parseErrorMessage(text) || `HTTP ${response.status}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw typedError(code, `Invalid JSON response: ${error.message}`);
  }
}

function jsonHeaders(settings) {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${settings.apiKey}`
  };
}

async function fetchWithTimeout(url, options, timeoutMs, code, message) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error?.name === "AbortError") {
      throw typedError(code, `${message} (${Math.round(timeoutMs / 1000)}s)`);
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function withTimeout(promise, timeoutMs, code, message) {
  let timeoutId;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => reject(typedError(code, `${message} (${Math.round(timeoutMs / 1000)}s)`)), timeoutMs);
      })
    ]);
  } finally {
    clearTimeout(timeoutId);
  }
}
