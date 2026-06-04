import {
  DEFAULT_SETTINGS,
  LAST_TARGET_STORAGE_KEY,
  MCP_PROTOCOL_VERSION,
  buildAnytypeCreateArgs,
  buildAnytypeUpdateArgs,
  buildPaperPrompt,
  buildBatchPaperPrompt,
  buildCombinedBatchSource,
  sampleBatchSourceTexts,
  choosePreferred,
  extractAnytypeObjectId,
  isUnsupportedUrl,
  looksLikePdf,
  normalizeAnytypeItems,
  normalizeCherryModels,
  normalizeMcpServers,
  normalizePaper,
  normalizeWhitespace,
  parseErrorMessage,
  parseMcpResponseText,
  parseStrictJson,
  sampleSourceText,
  serializeError,
  buildSourcePreview,
  resolveMaxModelChars,
  resolveTimeouts,
  summarizeSource,
  trimSlash,
  typedError,
  unwrapMcpToolJson,
  QUEUE_STORAGE_KEY,
  QUEUE_SAVE_STATE_KEY,
  MAX_CLIP_QUEUE,
  normalizeClipQueue,
  canAddToClipQueue
} from "./core.js";
import { formatJobStep, initI18n, jobStepLabel, t } from "./i18n.js";

let mcpSessionId = null;
let mcpSessionServerId = "";
const JOBS_STORAGE_KEY = "clipperJobs";
const MAX_STORED_JOBS = 10;

const noop = () => {};
let queueBatchRunning = false;

function batchSourceLabels(count) {
  return {
    batchTitle: t("batchCombinedTitle", String(count)),
    untitled: t("untitled")
  };
}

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

  if (message?.type === "LIST_ANYTYPE_SPACES") {
    listAnytypeSpaces()
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: serializeError(error) }));
    return true;
  }

  if (message?.type === "LIST_ANYTYPE_TYPES") {
    listAnytypeTypes(message.spaceId)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: serializeError(error) }));
    return true;
  }

  if (message?.type === "LIST_ANYTYPE_TEMPLATES") {
    listAnytypeTemplates(message.spaceId, message.typeId)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: serializeError(error) }));
    return true;
  }

  if (message?.type === "LIST_CHERRY_MODELS") {
    listCherryModels(message.settings || {})
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: serializeError(error) }));
    return true;
  }

  if (message?.type === "QUEUE_LIST") {
    getClipQueue()
      .then((queue) => sendResponse({ ok: true, result: { queue, saveState: queueBatchRunning } }))
      .catch((error) => sendResponse({ ok: false, error: serializeError(error) }));
    return true;
  }

  if (message?.type === "QUEUE_ADD") {
    addToClipQueue(message.tabId)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: serializeError(error) }));
    return true;
  }

  if (message?.type === "QUEUE_REMOVE") {
    removeFromClipQueue(message.id)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: serializeError(error) }));
    return true;
  }

  if (message?.type === "QUEUE_CLEAR") {
    clearClipQueue()
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: serializeError(error) }));
    return true;
  }

  if (message?.type === "QUEUE_PREVIEW") {
    previewQueueItem(message.item)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((error) => sendResponse({ ok: false, error: serializeError(error) }));
    return true;
  }

  if (message?.type === "QUEUE_SAVE_ALL") {
    saveClipQueueAll(message.target)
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

    saveCurrentTab(message.tabId, progress, message.target)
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
  await initI18n();
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  return { ...DEFAULT_SETTINGS, ...stored };
}

async function getSettingsWith(overrides = {}) {
  await initI18n();
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  return { ...DEFAULT_SETTINGS, ...stored, ...overrides };
}

async function previewCurrentTab(tabId) {
  const settings = await getSettings();
  const tab = await getTab(tabId);
  const source = await extractSource(tab, settings);
  return buildSourcePreview(source, resolveMaxModelChars(settings));
}

