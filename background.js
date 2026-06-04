import {
  DEFAULT_SETTINGS,
  MCP_PROTOCOL_VERSION,
  buildAnytypeCreateArgs,
  buildPaperPrompt,
  isUnsupportedUrl,
  looksLikePdf,
  normalizePaper,
  normalizeWhitespace,
  parseErrorMessage,
  parseMcpResponseText,
  parseStrictJson,
  serializeError,
  summarizeSource,
  trimSlash,
  typedError,
  unwrapMcpToolJson
} from "./core.js";

let mcpSessionId = null;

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

async function getSettings() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  return { ...DEFAULT_SETTINGS, ...stored };
}

async function previewCurrentTab(tabId) {
  const tab = await getTab(tabId);
  const source = await extractSource(tab);
  return summarizeSource(source);
}

async function saveCurrentTab(tabId) {
  const settings = await getSettings();
  if (!settings.apiKey) {
    throw typedError("API_KEY_MISSING", "Cherry Studio API Key is empty. Open the extension options and paste it first.");
  }

  const tab = await getTab(tabId);
  const source = await extractSource(tab);
  if (!source.text || source.text.length < 80) {
    throw typedError("EXTRACTION_EMPTY", "No readable text was extracted from the current page.");
  }

  const paper = await generatePaper(settings, source);
  const created = await createAnytypePaper(settings, paper, source);

  return {
    objectId: created.id || created.object_id || created.object?.id || "",
    name: created.name || paper.title,
    paper,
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
    const response = await chrome.tabs.sendMessage(tab.id, { type: "EXTRACT_CURRENT_PAGE" });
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
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = await response.arrayBuffer();
    const loadingTask = pdfjs.getDocument({ data });
    const pdf = await loadingTask.promise;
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

async function generatePaper(settings, source) {
  const prompt = buildPaperPrompt(source);
  const response = await fetch(`${trimSlash(settings.cherryBaseUrl)}/v1/chat/completions`, {
    method: "POST",
    headers: jsonHeaders(settings),
    body: JSON.stringify({
      model: settings.model,
      messages: [
        {
          role: "system",
          content: "You extract academic-paper notes. Return only strict JSON. No Markdown fence, no commentary."
        },
        {
          role: "user",
          content: prompt
        }
      ],
      temperature: 0.2,
      max_tokens: 4000
    })
  });

  const json = await readJsonResponse(response, "MODEL_REQUEST_FAILED");
  const content = json?.choices?.[0]?.message?.content;
  if (!content) throw typedError("MODEL_EMPTY_RESPONSE", "The model returned no content.");

  const parsed = parseStrictJson(content);
  return normalizePaper(parsed, source);
}

async function createAnytypePaper(settings, paper, source) {
  const args = buildAnytypeCreateArgs(settings, paper, source);
  const result = await callMcpTool(settings, "API-create-object", args);
  return unwrapMcpToolJson(result);
}

async function callMcpTool(settings, name, argumentsObject, retry = true) {
  if (!mcpSessionId) await initializeMcp(settings);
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
    return callMcpTool(settings, name, argumentsObject, false);
  }

  const json = await readMcpResponse(response, "MCP_TOOL_FAILED");
  if (json.error) {
    if (retry && /not initialized|session/i.test(json.error.message || "")) {
      mcpSessionId = null;
      return callMcpTool(settings, name, argumentsObject, false);
    }
    throw typedError("MCP_TOOL_FAILED", json.error.message || `MCP tool ${name} failed.`);
  }
  return json.result;
}

async function initializeMcp(settings) {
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

  return fetch(`${trimSlash(settings.cherryBaseUrl)}/v1/mcps/${settings.mcpServerId}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify(body)
  });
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
