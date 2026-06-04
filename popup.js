import {
  DEFAULT_SETTINGS,
  QUEUE_SAVE_STATE_KEY,
  QUEUE_STORAGE_KEY,
  estimateBatchModelInput,
  findQueueDuplicate,
  resolveMaxModelChars
} from "./core.js";
import {
  applyI18n,
  dateTimeLocale,
  formatErrorWithCode,
  formatJobStep,
  initI18n,
  t
} from "./i18n.js";

const pageTitle = document.querySelector("#pageTitle");
const pageUrl = document.querySelector("#pageUrl");
const pageKind = document.querySelector("#pageKind");
const pageLength = document.querySelector("#pageLength");
const statusText = document.querySelector("#statusText");
const saveButton = document.querySelector("#saveButton");
const toast = document.querySelector("#toast");
const TOAST_SUCCESS_MS = 4000;
const TOAST_ERROR_MS = 5500;
let toastHideTimer = null;
const optionsButton = document.querySelector("#optionsButton");
const targetButton = document.querySelector("#targetButton");
const targetButtonBadge = document.querySelector("#targetButtonBadge");
const panelTarget = document.querySelector("#panelTarget");
const targetSheetBack = document.querySelector("#targetSheetBack");
const targetSheetSummary = document.querySelector("#targetSheetSummary");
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
const contentSheetMeta = document.querySelector("#contentSheetMeta");
const contentSheetBody = document.querySelector("#contentSheetBody");
const contentSheetNote = document.querySelector("#contentSheetNote");
const contentSheetTitle = document.querySelector("#contentSheetTitle");
const subtabCurrent = document.querySelector("#subtabCurrent");
const subtabQueue = document.querySelector("#subtabQueue");
const viewCurrent = document.querySelector("#viewCurrent");
const viewQueue = document.querySelector("#viewQueue");
const queueBadge = document.querySelector("#queueBadge");
const queueFeed = document.querySelector("#queueFeed");
const queueList = document.querySelector("#queueList");
const queueCountLabel = document.querySelector("#queueCountLabel");
const queueInputEstimate = document.querySelector("#queueInputEstimate");
const addToQueueButton = document.querySelector("#addToQueueButton");
const saveAllButton = document.querySelector("#saveAllButton");
const clearQueueButton = document.querySelector("#clearQueueButton");
const JOBS_STORAGE_KEY = "clipperJobs";
const LAST_TARGET_STORAGE_KEY = "clipperLastTarget";
const motion = window.gsap;

const STATUS_LABEL = {
  running: () => t("statusRunning"),
  completed: () => t("statusCompleted"),
  failed: () => t("statusFailed")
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
let targetViewOpen = false;
let clipSubView = "current";
let clipQueue = [];
let queueBatchActive = false;
let previewingQueueItem = null;
let clearQueueConfirmPending = false;
let clearQueueConfirmTimer = null;
const CLEAR_QUEUE_CONFIRM_MS = 4000;

document.addEventListener("DOMContentLoaded", init);
previewButton.addEventListener("click", openContentSheet);
contentSheetBack?.addEventListener("click", closeContentSheet);
targetSheetBack?.addEventListener("click", closeTargetSheet);
targetButton?.addEventListener("click", openTargetSheet);
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (contentViewOpen) closeContentSheet();
  else if (targetViewOpen) closeTargetSheet();
});
saveButton.addEventListener("click", save);
addToQueueButton?.addEventListener("click", addCurrentToQueue);
saveAllButton?.addEventListener("click", saveAllQueue);
clearQueueButton?.addEventListener("click", clearQueue);
optionsButton.addEventListener("click", openOptions);
tabClip.addEventListener("click", () => switchPanel("clip"));
tabJobs.addEventListener("click", () => switchPanel("jobs"));
subtabCurrent?.addEventListener("click", () => switchClipSubView("current"));
subtabQueue?.addEventListener("click", () => switchClipSubView("queue"));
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
  const { uiLocale } = await chrome.storage.local.get("uiLocale");
  await initI18n(false, uiLocale);
  applyI18n();
  updateTargetButtonState();
  animateEntry();
  await loadCachedTarget();
  setPreviewLoading(true);
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTabId = tab?.id;
    pageTitle.textContent = tab?.title || t("currentTab");
    pageUrl.textContent = tab?.url || "";

    const response = await chrome.runtime.sendMessage({
      type: "PREVIEW_CURRENT_TAB",
      tabId: activeTabId
    });

    if (!response.ok) throw response.error;
    setPreviewLoading(false);
    renderPreview(response.result);
    animatePreviewReady();
    statusText.textContent = t("statusReadOk");
    await Promise.all([loadSpaces(false), refreshJobsUi(), refreshQueueUi()]);
  } catch (error) {
    setPreviewLoading(false);
    statusText.textContent = t("statusReadFail");
    previewButton.disabled = true;
    currentSourcePreview = null;
    showError(error);
  }
}

