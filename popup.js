const pageTitle = document.querySelector("#pageTitle");
const pageUrl = document.querySelector("#pageUrl");
const pageKind = document.querySelector("#pageKind");
const pageLength = document.querySelector("#pageLength");
const statusText = document.querySelector("#statusText");
const saveButton = document.querySelector("#saveButton");
const result = document.querySelector("#result");
const optionsButton = document.querySelector("#optionsButton");
const tabClip = document.querySelector("#tabClip");
const tabJobs = document.querySelector("#tabJobs");
const panelStage = document.querySelector(".panel-stage");
const panelClip = document.querySelector("#panelClip");
const panelJobs = document.querySelector("#panelJobs");
const jobsFeed = document.querySelector("#jobsFeed");
const jobsList = document.querySelector("#jobsList");
const jobsBadge = document.querySelector("#jobsBadge");
const jobsCount = document.querySelector("#jobsCount");
const spaceSelect = document.querySelector("#spaceSelect");
const typeSelect = document.querySelector("#typeSelect");
const templateSelect = document.querySelector("#templateSelect");
const refreshTargetsButton = document.querySelector("#refreshTargetsButton");
const targetHint = document.querySelector("#targetHint");
const previewButton = document.querySelector("#previewButton");
const contentSheet = document.querySelector("#contentSheet");
const contentSheetBack = document.querySelector("#contentSheetBack");
const contentSheetClose = document.querySelector("#contentSheetClose");
const contentSheetMeta = document.querySelector("#contentSheetMeta");
const contentSheetBody = document.querySelector("#contentSheetBody");
const contentSheetNote = document.querySelector("#contentSheetNote");
const contentSheetTitle = document.querySelector("#contentSheetTitle");
const JOBS_STORAGE_KEY = "clipperJobs";
const LAST_TARGET_STORAGE_KEY = "clipperLastTarget";
const motion = window.gsap;

const STATUS_LABEL = {
  running: "处理中",
  completed: "已完成",
  failed: "失败"
};

let activeTabId = null;
let savePort = null;
let saveStarted = false;
let activePanel = "clip";
let mcpServerId = "";
let catalogSpaces = [];
let catalogTypes = [];
let catalogTemplates = [];
let targetsLoading = false;
let cachedTarget = null;
let currentSourcePreview = null;
let contentViewOpen = false;

document.addEventListener("DOMContentLoaded", init);
previewButton.addEventListener("click", openContentSheet);
contentSheetClose.addEventListener("click", closeContentSheet);
contentSheetBack?.addEventListener("click", closeContentSheet);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && contentViewOpen) closeContentSheet();
});
saveButton.addEventListener("click", save);
optionsButton.addEventListener("click", openOptions);
tabClip.addEventListener("click", () => switchPanel("clip"));
tabJobs.addEventListener("click", () => switchPanel("jobs"));
refreshTargetsButton.addEventListener("click", () => loadSpaces(true));
spaceSelect.addEventListener("change", async () => {
  await onSpaceChange();
  await persistLastTarget();
});
typeSelect.addEventListener("change", async () => {
  await onTypeChange();
  await persistLastTarget();
});
templateSelect.addEventListener("change", async () => {
  updateSaveState();
  await persistLastTarget();
});
chrome.storage.onChanged.addListener(onStorageChanged);

async function loadCachedTarget() {
  const stored = await chrome.storage.local.get(LAST_TARGET_STORAGE_KEY);
  cachedTarget = stored[LAST_TARGET_STORAGE_KEY] || null;
}

async function init() {
  animateEntry();
  await loadCachedTarget();
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTabId = tab?.id;
    pageTitle.textContent = tab?.title || "当前标签页";
    pageUrl.textContent = tab?.url || "";

    const response = await chrome.runtime.sendMessage({
      type: "PREVIEW_CURRENT_TAB",
      tabId: activeTabId
    });

    if (!response.ok) throw response.error;
    renderPreview(response.result);
    animatePreviewReady();
    statusText.textContent = "已读取当前内容";
    await Promise.all([loadSpaces(false), refreshJobsUi()]);
  } catch (error) {
    statusText.textContent = "读取失败";
    previewButton.disabled = true;
    currentSourcePreview = null;
    showError(error);
  }
}

