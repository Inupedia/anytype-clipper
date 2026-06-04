const pageTitle = document.querySelector("#pageTitle");
const pageUrl = document.querySelector("#pageUrl");
const pageKind = document.querySelector("#pageKind");
const pageLength = document.querySelector("#pageLength");
const statusText = document.querySelector("#statusText");
const saveButton = document.querySelector("#saveButton");
const result = document.querySelector("#result");
const optionsButton = document.querySelector("#optionsButton");
const progressPanel = document.querySelector("#progressPanel");
const progressSteps = document.querySelector("#progressSteps");
const JOBS_STORAGE_KEY = "clipperJobs";

let activeTabId = null;
let savePort = null;
let saveStarted = false;

const SAVE_STEPS = [
  { id: "settings", label: "读取配置" },
  { id: "tab", label: "读取当前标签页" },
  { id: "extract", label: "抽取内容" },
  { id: "job_started", label: "启动后台任务" },
  { id: "model", label: "调用模型" },
  { id: "mcp_init", label: "连接 Anytype MCP" },
  { id: "mcp_tool", label: "创建 Paper" },
  { id: "done", label: "完成" }
];

document.addEventListener("DOMContentLoaded", init);
saveButton.addEventListener("click", save);
optionsButton.addEventListener("click", openOptions);

async function init() {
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
    statusText.textContent = "已读取当前内容";
    await renderLatestJob();
  } catch (error) {
    statusText.textContent = "读取失败";
    showError(error);
  }
}

async function save() {
  hideResult();
  resetProgress();
  saveButton.disabled = true;
  saveButton.textContent = "处理中...";
  saveStarted = false;
  statusText.textContent = "开始处理";

  try {
    const response = await saveWithProgress(activeTabId);
    const jobId = response.result.jobId || "unknown";
    showSuccess(`已启动后台任务\nJob: ${jobId}\n模型会通过 Cherry Studio 的 provider/token 调用，完成后写入 Anytype。`);
    statusText.textContent = "已启动后台任务";
  } catch (error) {
    statusText.textContent = "保存失败";
    showError(error);
  } finally {
    saveButton.disabled = false;
    saveButton.textContent = "保存为 Paper";
  }
}

function saveWithProgress(tabId) {
  return new Promise((resolve, reject) => {
    savePort = chrome.runtime.connect({ name: "paper-save" });

    savePort.onMessage.addListener((message) => {
      if (message.type === "PROGRESS") {
        renderProgress(message.step, message.detail);
        if (message.step === "job_started" && !saveStarted) {
          saveStarted = true;
          saveButton.disabled = false;
          saveButton.textContent = "保存为 Paper";
          resolve({ result: { jobId: extractJobId(message.detail) } });
        }
        return;
      }

      if (message.type === "DONE") {
        const objectId = message.result?.objectId || "unknown";
        renderProgress("done", `Anytype Paper 创建完成：${objectId}`);
        showSuccess(`Anytype Paper 创建完成\nJob: ${message.result?.jobId || "unknown"}\nObject: ${objectId}`);
        cleanupPort();
        if (!saveStarted) resolve({ result: message.result });
        return;
      }

      if (message.type === "ERROR") {
        markProgressError(message.error);
        showError(message.error);
        cleanupPort();
        if (!saveStarted) reject(message.error);
      }
    });

    savePort.onDisconnect.addListener(() => {
      if (chrome.runtime.lastError) {
        markProgressError({ message: chrome.runtime.lastError.message });
        reject({
          code: "BACKGROUND_DISCONNECTED",
          message: chrome.runtime.lastError.message
        });
      }
    });

    savePort.postMessage({
      type: "START_SAVE",
      tabId
    });
  });
}

function renderPreview(source) {
  pageTitle.textContent = source.title || "Untitled";
  pageUrl.textContent = source.url || "";
  pageKind.textContent = source.kind === "pdf" ? "PDF" : "网页";
  pageLength.textContent = `${source.length || 0} 字`;
}

function showSuccess(message) {
  result.hidden = false;
  result.className = "result success";
  result.textContent = message;
}

function showError(error) {
  const code = error?.code ? `[${error.code}] ` : "";
  const message = error?.message || String(error || "Unknown error");
  result.hidden = false;
  result.className = "result error";
  result.textContent = `${code}${message}`;
}

function hideResult() {
  result.hidden = true;
  result.textContent = "";
  result.className = "result";
}

function resetProgress() {
  progressPanel.hidden = false;
  progressSteps.textContent = "";
  for (const step of SAVE_STEPS) {
    const item = document.createElement("li");
    item.className = "progress-step";
    item.dataset.step = step.id;
    item.innerHTML = `<span class="progress-dot"></span><div><div>${step.label}</div><div class="progress-detail"></div></div>`;
    progressSteps.append(item);
  }
}

function renderProgress(stepId, detail = "") {
  const normalizedStep = normalizeProgressStep(stepId);
  const stepIndex = SAVE_STEPS.findIndex((step) => step.id === normalizedStep);

  for (const item of progressSteps.querySelectorAll(".progress-step")) {
    const itemIndex = SAVE_STEPS.findIndex((step) => step.id === item.dataset.step);
    item.classList.remove("running", "done", "error");
    if (itemIndex < stepIndex) item.classList.add("done");
    if (itemIndex === stepIndex) item.classList.add(normalizedStep === "done" ? "done" : "running");
  }

  const current = progressSteps.querySelector(`[data-step="${normalizedStep}"]`);
  if (current) {
    current.querySelector(".progress-detail").textContent = detail || "";
  }
  statusText.textContent = detail || SAVE_STEPS[stepIndex]?.label || "处理中";
}

function markProgressError(error) {
  const running = progressSteps.querySelector(".progress-step.running");
  if (running) {
    running.classList.remove("running");
    running.classList.add("error");
    running.querySelector(".progress-detail").textContent = error?.message || "处理失败";
  }
}

function normalizeProgressStep(stepId) {
  if (stepId === "extract_done") return "extract";
  if (stepId === "model_prepare" || stepId === "parse_model") return "model";
  if (stepId === "mcp_retry") return "mcp_init";
  return SAVE_STEPS.some((step) => step.id === stepId) ? stepId : "mcp_tool";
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
    // Fall back below. Some Chromium builds fail silently from extension popups.
  }

  await chrome.tabs.create({
    url: chrome.runtime.getURL("options.html")
  });
}

async function renderLatestJob() {
  const stored = await chrome.storage.local.get(JOBS_STORAGE_KEY);
  const latest = Array.isArray(stored[JOBS_STORAGE_KEY]) ? stored[JOBS_STORAGE_KEY][0] : null;
  if (!latest) return;

  const statusMap = {
    running: "处理中",
    completed: "已完成",
    failed: "失败"
  };
  const message = [
    `最近任务：${statusMap[latest.status] || latest.status}`,
    `Job: ${latest.id}`,
    latest.title ? `Title: ${latest.title}` : "",
    latest.detail ? `Status: ${latest.detail}` : ""
  ].filter(Boolean).join("\n");

  if (latest.status === "failed") {
    showError({ code: latest.error?.code || "JOB_FAILED", message });
  } else {
    showSuccess(message);
  }
}

function extractJobId(detail) {
  const match = String(detail || "").match(/job_\d+_[a-z0-9]+/i);
  return match?.[0] || "unknown";
}