function setPreviewLoading(loading) {
  previewButton?.classList.toggle("is-loading", loading);
  if (loading && previewButton) {
    previewButton.disabled = true;
    previewButton.setAttribute("aria-disabled", "true");
  }
}

function hideMainPanelsForOverlay() {
  panelClip.hidden = true;
  panelJobs.hidden = true;
  tabClip.setAttribute("aria-hidden", "true");
  tabJobs.setAttribute("aria-hidden", "true");
  panelStage?.classList.add("is-overlay-open");
}

function restoreMainPanelsFromOverlay() {
  panelStage?.classList.remove("is-overlay-open");
  tabClip.removeAttribute("aria-hidden");
  tabJobs.removeAttribute("aria-hidden");
  syncActivePanel();
}

function hasViewablePreview(source) {
  if (!source) return false;
  const body = String(source.previewText || source.excerpt || "").trim();
  if (body.length > 0) return true;
  return Number(source.totalLength || source.length || 0) > 0;
}

async function openContentSheet(source = currentSourcePreview) {
  let payload = source;
  if (!hasViewablePreview(payload) && activeTabId) {
    try {
      const response = await chrome.runtime.sendMessage({
        type: "PREVIEW_CURRENT_TAB",
        tabId: activeTabId
      });
      if (response?.ok) {
        payload = response.result;
        currentSourcePreview = payload;
        renderPreview(payload);
      }
    } catch (error) {
      showError(error);
      return;
    }
  }
  if (!hasViewablePreview(payload)) return;
  if (targetViewOpen) closeTargetSheet();

  contentSheetTitle.textContent = payload.title || t("contentDefaultTitle");
  contentSheetMeta.textContent = formatSheetMeta(payload);
  contentSheetBody.textContent = payload.previewText || payload.excerpt || t("noBody");
  contentSheetNote.textContent = formatSheetNote(payload);
  contentSheetBody.scrollTop = 0;

  contentViewOpen = true;
  hideMainPanelsForOverlay();
  contentSheet.hidden = false;
  contentSheetBack?.focus();
}

function closeContentSheet() {
  if (!contentViewOpen) return;
  contentViewOpen = false;
  contentSheet.hidden = true;
  restoreMainPanelsFromOverlay();
  previewButton?.focus();
}

function openTargetSheet() {
  if (contentViewOpen) closeContentSheet();
  updateTargetButtonState();
  targetViewOpen = true;
  hideMainPanelsForOverlay();
  panelTarget.hidden = false;
  targetSheetBack?.focus();
  if (!catalogSpaces.length && !targetsLoading) {
    loadSpaces(false).catch((error) => showError(error));
  }
}

function closeTargetSheet() {
  if (!targetViewOpen) return;
  targetViewOpen = false;
  panelTarget.hidden = true;
  restoreMainPanelsFromOverlay();
  updateTargetButtonState();
  targetButton?.focus();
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
  parts.push(source.kind === "pdf" ? t("kindPdf") : t("kindWeb"));
  parts.push(t("charCount", String(source.totalLength || source.length || 0)));
  if (source.url) parts.push(source.url);
  return parts.join(" · ");
}

function formatSheetNote(source) {
  const preview = String(source.previewLength || 0);
  const total = String(source.totalLength || 0);
  if (source.excerpt) {
    const excerptNote = t("sheetNoteExcerpt", source.excerpt);
    if (source.isTruncated) {
      return t("sheetNoteTruncatedPopup", excerptNote, preview, total);
    }
    return t("sheetNoteFullPopup", excerptNote);
  }
  if (source.isTruncated) {
    return t("sheetNoteTruncated", preview, total);
  }
  return t("sheetNoteDefault");
}