function openContentSheet() {
  const source = currentSourcePreview;
  if (!source?.previewText && !source?.excerpt) return;

  contentSheetTitle.textContent = source.title || "当前页面内容";
  contentSheetMeta.textContent = formatSheetMeta(source);
  contentSheetBody.textContent = source.previewText || source.excerpt || "（无正文）";
  contentSheetNote.textContent = formatSheetNote(source);
  contentSheetBody.scrollTop = 0;

  contentViewOpen = true;
  panelClip.hidden = true;
  panelJobs.hidden = true;
  contentSheet.hidden = false;
  panelStage?.classList.add("is-content-open");
  tabClip.setAttribute("aria-hidden", "true");
  tabJobs.setAttribute("aria-hidden", "true");
  contentSheetBack?.focus();
}

function closeContentSheet() {
  if (!contentViewOpen) return;
  contentViewOpen = false;
  contentSheet.hidden = true;
  panelStage?.classList.remove("is-content-open");
  tabClip.removeAttribute("aria-hidden");
  tabJobs.removeAttribute("aria-hidden");
  syncActivePanel();
  previewButton.focus();
}

function syncActivePanel() {
  const isClip = activePanel === "clip";
  panelClip.hidden = !isClip;
  panelJobs.hidden = isClip;
}

function formatSheetMeta(source) {
  const parts = [];
  if (source.siteName) parts.push(source.siteName);
  if (source.byline) parts.push(source.byline);
  parts.push(source.kind === "pdf" ? "PDF" : "网页");
  parts.push(`${source.totalLength || source.length || 0} 字`);
  if (source.url) parts.push(source.url);
  return parts.join(" · ");
}

function formatSheetNote(source) {
  if (source.excerpt) {
    const excerptNote = `摘要：${source.excerpt}`;
    if (source.isTruncated) {
      return `${excerptNote}\n弹窗正文已按提交模型的采样规则截断（约 ${source.previewLength} / ${source.totalLength} 字）。`;
    }
    return `${excerptNote}\n以下为完整抽取正文。`;
  }
  if (source.isTruncated) {
    return `正文已按提交模型的采样规则截断（约 ${source.previewLength} / ${source.totalLength} 字）。`;
  }
  return "以下为将提交给模型的抽取正文。";
}

async function loadSpaces(force = false) {
  if (targetsLoading && !force) return;
  targetsLoading = true;
  setTargetHint("");
  refreshTargetsButton.disabled = true;
  spaceSelect.disabled = true;
  typeSelect.disabled = true;
  templateSelect.disabled = true;
  fillSelect(spaceSelect, [], "", () => "", () => force ? "加载中…" : "加载 Space…");

  try {
    const response = await chrome.runtime.sendMessage({ type: "LIST_ANYTYPE_SPACES" });
    if (!response.ok) throw response.error;

    mcpServerId = response.result.mcpServerId || "";
    catalogSpaces = response.result.spaces || [];
    const preferredSpaceId = cachedTarget?.spaceId || response.result.lastTarget?.spaceId || "";
    fillSelect(
      spaceSelect,
      catalogSpaces,
      pickInitialId(catalogSpaces, preferredSpaceId),
      (item) => item.id,
      (item) => item.name
    );
    spaceSelect.disabled = !catalogSpaces.length;

    if (!catalogSpaces.length) {
      setTargetHint("未发现 Anytype Space，请确认 Cherry 已配置 Anytype MCP。");
      resetTypeAndTemplate();
      return;
    }

    await onSpaceChange({ fromInit: true });
  } catch (error) {
    handleTargetError(error);
    resetTypeAndTemplate();
  } finally {
    targetsLoading = false;
    refreshTargetsButton.disabled = false;
    updateSaveState();
  }
}

async function onSpaceChange({ fromInit = false } = {}) {
  const spaceId = spaceSelect.value;
  const space = catalogSpaces.find((item) => item.id === spaceId);
  if (!spaceId || !space) {
    resetTypeAndTemplate();
    updateSaveState();
    return;
  }

  typeSelect.disabled = true;
  templateSelect.disabled = true;
  fillSelect(typeSelect, [], "", () => "", () => "加载 Type…");
  fillSelect(templateSelect, [], "", () => "", () => "先选择 Type");

  try {
    const response = await chrome.runtime.sendMessage({
      type: "LIST_ANYTYPE_TYPES",
      spaceId
    });
    if (!response.ok) throw response.error;

    catalogTypes = response.result.types || [];
    const preferredTypeId = cachedTarget?.spaceId === spaceId ? cachedTarget.typeId : "";
    fillSelect(
      typeSelect,
      catalogTypes,
      pickInitialId(catalogTypes, preferredTypeId),
      (item) => item.id,
      (item) => formatTypeLabel(item)
    );
    typeSelect.disabled = !catalogTypes.length;
    if (!catalogTypes.length) {
      setTargetHint("该 Space 下没有可用 Type。");
      resetTypeAndTemplate(true);
      return;
    }

    setTargetHint("");
    await onTypeChange({ fromInit });
    if (fromInit) await persistLastTarget();
  } catch (error) {
    handleTargetError(error);
    resetTypeAndTemplate(true);
  }
}

