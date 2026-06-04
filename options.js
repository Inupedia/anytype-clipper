const CHERRY_DEFAULTS = {
  cherryBaseUrl: "http://127.0.0.1:23333",
  apiKey: "",
  model: "silicon:Qwen/Qwen3.5-397B-A17B"
};

const form = document.querySelector("#optionsForm");
const statusNode = document.querySelector("#status");
const resetButton = document.querySelector("#resetButton");
const modelSelect = document.querySelector("#modelSelect");
const refreshModelsButton = document.querySelector("#refreshModelsButton");
const modelHint = document.querySelector("#modelHint");

document.addEventListener("DOMContentLoaded", init);
form.addEventListener("submit", save);
resetButton.addEventListener("click", reset);
refreshModelsButton.addEventListener("click", () => loadModels(true));

let preferredModelId = "";

async function init() {
  const stored = await chrome.storage.local.get(Object.keys(CHERRY_DEFAULTS));
  preferredModelId = stored.model || CHERRY_DEFAULTS.model || "";
  for (const [key, value] of Object.entries(CHERRY_DEFAULTS)) {
    if (key === "model") continue;
    const input = form.elements[key];
    if (input) input.value = stored[key] ?? value ?? "";
  }
  await loadModels(false);
}

async function loadModels(force = false) {
  setModelHint("");
  refreshModelsButton.disabled = true;
  modelSelect.disabled = true;

  const apiKey = form.elements.apiKey.value.trim();
  if (!apiKey) {
    fillModelSelect([], preferredModelId);
    setModelHint("填写 API Key 后点击刷新，加载 Cherry 模型列表。");
    refreshModelsButton.disabled = false;
    return;
  }

  fillModelSelect([], "", force ? "加载中…" : "加载模型…");

  try {
    const response = await chrome.runtime.sendMessage({
      type: "LIST_CHERRY_MODELS",
      settings: readCherrySettings()
    });
    if (!response.ok) throw response.error;

    const models = response.result.models || [];
    const selected = pickModelId(models, preferredModelId || response.result.selected || storedModel());
    preferredModelId = selected;
    fillModelSelect(models, selected);
    modelSelect.disabled = !models.length;
    if (!models.length) setModelHint("Cherry 未返回可用模型。");
  } catch (error) {
    const current = storedModel();
    if (current) {
      fillModelSelect([{ id: current, name: formatModelLabel(current) }], current);
      modelSelect.disabled = false;
    } else {
      fillModelSelect([], "");
    }
    setModelHint(formatError(error));
  } finally {
    refreshModelsButton.disabled = false;
  }
}

function storedModel() {
  return modelSelect.value || "";
}

function readCherrySettings() {
  return {
    cherryBaseUrl: form.elements.cherryBaseUrl.value.trim(),
    apiKey: form.elements.apiKey.value.trim(),
    model: modelSelect.value.trim()
  };
}

function pickModelId(models, preferredId) {
  if (preferredId && models.some((item) => item.id === preferredId)) return preferredId;
  return models[0]?.id || preferredId || "";
}

function fillModelSelect(models, selectedId, placeholder = "") {
  modelSelect.textContent = "";
  if (!models.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = placeholder || "暂无模型";
    modelSelect.append(option);
    return;
  }

  for (const model of models) {
    const option = document.createElement("option");
    option.value = model.id;
    option.textContent = formatModelLabel(model);
    modelSelect.append(option);
  }
  if (selectedId) modelSelect.value = selectedId;
}

function formatModelLabel(model) {
  if (typeof model === "string") return friendlyModelId(model);
  if (model.name && model.name !== model.id) return model.name;
  return friendlyModelId(model.id || model.name || "未命名");
}

function friendlyModelId(id) {
  const parts = String(id).split(":");
  if (parts.length >= 2) return parts.slice(1).join(":");
  return id;
}

function setModelHint(message) {
  if (!message) {
    modelHint.hidden = true;
    modelHint.textContent = "";
    return;
  }
  modelHint.hidden = false;
  modelHint.textContent = message;
}

function formatError(error) {
  const code = error?.code ? `[${error.code}] ` : "";
  return `${code}${error?.message || String(error)}`;
}

async function save(event) {
  event.preventDefault();
  if (!modelSelect.value) {
    flash("请先选择模型", true);
    return;
  }
  await chrome.storage.local.set(readCherrySettings());
  flash("已保存");
}

async function reset() {
  await chrome.storage.local.set(CHERRY_DEFAULTS);
  form.elements.cherryBaseUrl.value = CHERRY_DEFAULTS.cherryBaseUrl;
  form.elements.apiKey.value = CHERRY_DEFAULTS.apiKey;
  await loadModels(true);
  flash("已恢复默认");
}

function flash(message, isError = false) {
  statusNode.textContent = message;
  statusNode.className = isError ? "error" : "";
  setTimeout(() => {
    statusNode.textContent = "";
    statusNode.className = "";
  }, 2200);
}