async function loadSpaces(force = false) {
  if (targetsLoading && !force) return;
  targetsLoading = true;
  setTargetHint("");
  refreshTargetsButton.disabled = true;
  spaceSelect.disabled = true;
  typeSelect.disabled = true;
  templateSelect.disabled = true;
  fillSelect(spaceSelect, [], "", () => "", () => (force ? t("loading") : t("loadingSpaces")));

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
      setTargetHint(t("targetNoSpaces"));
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
    updateTargetButtonState();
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
  fillSelect(typeSelect, [], "", () => "", () => t("loadingTypes"));
  fillSelect(templateSelect, [], "", () => "", () => t("selectTypeFirst"));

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
      setTargetHint(t("targetNoTypes"));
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
  fillSelect(templateSelect, [], "", () => "", () => t("loadingTemplates"));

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
    fillSelect(templateSelect, [], "", () => "", () => t("statusReadFail"));
    templateSelect.disabled = true;
  } finally {
    updateSaveState();
  }
}

function resetTypeAndTemplate(keepSpace = false) {
  if (!keepSpace) {
    fillSelect(typeSelect, [], "", () => "", () => t("selectSpaceFirst"));
    typeSelect.disabled = true;
  }
  fillSelect(templateSelect, [], "", () => "", () => t("selectTypeFirst"));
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
  return type.name || type.key || t("optionsModelUnnamed");
}