async function onTypeChange({ fromInit = false } = {}) {
  const spaceId = spaceSelect.value;
  const typeId = typeSelect.value;
  if (!spaceId || !typeId) {
    resetTypeAndTemplate(true);
    updateSaveState();
    return;
  }

  templateSelect.disabled = true;
  fillSelect(templateSelect, [], "", () => "", () => "加载模板…");

  try {
    const templatesResponse = await chrome.runtime.sendMessage({
      type: "LIST_ANYTYPE_TEMPLATES",
      spaceId,
      typeId
    });
    if (!templatesResponse.ok) throw templatesResponse.error;

    catalogTemplates = templatesResponse.result.templates || [];
    const preferredTemplateId =
      cachedTarget?.spaceId === spaceId && cachedTarget?.typeId === typeId
        ? cachedTarget.templateId
        : "";
    fillSelect(
      templateSelect,
      catalogTemplates,
      pickInitialId(catalogTemplates, preferredTemplateId, true),
      (item) => item.id,
      (item) => item.name,
      true
    );
    templateSelect.disabled = false;
    setTargetHint("");
    await persistLastTarget();
  } catch (error) {
    handleTargetError(error);
    fillSelect(templateSelect, [], "", () => "", () => "加载失败");
    templateSelect.disabled = true;
  } finally {
    updateSaveState();
  }
}

function resetTypeAndTemplate(keepSpace = false) {
  if (!keepSpace) {
    fillSelect(typeSelect, [], "", () => "", () => "先选择 Space");
    typeSelect.disabled = true;
  }
  fillSelect(templateSelect, [], "", () => "", () => "先选择 Type");
  templateSelect.disabled = true;
  catalogTypes = [];
  catalogTemplates = [];
}

function pickInitialId(items, preferredId, allowEmptyPreferred = false) {
  if (preferredId && items.some((item) => item.id === preferredId)) return preferredId;
  if (allowEmptyPreferred && preferredId === "") return "";
  if (preferredId) return "";
  return items[0]?.id || "";
}

function formatTypeLabel(type) {
  if (type.key && type.name && type.key !== type.name) return `${type.name} · ${type.key}`;
  return type.name || type.key || "未命名";
}

function fillSelect(select, items, selectedValue, getValue, getLabel, allowEmpty = false) {
  select.textContent = "";
  if (allowEmpty) {
    const empty = document.createElement("option");
    empty.value = "";
    empty.textContent = "不使用模板";
    select.append(empty);
  }
  for (const item of items || []) {
    const option = document.createElement("option");
    option.value = getValue(item);
    option.textContent = getLabel(item);
    select.append(option);
  }
  if (selectedValue) select.value = selectedValue;
}

function readTarget() {
  const space = catalogSpaces.find((item) => item.id === spaceSelect.value);
  const type = catalogTypes.find((item) => item.id === typeSelect.value);
  const template = catalogTemplates.find((item) => item.id === templateSelect.value);
  return {
    mcpServerId,
    spaceId: space?.id || "",
    spaceName: space?.name || "",
    typeId: type?.id || "",
    typeKey: type?.key || "",
    typeName: type?.name || "",
    templateId: template?.id || "",
    templateName: template?.name || ""
  };
}

async function persistLastTarget() {
  const target = readTarget();
  if (!target.spaceId || !target.typeId) return;
  cachedTarget = target;
  await chrome.storage.local.set({ [LAST_TARGET_STORAGE_KEY]: target });
}

function updateSaveState() {
  const ready = Boolean(spaceSelect.value && typeSelect.value && !targetsLoading);
  saveButton.disabled = !ready;
}

function setTargetHint(message) {
  if (!message) {
    targetHint.hidden = true;
    targetHint.textContent = "";
    return;
  }
  targetHint.hidden = false;
  targetHint.textContent = message;
}

function handleTargetError(error) {
  const code = error?.code || "";
  if (code === "API_KEY_MISSING") {
    setTargetHint("请先在设置页填写 Cherry API Key。");
    return;
  }
  setTargetHint(`${code ? `[${code}] ` : ""}${error?.message || String(error)}`);
}