async function saveCurrentTab(tabId, progress = noop, target = null) {
  progress("settings", t("jobStep_settings"));
  const settings = mergeTargetIntoSettings(await getSettings(), target);
  if (!settings.apiKey) {
    throw typedError("API_KEY_MISSING", t("error_API_KEY_MISSING"));
  }
  if (!settings.spaceId || !settings.typeId) {
    throw typedError("TARGET_INCOMPLETE", t("error_TARGET_INCOMPLETE"));
  }

  progress("tab", t("jobStep_tab"));
  const tab = await getTab(tabId);

  progress("extract", looksLikePdf(tab.url || "") ? t("jobStep_extract_pdf") : t("jobStep_extract"));
  const source = await extractSource(tab, settings);
  if (!source.text || source.text.length < 80) {
    throw typedError("EXTRACTION_EMPTY", t("error_EXTRACTION_EMPTY"));
  }
  progress("extract_done", t("jobStep_extract_done", String(source.text.length)));

  const job = await createJob(source, settings);
  progress("job_started", jobStepLabel("job_started"));

  try {
    const result = await runPaperJob(job.id, settings, source, progress);
    progress("done", t("jobCompleted"));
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

async function extractSource(tab, settings) {
  const timeouts = resolveTimeouts(settings);
  const url = tab.url || "";
  if (isUnsupportedUrl(url)) {
    throw typedError("UNSUPPORTED_URL", "Chrome internal pages cannot be clipped.");
  }

  if (looksLikePdf(url)) {
    return extractPdfFromUrl(url, tab.title || url, timeouts);
  }

  try {
    const response = await withTimeout(
      chrome.tabs.sendMessage(tab.id, { type: "EXTRACT_CURRENT_PAGE" }),
      timeouts.contentScript,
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

async function extractPdfFromUrl(url, fallbackTitle, timeouts) {
  let pdfjs;
  try {
    pdfjs = await import(chrome.runtime.getURL("vendor/pdf.mjs"));
  } catch (error) {
    throw typedError("PDFJS_MISSING", `PDF support is not installed correctly: ${error.message || error}`);
  }

  try {
    pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL("vendor/pdf.worker.mjs");
    const response = await fetchWithTimeout(url, {}, timeouts.pdfFetch, "PDF_FETCH_TIMEOUT", "Fetching the PDF timed out.");
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = await response.arrayBuffer();
    const loadingTask = pdfjs.getDocument({ data });
    const pdf = await withTimeout(
      loadingTask.promise,
      timeouts.pdfParse,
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
  const maxChars = resolveMaxModelChars(settings);
  const sampledText = sampleSourceText(source.text || "", maxChars);
  progress("model_prepare", {
    modelCharCount: sampledText.length,
    modelCharTotal: source.text.length
  });
  const templateReference = await getTemplateReference(settings, progress);
  const prompt = buildPaperPrompt(source, templateReference, maxChars);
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
  }, resolveTimeouts(settings).model, "MODEL_TIMEOUT", "Cherry Studio model request timed out.");

  const json = await readJsonResponse(response, "MODEL_REQUEST_FAILED");
  const content = json?.choices?.[0]?.message?.content;
  if (!content) throw typedError("MODEL_EMPTY_RESPONSE", "The model returned no content.");

  progress("parse_model", t("jobStep_parse_model"));
  const parsed = parseStrictJson(content);
  return normalizePaper(parsed, source);
}

async function generateBatchPaper(settings, sources, progress = noop) {
  const maxChars = resolveMaxModelChars(settings);
  const sampledParts = sampleBatchSourceTexts(sources, maxChars);
  const modelCharCount = sampledParts.reduce((sum, part) => sum + part.sampledLength, 0);
  const modelCharTotal = sources.reduce((sum, source) => sum + (source.text?.length || 0), 0);
  progress("model_prepare", {
    modelCharCount,
    modelCharTotal,
    sourceCount: sources.length
  });
  const templateReference = await getTemplateReference(settings, progress);
  const prompt = buildBatchPaperPrompt(sampledParts, templateReference);
  const response = await fetchWithTimeout(`${trimSlash(settings.cherryBaseUrl)}/v1/chat/completions`, {
    method: "POST",
    headers: jsonHeaders(settings),
    body: JSON.stringify({
      model: settings.model,
      messages: [
        {
          role: "system",
          content:
            "You synthesize multiple related articles into one Anytype reading note. Return only strict JSON. Do not include reasoning, Markdown fences, or commentary."
        },
        {
          role: "user",
          content: prompt
        }
      ],
      temperature: 0.2,
      max_tokens: 2000
    })
  }, resolveTimeouts(settings).model, "MODEL_TIMEOUT", "Cherry Studio model request timed out.");

  const json = await readJsonResponse(response, "MODEL_REQUEST_FAILED");
  const content = json?.choices?.[0]?.message?.content;
  if (!content) throw typedError("MODEL_EMPTY_RESPONSE", "The model returned no content.");

  progress("parse_model", t("jobStep_parse_model"));
  const parsed = parseStrictJson(content);
  const combined = buildCombinedBatchSource(sources, batchSourceLabels(sources.length));
  return normalizePaper(parsed, combined);
}

async function createAnytypePaper(settings, paper, source, progress = noop) {
  const args = buildAnytypeCreateArgs(settings, paper, source);
  const created = unwrapMcpToolJson(await callMcpTool(settings, "API-create-object", args, true, progress));
  const objectId = extractObjectId(created);
  if (!objectId) {
    throw typedError("ANYTYPE_OBJECT_ID_MISSING", "Anytype created an object but did not return an object id.");
  }

  progress("mcp_tool", t("jobStep_mcp_tool"));
  const updateArgs = buildAnytypeUpdateArgs(settings, objectId, paper, source);
  const updated = unwrapMcpToolJson(await callMcpTool(settings, "API-update-object", updateArgs, true, progress));
  return { ...created, ...updated, id: objectId };
}

async function getTemplateReference(settings, progress = noop) {
  if (!settings.templateId || !settings.typeId) return "";
  try {
    progress("mcp_tool", t("jobStep_mcp_tool"));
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
    console.warn("Anytype Clipper failed to load template reference", error);
    return "";
  }
}

function mergeTargetIntoSettings(settings, target) {
  if (!target || typeof target !== "object") return settings;
  return {
    ...settings,
    mcpServerId: target.mcpServerId || settings.mcpServerId,
    spaceId: target.spaceId || settings.spaceId,
    spaceName: target.spaceName || settings.spaceName,
    typeId: target.typeId || settings.typeId,
    typeKey: target.typeKey || settings.typeKey,
    typeName: target.typeName || settings.typeName || "",
    templateId: target.templateId ?? settings.templateId,
    templateName: target.templateName || settings.templateName
  };
}

async function resolveAnytypeMcpSettings(overrides = {}) {
  const settings = await getSettingsWith(overrides);
  if (!settings.apiKey) {
    throw typedError("API_KEY_MISSING", "Cherry Studio API Key is empty. Open the extension options and paste it first.");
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

  return { ...settings, mcpServerId: mcpServer.id, mcpServerName: mcpServer.name };
}

async function ensureAnytypeMcpTools(settings) {
  const tools = await listMcpTools(settings);
  const toolNames = new Set(tools.map((tool) => tool.name));
  for (const required of ["API-list-spaces", "API-list-types", "API-list-templates"]) {
    if (!toolNames.has(required)) {
      throw typedError("ANYTYPE_MCP_UNSUPPORTED", `Selected MCP server does not expose ${required}.`);
    }
  }
  return tools;
}

async function listAnytypeSpaces() {
  const settings = await resolveAnytypeMcpSettings();
  await ensureAnytypeMcpTools(settings);
  const spacesPayload = await callMcpTool(settings, "API-list-spaces", { limit: 100 }, true, noop);
  const spaces = normalizeAnytypeItems(unwrapMcpToolJson(spacesPayload)).filter((space) => !space.archived);
  const stored = await chrome.storage.local.get(LAST_TARGET_STORAGE_KEY);
  return {
    mcpServerId: settings.mcpServerId,
    mcpServerName: settings.mcpServerName,
    spaces,
    lastTarget: stored[LAST_TARGET_STORAGE_KEY] || null
  };
}

async function listAnytypeTypes(spaceId) {
  if (!spaceId) throw typedError("SPACE_ID_MISSING", "Space is required.");
  const settings = await resolveAnytypeMcpSettings();
  await ensureAnytypeMcpTools(settings);
  const typesPayload = await callMcpTool(settings, "API-list-types", {
    space_id: spaceId,
    limit: 200
  }, true, noop);
  const types = normalizeAnytypeItems(unwrapMcpToolJson(typesPayload)).filter((type) => !type.archived);
  return { types };
}

async function listAnytypeTemplates(spaceId, typeId) {
  if (!spaceId || !typeId) throw typedError("TYPE_ID_MISSING", "Space and Type are required.");
  const settings = await resolveAnytypeMcpSettings();
  await ensureAnytypeMcpTools(settings);
  const templatesPayload = await callMcpTool(settings, "API-list-templates", {
    space_id: spaceId,
    type_id: typeId,
    limit: 100
  }, true, noop);
  const templates = normalizeAnytypeItems(unwrapMcpToolJson(templatesPayload)).filter((template) => !template.archived);
  return { templates };
}

async function discoverAnytypeTargets(overrides = {}) {
  const settings = await resolveAnytypeMcpSettings(overrides);
  const mcpServers = await listMcpServers(settings);
  const discoverySettings = settings;
  await ensureAnytypeMcpTools(discoverySettings);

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
  const tools = await listMcpTools(discoverySettings);

  return {
    mcpServers,
    selected: {
      mcpServerId: settings.mcpServerId,
      mcpServerName: settings.mcpServerName,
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
  const jobProgress = (step, patch = {}) => {
    const meta = typeof patch === "string" ? { detail: patch } : patch;
    const snapshot = { status: "running", step, ...meta };
    progress(step, formatJobStep(snapshot) || jobStepLabel(step) || step);
    updateJob(jobId, {
      ...snapshot,
      updatedAt: new Date().toISOString()
    }).catch((error) => {
      console.warn("Anytype Clipper failed to persist job progress", error);
    });
  };

  jobProgress("model");
  const paper = await generatePaper(settings, source, jobProgress);
  await updateJob(jobId, {
    title: paper.title,
    paperUrl: paper.paper_url,
    step: "mcp_init"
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
    detail: "",
    result,
    finishedAt: new Date().toISOString()
  });
  return result;
}

async function runBatchPaperJob(jobId, settings, sources, progress = noop) {
  const jobProgress = (step, patch = {}) => {
    const meta = typeof patch === "string" ? { detail: patch } : patch;
    const snapshot = { status: "running", step, ...meta };
    progress(step, formatJobStep(snapshot) || jobStepLabel(step) || step);
    updateJob(jobId, {
      ...snapshot,
      updatedAt: new Date().toISOString()
    }).catch((error) => {
      console.warn("Anytype Clipper failed to persist job progress", error);
    });
  };

  const combined = buildCombinedBatchSource(sources, batchSourceLabels(sources.length));
  jobProgress("model");
  const paper = await generateBatchPaper(settings, sources, jobProgress);
  await updateJob(jobId, {
    title: paper.title,
    paperUrl: paper.paper_url,
    step: "mcp_init",
    detail: t("jobStep_batch_sources", String(sources.length))
  });

  const object = await createAnytypePaper(settings, paper, combined, jobProgress);
  const objectId = extractObjectId(object);
  const result = {
    object,
    objectId,
    title: paper.title,
    sourceCount: sources.length
  };

  await updateJob(jobId, {
    status: "completed",
    step: "done",
    detail: "",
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
    detail: "",
    title: source.title || "Untitled",
    url: source.url,
    kind: source.kind,
    length: source.text?.length || 0,
    model: settings.model,
    spaceName: settings.spaceName || "",
    typeName: settings.typeName || settings.typeKey || "",
    templateName: settings.templateName || "",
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

async function getClipQueue() {
  const stored = await chrome.storage.local.get(QUEUE_STORAGE_KEY);
  return normalizeClipQueue(stored[QUEUE_STORAGE_KEY]);
}

async function setClipQueue(queue) {
  await chrome.storage.local.set({ [QUEUE_STORAGE_KEY]: queue });
}

async function setQueueSaveProgress(patch) {
  const stored = await chrome.storage.local.get(QUEUE_SAVE_STATE_KEY);
  const prev = stored[QUEUE_SAVE_STATE_KEY] || {};
  await chrome.storage.local.set({
    [QUEUE_SAVE_STATE_KEY]: { ...prev, ...patch, updatedAt: new Date().toISOString() }
  });
}

async function addToClipQueue(tabId) {
  const tab = await getTab(tabId);
  const url = tab.url || "";
  const queue = await getClipQueue();
  const gate = canAddToClipQueue(queue, url);
  if (!gate.ok) {
    throw typedError(gate.code, queueGateMessage(gate));
  }

  const settings = await getSettings();
  const source = await extractSource(tab, settings);
  const preview = buildSourcePreview(source, resolveMaxModelChars(settings));
  const item = {
    id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    tabId: tab.id ?? null,
    url,
    title: preview.title || tab.title || url,
    kind: preview.kind || source.kind || "webpage",
    length: preview.totalLength || source.text?.length || 0,
    addedAt: new Date().toISOString()
  };
  queue.push(item);
  await setClipQueue(queue);
  return { item, queue };
}

function queueGateMessage(gate) {
  if (gate.code === "QUEUE_FULL") return t("error_QUEUE_FULL", String(gate.limit || MAX_CLIP_QUEUE));
  if (gate.code === "QUEUE_DUPLICATE") return t("error_QUEUE_DUPLICATE");
  if (gate.code === "UNSUPPORTED_URL") return t("error_UNSUPPORTED_URL");
  return gate.code;
}

async function removeFromClipQueue(id) {
  const queue = await getClipQueue();
  const next = queue.filter((item) => item.id !== id);
  await setClipQueue(next);
  return { queue: next };
}

async function clearClipQueue() {
  await setClipQueue([]);
  return { queue: [] };
}

async function previewQueueItem(item) {
  if (!item?.url) throw typedError("QUEUE_ITEM_INVALID", "Queue item is missing a URL.");
  const { tab, created } = await resolveTabForQueueItem(item);
  try {
    const settings = await getSettings();
    const source = await extractSource(tab, settings);
    return buildSourcePreview(source, resolveMaxModelChars(settings));
  } finally {
    if (created && tab?.id) {
      try {
        await chrome.tabs.remove(tab.id);
      } catch (_) {
        // Preview tab may already be closed.
      }
    }
  }
}

async function resolveTabForQueueItem(item) {
  if (item.tabId) {
    try {
      const tab = await chrome.tabs.get(item.tabId);
      if (tab?.id) return { tab, created: false };
    } catch (_) {
      // Tab was closed; open a background tab below.
    }
  }
  const tab = await chrome.tabs.create({ url: item.url, active: false });
  await waitForTabComplete(tab.id);
  return { tab, created: true };
}

function waitForTabComplete(tabId, timeoutMs = 45000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      fn();
    };

    const onUpdated = (id, info) => {
      if (id === tabId && info.status === "complete") finish(resolve);
    };

    const timer = setTimeout(() => {
      finish(() => reject(typedError("TAB_LOAD_TIMEOUT", t("error_TAB_LOAD_TIMEOUT"))));
    }, timeoutMs);

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.get(tabId).then((tab) => {
      if (tab.status === "complete") finish(resolve);
    }).catch((error) => finish(() => reject(error)));
  });
}

async function saveClipQueueAll(target) {
  if (queueBatchRunning) {
    throw typedError("QUEUE_SAVE_BUSY", t("error_QUEUE_SAVE_BUSY"));
  }

  const items = await getClipQueue();
  if (!items.length) {
    throw typedError("QUEUE_EMPTY", t("error_QUEUE_EMPTY"));
  }

  const settings = mergeTargetIntoSettings(await getSettings(), target);
  if (!settings.apiKey) {
    throw typedError("API_KEY_MISSING", t("error_API_KEY_MISSING"));
  }
  if (!settings.spaceId || !settings.typeId) {
    throw typedError("TARGET_INCOMPLETE", t("error_TARGET_INCOMPLETE"));
  }

  queueBatchRunning = true;
  const summary = {
    synthesized: true,
    sourceCount: 0,
    failed: 0,
    total: items.length,
    errors: []
  };

  try {
    await setQueueSaveProgress({ running: true, index: 0, total: items.length, title: "", phase: "extract" });

    const sources = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      await setQueueSaveProgress({
        running: true,
        index: i + 1,
        total: items.length,
        title: item.title || item.url,
        phase: "extract"
      });

      let resolved;
      try {
        resolved = await resolveTabForQueueItem(item);
        const source = await extractSource(resolved.tab, settings);
        if (!source.text || source.text.length < 80) {
          throw typedError("EXTRACTION_EMPTY", t("error_EXTRACTION_EMPTY"));
        }
        sources.push(source);
      } catch (error) {
        summary.failed += 1;
        summary.errors.push({ id: item.id, url: item.url, error: serializeError(error) });
      } finally {
        if (resolved?.created && resolved.tab?.id) {
          try {
            await chrome.tabs.remove(resolved.tab.id);
          } catch (_) {
            // Background tab may already be gone.
          }
        }
      }
    }

    if (!sources.length) {
      throw typedError("QUEUE_EXTRACT_FAILED", t("error_QUEUE_EXTRACT_FAILED"));
    }

    summary.sourceCount = sources.length;
    const combined = buildCombinedBatchSource(sources, batchSourceLabels(sources.length));
    const job = await createJob(combined, settings);
    await setQueueSaveProgress({
      running: true,
      index: items.length,
      total: items.length,
      title: combined.title,
      phase: "model"
    });

    await runBatchPaperJob(job.id, settings, sources, noop);
    await clearClipQueue();
  } finally {
    queueBatchRunning = false;
    await setQueueSaveProgress({ running: false, index: 0, total: 0, title: "", phase: "" });
  }

  return summary;
}

function extractObjectId(object) {
  return extractAnytypeObjectId(object);
}

async function callMcpTool(settings, name, argumentsObject, retry = true, progress = noop) {
  if (!mcpSessionId || mcpSessionServerId !== settings.mcpServerId) await initializeMcp(settings, progress);
  progress("mcp_tool", t("jobStep_mcp_tool"));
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
    progress("mcp_retry", t("jobStep_mcp_retry"));
    return callMcpTool(settings, name, argumentsObject, false, progress);
  }

  const json = await readMcpResponse(response, "MCP_TOOL_FAILED");
  if (json.error) {
    if (retry && /not initialized|session/i.test(json.error.message || "")) {
      mcpSessionId = null;
      progress("mcp_retry", t("jobStep_mcp_retry"));
      return callMcpTool(settings, name, argumentsObject, false, progress);
    }
    throw typedError("MCP_TOOL_FAILED", json.error.message || `MCP tool ${name} failed.`);
  }
  return json.result;
}

async function listCherryModels(overrides = {}) {
  const settings = await getSettingsWith(overrides);
  if (!settings.apiKey) {
    throw typedError("API_KEY_MISSING", "Cherry Studio API Key is empty. Paste it before loading models.");
  }

  const response = await fetchWithTimeout(`${trimSlash(settings.cherryBaseUrl)}/v1/models`, {
    method: "GET",
    headers: jsonHeaders(settings)
  }, resolveTimeouts(settings).mcp, "MODEL_LIST_TIMEOUT", "Listing Cherry Studio models timed out.");
  const json = await readJsonResponse(response, "MODEL_LIST_FAILED");
  const models = normalizeCherryModels(json);
  if (!models.length) {
    throw typedError("MODEL_LIST_EMPTY", "Cherry Studio returned no models.");
  }
  return {
    models,
    selected: settings.model || ""
  };
}

async function listMcpServers(settings) {
  const response = await fetchWithTimeout(`${trimSlash(settings.cherryBaseUrl)}/v1/mcps`, {
    method: "GET",
    headers: jsonHeaders(settings)
  }, resolveTimeouts(settings).mcp, "MCP_LIST_TIMEOUT", "Listing Cherry Studio MCP servers timed out.");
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
  progress("mcp_init", t("jobStep_mcp_init"));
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
  }, resolveTimeouts(settings).mcp, "MCP_TIMEOUT", "Cherry Studio MCP request timed out.");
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
