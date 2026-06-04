import {
  DEFAULT_SETTINGS,
  OPTIONS_SETTING_KEYS,
  normalizeOptionsSettings
} from "./core.js";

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
  const stored = await chrome.storage.local.get(OPTIONS_SETTING_KEYS);
  const settings = normalizeOptionsSettings({ ...DEFAULT_SETTINGS, ...stored });
  preferredModelId = settings.model || DEFAULT_SETTINGS.model || "";
  applySettingsToForm(settings);
  await loadModels(false);
}

function applySettingsToForm(settings) {
  for (const key of OPTIONS_SETTING_KEYS) {
    const input = form.elements[key];
    if (!input) continue;
    if (key === "model") continue;
    input.value = settings[key] ?? DEFAULT_SETTINGS[key] ?? "";
  }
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
      settings: readFormSettings()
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

function readFormSettings() {
  const raw = {};
  for (const key of OPTIONS_SETTING_KEYS) {
    const input = form.elements[key];
    if (!input) continue;
    raw[key] = input.value;
  }
  raw.model = modelSelect.value.trim();
  return normalizeOptionsSettings(raw);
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
  const settings = readFormSettings();
  if (!settings.model) {
    flash("请先选择模型", true);
    return;
  }
  await chrome.storage.local.set(settings);
  applySettingsToForm(settings);
  preferredModelId = settings.model;
  flash("已保存");
}

async function reset() {
  const settings = normalizeOptionsSettings(DEFAULT_SETTINGS);
  await chrome.storage.local.set(settings);
  applySettingsToForm(settings);
  preferredModelId = settings.model;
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
