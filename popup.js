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

let activeTabId = null;
let savePort = null;

const SAVE_STEPS = [
  { id: "settings", label: "读取配置" },
  { id: "tab", label: "读取当前标签页" },
  { id: "extract", label: "抽取内容" },
  { id: "model", label: "调用模型" },
  { id: "parse_model", label: "解析模型输出" },
  { id: "mcp_init", label: "初始化 Anytype MCP" },
  { id: "mcp_tool", label: "写入 Anytype" },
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
  statusText.textContent = "开始处理";

  try {
    const response = await saveWithProgress(activeTabId);
    const objectId = response.result.objectId || "已创建";
    showSuccess(`已写入 Anytype：${objectId}`);
    statusText.textContent = "保存完成";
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
        return;
      }

      if (message.type === "DONE") {
        renderProgress("done", "Anytype Paper 创建完成");
        cleanupPort();
        resolve({ result: message.result });
        return;
      }

      if (message.type === "ERROR") {
        markProgressError(message.error);
        cleanupPort();
        reject(message.error);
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
  if (stepId === "model_prepare") return "model";
  if (stepId === "model_done" || stepId === "anytype") return "mcp_init";
  if (stepId === "mcp_retry") return "mcp_init";
  return SAVE_STEPS.some((step) => step.id === stepId) ? stepId : "model";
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
