import {
  DEFAULT_SETTINGS,
  OPTIONS_SETTING_KEYS,
  normalizeOptionsSettings
} from "./core.js";
import { applyI18n, formatErrorWithCode, initI18n, t } from "./i18n.js";

const form = document.querySelector("#optionsForm");
const statusNode = document.querySelector("#status");
const resetButton = document.querySelector("#resetButton");
const modelSelect = document.querySelector("#modelSelect");
const refreshModelsButton = document.querySelector("#refreshModelsButton");
const modelHint = document.querySelector("#modelHint");
const uiLocaleSelect = document.querySelector("#uiLocaleSelect");

document.addEventListener("DOMContentLoaded", init);
form.addEventListener("submit", save);
resetButton.addEventListener("click", reset);
refreshModelsButton.addEventListener("click", () => loadModels(true));
uiLocaleSelect?.addEventListener("change", () => {
  applyLocaleChange().catch((error) => flash(formatErrorWithCode(error), true));
});

let preferredModelId = "";

async function init() {
  const stored = await chrome.storage.local.get(OPTIONS_SETTING_KEYS);
  const settings = normalizeOptionsSettings({ ...DEFAULT_SETTINGS, ...stored });
  await initI18n(false, settings.uiLocale);
  applyI18n();
  preferredModelId = settings.model || DEFAULT_SETTINGS.model || "";
  applySettingsToForm(settings);
  await loadModels(false);
}

async function applyLocaleChange() {
  const uiLocale = uiLocaleSelect.value;
  const keepModel = modelSelect.value;

  await chrome.storage.local.set({ uiLocale });
  await initI18n(true, uiLocale);
  applyI18n();
  uiLocaleSelect.value = uiLocale;
  if (keepModel) modelSelect.value = keepModel;

  if (!form.elements.apiKey.value.trim()) {
    setModelHint(t("optionsModelsNeedKey"));
  } else {
    setModelHint("");
  }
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
    setModelHint(t("optionsModelsNeedKey"));
    refreshModelsButton.disabled = false;
    return;
  }

  fillModelSelect([], "", force ? t("optionsModelsLoading") : t("optionsModelsLoad"));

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
    if (!models.length) setModelHint(t("optionsModelsEmpty"));
  } catch (error) {
    const current = storedModel();
    if (current) {
      fillModelSelect([{ id: current, name: formatModelLabel(current) }], current);
      modelSelect.disabled = false;
    } else {
      fillModelSelect([], "");
    }
    setModelHint(formatErrorWithCode(error));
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
    option.textContent = placeholder || t("optionsModelsNone");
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
  return friendlyModelId(model.id || model.name || t("optionsModelUnnamed"));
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

async function save(event) {
  event.preventDefault();
  const settings = readFormSettings();
  if (!settings.model) {
    flash(t("optionsPickModel"), true);
    return;
  }
  await chrome.storage.local.set(settings);
  preferredModelId = settings.model;
  await initI18n(true, settings.uiLocale);
  applyI18n();
  applySettingsToForm(settings);
  flash(t("optionsSaved"));
}

async function reset() {
  const settings = normalizeOptionsSettings(DEFAULT_SETTINGS);
  await chrome.storage.local.set(settings);
  await initI18n(true, settings.uiLocale);
  applyI18n();
  applySettingsToForm(settings);
  preferredModelId = settings.model;
  await loadModels(true);
  flash(t("optionsResetDone"));
}

function flash(message, isError = false) {
  statusNode.textContent = message;
  statusNode.className = isError ? "error" : "";
  setTimeout(() => {
    statusNode.textContent = "";
    statusNode.className = "";
  }, 2200);
}
