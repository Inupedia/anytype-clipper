import {
  DEFAULT_SETTINGS,
  MCP_PROTOCOL_VERSION,
  buildAnytypeCreateArgs,
  buildAnytypeUpdateArgs,
  buildPaperPrompt,
  choosePreferred,
  extractAnytypeObjectId,
  isUnsupportedUrl,
  looksLikePdf,
  normalizeAnytypeItems,
  normalizeMcpServers,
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
let mcpSessionServerId = "";
const JOBS_STORAGE_KEY = "clipperJobs";
const MAX_STORED_JOBS = 10;

const TIMEOUTS = {
  contentScript: 20000,
  pdfFetch: 60000,
  pdfParse: 120000,
  model: 300000,
  mcp: 120000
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

  if (message?.type === "DISCOVER_ANYTYPE_TARGETS") {
    discoverAnytypeTargets(message.settings || {})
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

async function getSettingsWith(overrides = {}) {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  return { ...DEFAULT_SETTINGS, ...stored, ...overrides };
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

  const job = await createJob(source, settings);
  progress("job_started", `已启动后台任务 ${job.id}`);

  try {
    const result = await runPaperJob(job.id, settings, source, progress);
    progress("done", `Anytype Paper 创建完成：${result.objectId || result.title || "unknown"}`);
    return { jobId: job.id, source: summarizeSource(source), ...result };
  } catch (error) {
    await updateJob(job.id, {
      status: "failed",
      step: "failed",
      detail: error?.message || String(error),
      error: serializeError(error),
      finishedAt: new Date().toISOString()
    });
    throw error;
  }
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
  const templateReference = await getTemplateReference(settings, progress);
  const prompt = buildPaperPrompt(source, templateReference);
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

async function createAnytypePaper(settings, paper, source, progress = noop) {
  const args = buildAnytypeCreateArgs(settings, paper, source);
  const created = unwrapMcpToolJson(await callMcpTool(settings, "API-create-object", args, true, progress));
  const objectId = extractObjectId(created);
  if (!objectId) {
    throw typedError("ANYTYPE_OBJECT_ID_MISSING", "Anytype created an object but did not return an object id.");
  }

  progress("mcp_tool", "正在确认 Paper 正文");
  const updateArgs = buildAnytypeUpdateArgs(settings, objectId, paper, source);
  const updated = unwrapMcpToolJson(await callMcpTool(settings, "API-update-object", updateArgs, true, progress));
  return { ...created, ...updated, id: objectId };
}

async function getTemplateReference(settings, progress = noop) {
  if (!settings.templateId || !settings.typeId) return "";
  try {
    progress("mcp_tool", "正在读取 Paper 模板参考");
    const result = await callMcpTool(settings, "API-get-template", {
      space_id: settings.spaceId,
      type_id: settings.typeId,
      template_id: settings.templateId
    }, true, noop);
    const template = unwrapMcpToolJson(result);
    return [
      template?.name,
      template?.snippet,
      template?.object?.name,
      template?.object?.snippet,
      template?.data?.name,
      template?.data?.snippet
    ].filter(Boolean).join("\n\n");
  } catch (error) {
    console.warn("Anytype Paper Clipper failed to load template reference", error);
    return "";
  }
}

async function discoverAnytypeTargets(overrides = {}) {
  const settings = await getSettingsWith(overrides);
  if (!settings.apiKey) {
    throw typedError("API_KEY_MISSING", "Cherry Studio API Key is empty. Paste it before discovering MCP targets.");
  }

  const mcpServers = await listMcpServers(settings);
  const mcpServer = choosePreferred(
    mcpServers,
    settings.mcpServerId,
    (server) => /anytype/i.test(`${server.name} ${server.id}`)
  );
  if (!mcpServer) {
    throw typedError("MCP_SERVER_NOT_FOUND", "No MCP servers were returned by Cherry Studio.");
  }

  const discoverySettings = { ...settings, mcpServerId: mcpServer.id };
  const tools = await listMcpTools(discoverySettings);
  const toolNames = new Set(tools.map((tool) => tool.name));
  for (const required of ["API-list-spaces", "API-list-types", "API-list-templates"]) {
    if (!toolNames.has(required)) {
      throw typedError("ANYTYPE_MCP_UNSUPPORTED", `Selected MCP server does not expose ${required}.`);
    }
  }

  const spacesPayload = await callMcpTool(discoverySettings, "API-list-spaces", { limit: 100 }, true, noop);
  const spaces = normalizeAnytypeItems(unwrapMcpToolJson(spacesPayload)).filter((space) => !space.archived);
  const space = choosePreferred(
    spaces,
    settings.spaceId,
    (item) => /personal note taking/i.test(item.name)
  );
  if (!space) throw typedError("ANYTYPE_SPACE_NOT_FOUND", "No Anytype spaces were returned.");

  const typesPayload = await callMcpTool(discoverySettings, "API-list-types", {
    space_id: space.id,
    limit: 200
  }, true, noop);
  const types = normalizeAnytypeItems(unwrapMcpToolJson(typesPayload)).filter((type) => !type.archived);
  const type = choosePreferred(
    types,
    settings.typeId || settings.typeKey,
    (item) => item.key === "paper" || /^paper$/i.test(item.name)
  );
  if (!type) throw typedError("ANYTYPE_TYPE_NOT_FOUND", `No object types were returned for space ${space.name}.`);

  const templatesPayload = await callMcpTool(discoverySettings, "API-list-templates", {
    space_id: space.id,
    type_id: type.id,
    limit: 100
  }, true, noop);
  const templates = normalizeAnytypeItems(unwrapMcpToolJson(templatesPayload)).filter((template) => !template.archived);
  const template = choosePreferred(
    templates,
    settings.templateId,
    (item) => /论文速读笔记|paper/i.test(item.name)
  );

  return {
    mcpServers,
    selected: {
      mcpServerId: mcpServer.id,
      mcpServerName: mcpServer.name,
      spaceId: space.id,
      spaceName: space.name,
      typeId: type.id,
      typeKey: type.key,
      typeName: type.name,
      templateId: template?.id || "",
      templateName: template?.name || ""
    },
    spaces,
    types,
    templates,
    tools: tools.map((tool) => ({ name: tool.name, description: tool.description || "" }))
  };
}

async function runPaperJob(jobId, settings, source, progress = noop) {
  const jobProgress = (step, detail = "") => {
    progress(step, detail);
    updateJob(jobId, {
      status: "running",
      step,
      detail,
      updatedAt: new Date().toISOString()
    }).catch((error) => {
      console.warn("Anytype Paper Clipper failed to persist job progress", error);
    });
  };

  jobProgress("model", "正在通过 Cherry Studio 调用 SiliconFlow 模型");
  const paper = await generatePaper(settings, source, jobProgress);
  await updateJob(jobId, {
    title: paper.title,
    paperUrl: paper.paper_url,
    step: "mcp_init",
    detail: "模型 JSON 已生成，准备写入 Anytype"
  });

  const object = await createAnytypePaper(settings, paper, source, jobProgress);
  const objectId = extractObjectId(object);
  const result = {
    object,
    objectId,
    title: paper.title
  };

  await updateJob(jobId, {
    status: "completed",
    step: "done",
    detail: objectId ? `Anytype object id: ${objectId}` : "Anytype Paper 创建完成",
    result,
    finishedAt: new Date().toISOString()
  });
  return result;
}

async function createJob(source, settings) {
  const now = new Date().toISOString();
  const job = {
    id: `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    status: "running",
    step: "job_started",
    detail: "后台任务已启动",
    title: source.title || "Untitled",
    url: source.url,
    kind: source.kind,
    length: source.text?.length || 0,
    model: settings.model,
    createdAt: now,
    updatedAt: now
  };
  const jobs = await getJobs();
  jobs.unshift(job);
  await chrome.storage.local.set({ [JOBS_STORAGE_KEY]: jobs.slice(0, MAX_STORED_JOBS) });
  return job;
}

async function updateJob(jobId, patch) {
  const jobs = await getJobs();
  const index = jobs.findIndex((job) => job.id === jobId);
  if (index === -1) return;
  jobs[index] = {
    ...jobs[index],
    ...patch,
    updatedAt: patch.updatedAt || new Date().toISOString()
  };
  await chrome.storage.local.set({ [JOBS_STORAGE_KEY]: jobs });
}

async function getJobs() {
  const stored = await chrome.storage.local.get(JOBS_STORAGE_KEY);
  return Array.isArray(stored[JOBS_STORAGE_KEY]) ? stored[JOBS_STORAGE_KEY] : [];
}

function extractObjectId(object) {
  return extractAnytypeObjectId(object);
}

async function callMcpTool(settings, name, argumentsObject, retry = true, progress = noop) {
  if (!mcpSessionId || mcpSessionServerId !== settings.mcpServerId) await initializeMcp(settings, progress);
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

async function listMcpServers(settings) {
  const response = await fetchWithTimeout(`${trimSlash(settings.cherryBaseUrl)}/v1/mcps`, {
    method: "GET",
    headers: jsonHeaders(settings)
  }, TIMEOUTS.mcp, "MCP_LIST_TIMEOUT", "Listing Cherry Studio MCP servers timed out.");
  const json = await readJsonResponse(response, "MCP_LIST_FAILED");
  return normalizeMcpServers(json);
}

async function listMcpTools(settings) {
  if (!mcpSessionId || mcpSessionServerId !== settings.mcpServerId) await initializeMcp(settings, noop);
  const response = await mcpPost(settings, {
    jsonrpc: "2.0",
    id: Date.now(),
    method: "tools/list",
    params: {}
  });
  const json = await readMcpResponse(response, "MCP_TOOLS_LIST_FAILED");
  if (json.error) throw typedError("MCP_TOOLS_LIST_FAILED", json.error.message || "MCP tools/list failed.");
  return Array.isArray(json.result?.tools) ? json.result.tools : [];
}

async function initializeMcp(settings, progress = noop) {
  if (mcpSessionId && mcpSessionServerId === settings.mcpServerId) return;
  mcpSessionId = null;
  mcpSessionServerId = "";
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
  mcpSessionServerId = settings.mcpServerId;
}

async function mcpPost(settings, body, includeSession = true) {
  if (mcpSessionServerId && mcpSessionServerId !== settings.mcpServerId) {
    mcpSessionId = null;
    mcpSessionServerId = "";
  }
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
