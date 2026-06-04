const pageTitle = document.querySelector("#pageTitle");
const pageUrl = document.querySelector("#pageUrl");
const pageKind = document.querySelector("#pageKind");
const pageLength = document.querySelector("#pageLength");
const statusText = document.querySelector("#statusText");
const saveButton = document.querySelector("#saveButton");
const result = document.querySelector("#result");
const optionsButton = document.querySelector("#optionsButton");
const JOBS_STORAGE_KEY = "clipperJobs";
const motion = window.gsap;

let activeTabId = null;
let savePort = null;
let saveStarted = false;

document.addEventListener("DOMContentLoaded", init);
saveButton.addEventListener("click", save);
optionsButton.addEventListener("click", openOptions);

async function init() {
  animateEntry();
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
    await renderLatestJob();
  } catch (error) {
    statusText.textContent = "读取失败";
    showError(error);
  }
}

async function save() {
  hideResult();
  saveButton.disabled = true;
  saveButton.textContent = "提交中...";
  saveButton.classList.add("is-armed");
  animateButtonPulse();
  saveStarted = false;
  statusText.textContent = "正在提交给后台";

  try {
    const response = await saveWithProgress(activeTabId);
    const jobId = response.result.jobId || "unknown";
    showSuccess(`已提交后台处理\nJob: ${jobId}\n可以关闭弹窗，完成后会写入 Anytype。`);
    statusText.textContent = "已提交";
  } catch (error) {
    statusText.textContent = "保存失败";
    showError(error);
  } finally {
    saveButton.disabled = false;
    saveButton.textContent = "保存为 Paper";
    saveButton.classList.remove("is-armed");
  }
}

function saveWithProgress(tabId) {
  return new Promise((resolve, reject) => {
    savePort = chrome.runtime.connect({ name: "paper-save" });

    savePort.onMessage.addListener((message) => {
      if (message.type === "PROGRESS") {
        if (message.step === "job_started" && !saveStarted) {
          saveStarted = true;
          saveButton.disabled = false;
          saveButton.textContent = "保存为 Paper";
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
      if (chrome.runtime.lastError) {
        if (!saveStarted) {
          reject({
            code: "BACKGROUND_DISCONNECTED",
            message: chrome.runtime.lastError.message
          });
        }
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
  motion.from(".header", { y: -10, opacity: 0, duration: 0.34, ease: "power2.out" });
  motion.from(".preview", { y: 14, opacity: 0, duration: 0.42, delay: 0.08, ease: "power3.out" });
  motion.from(".primary", { y: 10, opacity: 0, duration: 0.32, delay: 0.16, ease: "power2.out" });
  motion.to(".ambient", {
    x: -18,
    y: 16,
    scale: 1.1,
    duration: 4.8,
    repeat: -1,
    yoyo: true,
    ease: "sine.inOut"
  });
}

function animatePreviewReady() {
  if (!motion) return;
  motion.fromTo(".scanline", { x: "0%", opacity: 0 }, { x: "360%", opacity: 1, duration: 0.7, ease: "power2.out" });
  motion.fromTo(".meta span", { y: 5, opacity: 0 }, { y: 0, opacity: 1, duration: 0.22, stagger: 0.04, ease: "power2.out" });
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
