const pageTitle = document.querySelector("#pageTitle");
const pageUrl = document.querySelector("#pageUrl");
const pageKind = document.querySelector("#pageKind");
const pageLength = document.querySelector("#pageLength");
const statusText = document.querySelector("#statusText");
const saveButton = document.querySelector("#saveButton");
const result = document.querySelector("#result");
const optionsButton = document.querySelector("#optionsButton");

let activeTabId = null;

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
  saveButton.disabled = true;
  saveButton.textContent = "处理中...";
  statusText.textContent = "正在生成 Paper";

  try {
    const response = await chrome.runtime.sendMessage({
      type: "SAVE_CURRENT_TAB",
      tabId: activeTabId
    });

    if (!response.ok) throw response.error;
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