function switchPanel(name) {
  if (contentViewOpen) closeContentSheet();
  if (activePanel === name) return;
  activePanel = name;
  const isClip = name === "clip";

  tabClip.classList.toggle("is-active", isClip);
  tabJobs.classList.toggle("is-active", !isClip);
  tabClip.setAttribute("aria-selected", String(isClip));
  tabJobs.setAttribute("aria-selected", String(!isClip));
  panelClip.classList.toggle("is-active", isClip);
  panelJobs.classList.toggle("is-active", !isClip);
  syncActivePanel();
  refreshJobsUi();
}

function onStorageChanged(changes, area) {
  if (area !== "local" || !changes[JOBS_STORAGE_KEY]) return;
  const jobs = Array.isArray(changes[JOBS_STORAGE_KEY].newValue) ? changes[JOBS_STORAGE_KEY].newValue : [];
  updateJobsBadge(jobs);
  renderJobs(jobs);
}

async function refreshJobsUi() {
  const jobs = await loadJobs();
  updateJobsBadge(jobs);
  renderJobs(jobs);
}

async function loadJobs() {
  const stored = await chrome.storage.local.get(JOBS_STORAGE_KEY);
  return Array.isArray(stored[JOBS_STORAGE_KEY]) ? stored[JOBS_STORAGE_KEY] : [];
}

function updateJobsBadge(jobs) {
  const running = jobs.filter((job) => job.status === "running").length;
  const show = running > 0;
  jobsBadge.classList.toggle("is-on", show);
  jobsBadge.textContent = show ? String(running) : "";
}

function renderJobs(jobs) {
  jobsList.textContent = "";
  if (jobsCount) jobsCount.textContent = String(jobs.length);

  const isEmpty = jobs.length === 0;
  jobsFeed?.classList.toggle("is-empty", isEmpty);

  if (isEmpty) return;

  for (const job of jobs) {
    jobsList.append(buildJobCard(job));
  }
}

function buildJobCard(job) {
  const card = document.createElement("article");
  card.className = `job-item is-${job.status || "running"}`;
  card.setAttribute("role", "listitem");

  const rail = document.createElement("div");
  rail.className = "job-rail";
  rail.setAttribute("aria-hidden", "true");

  const body = document.createElement("div");
  body.className = "job-body";

  const top = document.createElement("div");
  top.className = "job-top";

  const title = document.createElement("h3");
  title.className = "job-title";
  title.textContent = job.title || "Untitled";

  const time = document.createElement("span");
  time.className = "job-time";
  time.textContent = formatJobTimeLabel(job);

  top.append(title, time);

  const route = document.createElement("p");
  route.className = "job-route";
  route.textContent = formatJobRoute(job);

  const detail = document.createElement("p");
  detail.className = "job-detail";
  detail.textContent = formatJobDetail(job);

  body.append(top, route, detail);
  card.append(rail, body);
  return card;
}

function formatJobRoute(job) {
  const parts = [];
  if (job.spaceName) parts.push(job.spaceName);
  if (job.typeName) parts.push(job.typeName);
  if (job.templateName) parts.push(job.templateName);
  const kind = job.kind === "pdf" ? "PDF" : job.kind ? "网页" : "";
  if (kind) parts.push(kind);
  return parts.join(" · ") || "—";
}

function formatJobTimeLabel(job) {
  const time = formatTime(job.createdAt);
  if (time) return time;
  return STATUS_LABEL[job.status] || "";
}

function formatJobDetail(job) {
  if (job.status === "failed") {
    const code = job.error?.code ? `[${job.error.code}] ` : "";
    return `${code}${job.error?.message || job.detail || "任务失败"}`;
  }
  if (job.status === "completed") return "已写入 Anytype";
  return job.detail || job.step || "等待处理";
}