function fillSelect(select, items, selectedValue, getValue, getLabel, allowEmpty = false) {
  select.textContent = "";
  if (allowEmpty) {
    const empty = document.createElement("option");
    empty.value = "";
    empty.textContent = t("noTemplate");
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

function formatTargetSummary() {
  const target = readTarget();
  if (!target.spaceId || !target.typeId) return "";
  const parts = [
    target.spaceName,
    formatTypeLabel({ name: target.typeName, key: target.typeKey })
  ];
  if (target.templateName) parts.push(target.templateName);
  return parts.filter(Boolean).join(" · ");
}

function updateTargetButtonState() {
  const targetReady = Boolean(spaceSelect.value && typeSelect.value && !targetsLoading);
  targetButton?.classList.toggle("needs-attention", !targetReady);
  targetButtonBadge?.classList.toggle("is-on", !targetReady);

  const summary = formatTargetSummary();
  if (targetSheetSummary) {
    targetSheetSummary.hidden = !summary;
    targetSheetSummary.textContent = summary;
  }

  const baseLabel = t("openTarget");
  const label = summary ? `${baseLabel}: ${summary}` : baseLabel;
  targetButton?.setAttribute("title", label);
  targetButton?.setAttribute("aria-label", label);
}

function updateSaveState() {
  const targetReady = Boolean(spaceSelect.value && typeSelect.value && !targetsLoading);
  const pageReady = Boolean(currentSourcePreview?.url);
  const inQueue = pageReady && Boolean(findQueueDuplicate(clipQueue, currentSourcePreview.url));

  // Save actions only need a readable page / non-empty queue; missing target is handled on click.
  saveButton.disabled = !pageReady || queueBatchActive;
  saveAllButton.disabled = !clipQueue.length || queueBatchActive;
  clearQueueButton.disabled = !clipQueue.length || queueBatchActive;
  addToQueueButton.disabled = !pageReady || inQueue || queueBatchActive;

  if (addToQueueButton) {
    addToQueueButton.title = inQueue ? t("error_QUEUE_DUPLICATE") : t("addToQueue");
  }
  if (saveButton) {
    if (queueBatchActive) {
      saveButton.title = t("saveDisabledQueueBusy");
    } else if (!pageReady) {
      saveButton.title = t("saveDisabledNoPage");
    } else if (!targetReady) {
      saveButton.title = t("saveDisabledNeedTarget");
    } else {
      saveButton.title = t("saveToAnytype");
    }
  }

  updateTargetButtonState();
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
    setTargetHint(t("targetApiKeyHint"));
    return;
  }
  setTargetHint(formatErrorWithCode(error));
}

function switchClipSubView(name) {
  if (contentViewOpen) closeContentSheet();
  if (targetViewOpen) closeTargetSheet();
  if (clipSubView === name) return;
  clipSubView = name;
  const isCurrent = name === "current";
  subtabCurrent?.classList.toggle("is-active", isCurrent);
  subtabQueue?.classList.toggle("is-active", !isCurrent);
  subtabCurrent?.setAttribute("aria-selected", String(isCurrent));
  subtabQueue?.setAttribute("aria-selected", String(!isCurrent));
  viewCurrent?.classList.toggle("is-active", isCurrent);
  viewQueue?.classList.toggle("is-active", !isCurrent);
  viewCurrent.hidden = !isCurrent;
  viewQueue.hidden = isCurrent;
}

async function refreshQueueUi() {
  const response = await chrome.runtime.sendMessage({ type: "QUEUE_LIST" });
  if (!response.ok) throw response.error;
  clipQueue = response.result.queue || [];
  queueBatchActive = Boolean(response.result.saveState);
  renderQueue(clipQueue);
  updateSaveState();

  const stored = await chrome.storage.local.get(QUEUE_SAVE_STATE_KEY);
  applyQueueSaveState(stored[QUEUE_SAVE_STATE_KEY] || {});
}

function updateQueueBadge(count) {
  const show = count > 0;
  queueBadge?.classList.toggle("is-on", show);
  if (queueBadge) queueBadge.textContent = show ? String(count) : "";
}

async function loadMaxModelChars() {
  const stored = await chrome.storage.local.get("maxModelChars");
  return resolveMaxModelChars({ ...DEFAULT_SETTINGS, ...stored });
}

async function updateQueueInputEstimate(queue) {
  if (!queueInputEstimate) return;
  if (!queue.length) {
    queueInputEstimate.hidden = true;
    queueInputEstimate.textContent = "";
    queueInputEstimate.classList.remove("is-truncated");
    return;
  }

  const maxChars = await loadMaxModelChars();
  const stats = estimateBatchModelInput(
    queue.map((item) => item.length || 0),
    maxChars
  );
  queueInputEstimate.hidden = false;
  queueInputEstimate.textContent = t(
    "queueInputEstimate",
    formatNumber(stats.totalChars),
    formatNumber(stats.estimatedTokens),
    formatNumber(stats.modelChars)
  );
  queueInputEstimate.classList.toggle("is-truncated", stats.truncated);
}

function formatNumber(value) {
  const n = Number(value) || 0;
  if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function renderQueue(queue) {
  updateQueueBadge(queue.length);
  queueFeed?.classList.toggle("is-empty", queue.length === 0);
  if (queueCountLabel) {
    queueCountLabel.textContent =
      queue.length === 0 ? t("queueCountZero") : t("queueCount", String(queue.length));
  }
  updateQueueInputEstimate(queue).catch(console.error);
  if (!queueList) return;
  queueList.textContent = "";
  for (const item of queue) {
    queueList.append(buildQueueItem(item));
  }
}

function buildQueueItem(item) {
  const row = document.createElement("article");
  row.className = "queue-item";
  row.setAttribute("role", "listitem");

  const rail = document.createElement("div");
  rail.className = "queue-rail";
  rail.setAttribute("aria-hidden", "true");

  const main = document.createElement("div");
  main.className = "queue-main";
  const title = document.createElement("h3");
  title.className = "queue-title";
  title.textContent = item.title || t("untitled");
  const meta = document.createElement("p");
  meta.className = "queue-meta";
  const kind = item.kind === "pdf" ? t("kindPdf") : t("kindWeb");
  meta.textContent = [kind, t("charCount", String(item.length || 0)), formatQueueHost(item.url)].filter(Boolean).join(" · ");

  main.append(title, meta);

  const actions = document.createElement("div");
  actions.className = "queue-actions";
  const previewBtn = document.createElement("button");
  previewBtn.type = "button";
  previewBtn.className = "text-button";
  previewBtn.textContent = t("queuePreview");
  previewBtn.addEventListener("click", () => previewQueueItem(item));
  const removeBtn = document.createElement("button");
  removeBtn.type = "button";
  removeBtn.className = "text-button";
  removeBtn.textContent = t("queueRemove");
  removeBtn.setAttribute("aria-label", t("queueRemoveAria", item.title || item.url || ""));
  removeBtn.addEventListener("click", () => removeQueueItem(item.id));

  actions.append(previewBtn, removeBtn);
  row.append(rail, main, actions);
  return row;
}

function formatQueueHost(url) {
  try {
    return new URL(url).hostname;
  } catch (_) {
    return "";
  }
}

async function addCurrentToQueue() {
  hideResult();
  addToQueueButton.disabled = true;
  try {
    const response = await chrome.runtime.sendMessage({
      type: "QUEUE_ADD",
      tabId: activeTabId
    });
    if (!response.ok) throw response.error;
    clipQueue = response.result.queue || [];
    renderQueue(clipQueue);
    statusText.textContent = t("queueAdded");
    showSuccess(t("queueAdded"));
    switchClipSubView("queue");
  } catch (error) {
    showError(error);
  } finally {
    updateSaveState();
  }
}

async function removeQueueItem(id) {
  const response = await chrome.runtime.sendMessage({ type: "QUEUE_REMOVE", id });
  if (!response.ok) {
    showError(response.error);
    return;
  }
  clipQueue = response.result.queue || [];
  renderQueue(clipQueue);
  updateSaveState();
}

function resetClearQueueConfirm() {
  clearQueueConfirmPending = false;
  if (clearQueueConfirmTimer) {
    clearTimeout(clearQueueConfirmTimer);
    clearQueueConfirmTimer = null;
  }
  if (!clearQueueButton) return;
  clearQueueButton.classList.remove("is-confirm");
  clearQueueButton.textContent = t("clearQueue");
  clearQueueButton.removeAttribute("aria-label");
}

function armClearQueueConfirm() {
  clearQueueConfirmPending = true;
  clearQueueButton.classList.add("is-confirm");
  clearQueueButton.textContent = t("clearQueuePending");
  clearQueueButton.setAttribute("aria-label", t("clearQueueConfirm"));
  if (clearQueueConfirmTimer) clearTimeout(clearQueueConfirmTimer);
  clearQueueConfirmTimer = setTimeout(resetClearQueueConfirm, CLEAR_QUEUE_CONFIRM_MS);
}

async function clearQueue() {
  if (!clipQueue.length) return;

  // Extension popups cannot show window.confirm — use a two-tap confirm instead.
  if (!clearQueueConfirmPending) {
    armClearQueueConfirm();
    return;
  }

  resetClearQueueConfirm();
  const response = await chrome.runtime.sendMessage({ type: "QUEUE_CLEAR" });
  if (!response.ok) {
    showError(response.error);
    return;
  }
  clipQueue = [];
  renderQueue(clipQueue);
  hideResult();
  statusText.textContent = t("statusReadOk");
  updateSaveState();
}

async function previewQueueItem(item) {
  previewingQueueItem = item;
  try {
    const response = await chrome.runtime.sendMessage({ type: "QUEUE_PREVIEW", item });
    if (!response.ok) throw response.error;
    openContentSheet(response.result);
  } catch (error) {
    showError(error);
  }
}

async function saveAllQueue() {
  const target = readTarget();
  if (!target.spaceId || !target.typeId) {
    openTargetSheet();
    showError({ code: "TARGET_INCOMPLETE", message: t("error_TARGET_INCOMPLETE") });
    return;
  }
  if (!clipQueue.length) {
    showError({ code: "QUEUE_EMPTY", message: t("error_QUEUE_EMPTY") });
    return;
  }

  hideResult();
  queueBatchActive = true;
  updateSaveState();
  saveAllButton.textContent = t("savingAll");
  statusText.textContent = t("savingAll");

  try {
    await persistLastTarget();
    const response = await chrome.runtime.sendMessage({ type: "QUEUE_SAVE_ALL", target });
    if (!response.ok) throw response.error;
    const summary = response.result;
    clipQueue = [];
    renderQueue(clipQueue);
    await refreshJobsUi();
    const used = String(summary.sourceCount || 0);
    const failed = String(summary.failed || 0);
    if (summary.failed > 0) {
      statusText.textContent = t("batchSavePartial", used, failed);
      showToast(t("batchSavePartial", used, failed), "error");
      switchPanel("jobs");
    } else {
      statusText.textContent = t("batchSaveSuccess", used);
      showSuccess(t("batchSaveSuccess", used));
    }
  } catch (error) {
    statusText.textContent = t("statusSaveFail");
    showError(error);
  } finally {
    queueBatchActive = false;
    saveAllButton.textContent = t("saveAll");
    updateSaveState();
    const stored = await chrome.storage.local.get(QUEUE_SAVE_STATE_KEY);
    applyQueueSaveState(stored[QUEUE_SAVE_STATE_KEY] || {});
  }
}

function applyQueueSaveState(state) {
  if (state?.running) {
    queueBatchActive = true;
    statusText.textContent = t(
      "queueSaveProgress",
      String(state.index || 0),
      String(state.total || 0),
      state.title || ""
    );
    saveAllButton.textContent = t("savingAll");
  }
  updateSaveState();
}

function switchPanel(name) {
  if (contentViewOpen) closeContentSheet();
  if (targetViewOpen) closeTargetSheet();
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
  if (area !== "local") return;
  if (changes.uiLocale) {
    refreshLocaleUi().catch(console.error);
  }
  if (changes[JOBS_STORAGE_KEY]) {
    const jobs = Array.isArray(changes[JOBS_STORAGE_KEY].newValue) ? changes[JOBS_STORAGE_KEY].newValue : [];
    updateJobsBadge(jobs);
    renderJobs(jobs);
  }
  if (changes[QUEUE_STORAGE_KEY]) {
    clipQueue = Array.isArray(changes[QUEUE_STORAGE_KEY].newValue) ? changes[QUEUE_STORAGE_KEY].newValue : [];
    renderQueue(clipQueue);
    if (!clipQueue.length) resetClearQueueConfirm();
    updateSaveState();
  }
  if (changes.maxModelChars) {
    updateQueueInputEstimate(clipQueue).catch(console.error);
  }
  if (changes[QUEUE_SAVE_STATE_KEY]) {
    applyQueueSaveState(changes[QUEUE_SAVE_STATE_KEY].newValue || {});
  }
}

async function refreshLocaleUi() {
  const { uiLocale } = await chrome.storage.local.get("uiLocale");
  await initI18n(true, uiLocale);
  applyI18n();
  saveButton.textContent = t("saveToAnytype");
  addToQueueButton.textContent = t("addToQueue");
  saveAllButton.textContent = queueBatchActive ? t("savingAll") : t("saveAll");
  if (!clearQueueConfirmPending) {
    clearQueueButton.textContent = t("clearQueue");
  }
  if (currentSourcePreview) renderPreview(currentSourcePreview);
  renderQueue(clipQueue);
  if (!targetsLoading) {
    const spacePh = spaceSelect.value ? null : t("loadingSpaces");
    const typePh = typeSelect.value ? null : t("selectSpaceFirst");
    const tplPh = templateSelect.value ? null : t("selectTypeFirst");
    if (spacePh && spaceSelect.options[0]) spaceSelect.options[0].textContent = spacePh;
    if (typePh && typeSelect.options[0]) typeSelect.options[0].textContent = typePh;
    if (tplPh && templateSelect.options[0]) templateSelect.options[0].textContent = tplPh;
  }
  await refreshJobsUi();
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
  if (jobsCount) {
    jobsCount.textContent = String(jobs.length);
    jobsCount.setAttribute("aria-label", `${t("jobsCountAria")}: ${jobs.length}`);
  }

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
  title.textContent = job.title || t("untitled");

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
  const kind = job.kind === "pdf" ? t("kindPdf") : job.kind ? t("kindWeb") : "";
  if (kind) parts.push(kind);
  return parts.join(" · ") || "—";
}

function formatJobTimeLabel(job) {
  const time = formatTime(job.createdAt);
  if (time) return time;
  const label = STATUS_LABEL[job.status];
  return label ? label() : "";
}

function formatJobDetail(job) {
  if (job.status === "failed") {
    if (job.error) return formatErrorWithCode(job.error);
    return job.detail || t("jobFailed");
  }
  if (job.status === "completed") return t("jobCompleted");
  const stepLabel = formatJobStep(job);
  if (stepLabel) return stepLabel;
  return job.detail || t("jobPending");
}

function formatTime(iso) {
  try {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleString(dateTimeLocale(), {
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
    openTargetSheet();
    showError({ code: "TARGET_INCOMPLETE", message: t("error_TARGET_INCOMPLETE") });
    return;
  }

  hideResult();
  saveButton.disabled = true;
  saveButton.textContent = t("saving");
  saveButton.classList.add("is-armed");
  animateButtonPulse();
  saveStarted = false;
  statusText.textContent = t("statusSubmitting");

  try {
    await persistLastTarget();
    const response = await saveWithProgress(activeTabId, target);
    showSuccess(
      t(
        "saveSuccess",
        target.spaceName,
        formatTypeLabel({ name: target.typeName, key: target.typeKey })
      )
    );
    statusText.textContent = t("statusSubmitted");
    await refreshJobsUi();
  } catch (error) {
    statusText.textContent = t("statusSaveFail");
    showError(error);
  } finally {
    saveButton.textContent = t("saveToAnytype");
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
  pageTitle.textContent = source.title || t("untitled");
  pageUrl.textContent = source.url || "";
  pageKind.textContent = source.kind === "pdf" ? t("kindPdf") : t("kindWeb");
  pageLength.textContent = t("charCount", String(source.totalLength || source.length || 0));
  previewButton.disabled = !hasViewablePreview(source);
  previewButton.setAttribute("aria-disabled", String(previewButton.disabled));
  updateSaveState();
}

function showToast(message, kind = "success") {
  if (!toast) return;
  if (toastHideTimer) {
    clearTimeout(toastHideTimer);
    toastHideTimer = null;
  }

  toast.hidden = false;
  toast.className = `toast is-visible is-${kind}`;
  toast.textContent = message;
  animateToastIn(kind);

  const delay = kind === "error" ? TOAST_ERROR_MS : TOAST_SUCCESS_MS;
  toastHideTimer = setTimeout(() => hideToast(), delay);
}

function hideToast() {
  if (!toast) return;
  if (toastHideTimer) {
    clearTimeout(toastHideTimer);
    toastHideTimer = null;
  }
  animateToastOut(() => {
    toast.hidden = true;
    toast.textContent = "";
    toast.className = "toast";
    toast.style.transform = "";
    toast.style.opacity = "";
  });
}

function showSuccess(message) {
  showToast(message, "success");
}

function showError(error) {
  showToast(formatErrorWithCode(error), "error");
}

function hideResult() {
  hideToast();
}

function animateEntry() {
  if (!motion) return;
  motion.from(".header, .tabs", { y: -6, opacity: 0, duration: 0.28, stagger: 0.05, ease: "power2.out" });
  motion.from(".panel-jobs .jobs-header, .jobs-feed", { y: 8, opacity: 0, duration: 0.3, delay: 0.08, stagger: 0.06, ease: "power2.out" });
  motion.from("#panelClip .status-line, #panelClip .preview, #panelClip .clip-actions", {
    y: 8,
    opacity: 0,
    duration: 0.32,
    delay: 0.06,
    stagger: 0.04,
    ease: "power2.out"
  });
  motion.from(".primary", { y: 6, opacity: 0, duration: 0.26, delay: 0.14, ease: "power2.out" });
  motion.to(".ambient", {
    x: -12,
    y: 10,
    scale: 1.08,
    duration: 4.6,
    repeat: -1,
    yoyo: true,
    ease: "sine.inOut"
  });
}

function animatePreviewReady() {
  if (!motion) return;
  const scanline = previewButton?.querySelector(".scanline");
  if (scanline) {
    motion.set(scanline, { x: "0%", opacity: 0 });
    motion.fromTo(
      scanline,
      { x: "0%", opacity: 0 },
      { x: "360%", opacity: 1, duration: 0.72, ease: "power2.out" }
    );
  }
  motion.fromTo("#pageKind, #pageLength", { y: 4, opacity: 0 }, { y: 0, opacity: 1, duration: 0.22, stagger: 0.05, ease: "power2.out" });
  motion.fromTo("#pageTitle", { y: 6, opacity: 0 }, { y: 0, opacity: 1, duration: 0.28, ease: "power2.out" });
}

function animateButtonPulse() {
  if (!motion) return;
  motion.fromTo(saveButton, { scale: 1 }, { scale: 0.985, duration: 0.12, yoyo: true, repeat: 1, ease: "power1.inOut" });
}

function animateToastIn(kind) {
  if (!motion || !toast) {
    if (toast) {
      toast.style.transform = "translateY(0)";
      toast.style.opacity = "1";
    }
    return;
  }
  motion.killTweensOf(toast);
  motion.fromTo(
    toast,
    { y: -14, opacity: 0 },
    { y: 0, opacity: 1, duration: 0.32, ease: "power3.out" }
  );
  if (kind === "error") {
    motion.fromTo(toast, { x: -5 }, { x: 0, duration: 0.22, ease: "elastic.out(1, 0.45)" });
  }
}

function animateToastOut(done) {
  if (!motion || !toast) {
    done?.();
    return;
  }
  motion.killTweensOf(toast);
  motion.to(toast, {
    y: -12,
    opacity: 0,
    duration: 0.24,
    ease: "power2.in",
    onComplete: () => {
      toast.style.transform = "";
      toast.style.opacity = "";
      done?.();
    }
  });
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