function formatTime(iso) {
  try {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString("zh-CN", {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  } catch (_) {
    return "";
  }
}

async function save() {
  const target = readTarget();
  if (!target.spaceId || !target.typeId) {
    showError({ code: "TARGET_INCOMPLETE", message: "请先选择 Space 和 Type。" });
    return;
  }

  hideResult();
  saveButton.disabled = true;
  saveButton.textContent = "提交中...";
  saveButton.classList.add("is-armed");
  animateButtonPulse();
  saveStarted = false;
  statusText.textContent = "正在提交给后台";

  try {
    await persistLastTarget();
    const response = await saveWithProgress(activeTabId, target);
    showSuccess(`已提交：${target.spaceName} / ${formatTypeLabel({ name: target.typeName, key: target.typeKey })}\n可在「任务」页查看进度。`);
    statusText.textContent = "已提交";
    await refreshJobsUi();
  } catch (error) {
    statusText.textContent = "保存失败";
    showError(error);
  } finally {
    saveButton.textContent = "保存为 Paper";
    saveButton.classList.remove("is-armed");
    updateSaveState();
  }
}

function saveWithProgress(tabId, target) {
  return new Promise((resolve, reject) => {
    savePort = chrome.runtime.connect({ name: "paper-save" });

    savePort.onMessage.addListener((message) => {
      if (message.type === "PROGRESS") {
        if (message.step === "job_started" && !saveStarted) {
          saveStarted = true;
          cleanupPort();
          resolve({ result: { jobId: extractJobId(message.detail) } });
        }
        return;
      }

      if (message.type === "DONE") {
        cleanupPort();
        if (!saveStarted) resolve({ result: message.result });
        return;
      }

      if (message.type === "ERROR") {
        cleanupPort();
        if (!saveStarted) {
          showError(message.error);
          reject(message.error);
        }
      }
    });

    savePort.onDisconnect.addListener(() => {
      if (chrome.runtime.lastError && !saveStarted) {
        reject({
          code: "BACKGROUND_DISCONNECTED",
          message: chrome.runtime.lastError.message
        });
      }
    });

    savePort.postMessage({
      type: "START_SAVE",
      tabId,
      target
    });
  });
}

function renderPreview(source) {
  currentSourcePreview = source;
  pageTitle.textContent = source.title || "Untitled";
  pageUrl.textContent = source.url || "";
  pageKind.textContent = source.kind === "pdf" ? "PDF" : "网页";
  pageLength.textContent = `${source.totalLength || source.length || 0} 字`;
  previewButton.disabled = !source.previewText && !source.excerpt;
}

function showSuccess(message) {
  result.hidden = false;
  result.className = "result success";
  result.textContent = message;
  animateResult("success");
}

function showError(error) {
  const code = error?.code ? `[${error.code}] ` : "";
  const message = error?.message || String(error || "Unknown error");
  result.hidden = false;
  result.className = "result error";
  result.textContent = `${code}${message}`;
  animateResult("error");
}

function hideResult() {
  result.hidden = true;
  result.textContent = "";
  result.className = "result";
}

function animateEntry() {
  if (!motion) return;
  motion.from(".header, .tabs", { y: -6, opacity: 0, duration: 0.28, stagger: 0.05, ease: "power2.out" });
  motion.from(".panel-jobs .jobs-header, .jobs-feed", { y: 8, opacity: 0, duration: 0.3, delay: 0.08, stagger: 0.06, ease: "power2.out" });
  motion.from("#panelClip .status-line, #panelClip .clip-stack .card, #panelClip .clip-actions", {
    y: 8,
    opacity: 0,
    duration: 0.32,
    delay: 0.06,
    stagger: 0.04,
    ease: "power2.out"
  });
  motion.from(".primary", { y: 6, opacity: 0, duration: 0.26, delay: 0.14, ease: "power2.out" });
}

function animatePreviewReady() {
  if (!motion) return;
  motion.fromTo(".meta span", { opacity: 0 }, { opacity: 1, duration: 0.2, stagger: 0.05, ease: "power2.out" });
}

function animateButtonPulse() {
  if (!motion) return;
  motion.fromTo(saveButton, { scale: 1 }, { scale: 0.985, duration: 0.12, yoyo: true, repeat: 1, ease: "power1.inOut" });
}

function animateResult(kind) {
  if (!motion) return;
  motion.fromTo(result, { y: 8, opacity: 0, scale: 0.985 }, { y: 0, opacity: 1, scale: 1, duration: 0.26, ease: "power2.out" });
  if (kind === "error") {
    motion.fromTo(result, { x: -4 }, { x: 0, duration: 0.24, ease: "elastic.out(1, 0.4)" });
  }
}

function cleanupPort() {
  try {
    savePort?.disconnect();
  } catch (_) {
    // Already disconnected.
  }
  savePort = null;
}

async function openOptions() {
  try {
    if (chrome.runtime.openOptionsPage) {
      await chrome.runtime.openOptionsPage();
      return;
    }
  } catch (_) {
    // Fall back below.
  }
  await chrome.tabs.create({ url: chrome.runtime.getURL("options.html") });
}

function extractJobId(detail) {
  const match = String(detail || "").match(/job_\d+_[a-z0-9]+/i);
  return match?.[0] || "unknown";
}
