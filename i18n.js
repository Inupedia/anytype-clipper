/**
 * i18n: default locale en via _locales; optional uiLocale override in storage.
 * Safe to call initI18n() from the service worker (no document).
 */

import { resolveUiLocale } from "./core.js";

const LOCALE_FILES = {
  en: "en",
  zh: "zh_CN"
};

let messageCatalog = null;
let activeLocaleTag = "en";

export function resolveLocaleTag(uiLocale) {
  const choice = resolveUiLocale(uiLocale);
  if (choice === "en") return LOCALE_FILES.en;
  if (choice === "zh") return LOCALE_FILES.zh;
  const browser = chrome.i18n?.getUILanguage?.() || "en";
  return browser.toLowerCase().startsWith("zh") ? LOCALE_FILES.zh : LOCALE_FILES.en;
}

export function normalizeMessagePlaceholders(message, placeholders) {
  if (!message) return "";
  if (!placeholders || typeof placeholders !== "object") return message;

  let result = message;
  for (const [name, spec] of Object.entries(placeholders)) {
    const chromeToken = `$${String(name).toUpperCase()}$`;
    const positional = spec?.content || "$1";
    result = result.replaceAll(chromeToken, positional);
  }
  return result;
}

function flattenMessages(json) {
  const catalog = {};
  for (const [key, entry] of Object.entries(json || {})) {
    catalog[key] = normalizeMessagePlaceholders(entry?.message || "", entry?.placeholders);
  }
  return catalog;
}

function applySubstitutions(message, substitutions = []) {
  let result = message;
  substitutions.forEach((value, index) => {
    result = result.replaceAll(`$${index + 1}`, String(value));
  });
  return result;
}

/**
 * @param {boolean} force - reload messages.json even if tag unchanged
 * @param {string|undefined} uiLocaleOverride - "auto" | "en" | "zh" without reading storage
 */
export async function initI18n(force = false, uiLocaleOverride) {
  let uiLocale = uiLocaleOverride;
  if (uiLocale === undefined) {
    const stored = await chrome.storage.local.get("uiLocale");
    uiLocale = stored.uiLocale;
  }

  const tag = resolveLocaleTag(uiLocale);
  if (!force && messageCatalog && activeLocaleTag === tag) {
    setDocumentLang(tag);
    return tag;
  }

  const url = chrome.runtime.getURL(`_locales/${tag}/messages.json`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Failed to load locale ${tag}`);
  messageCatalog = flattenMessages(await response.json());
  activeLocaleTag = tag;
  setDocumentLang(tag);
  return tag;
}

export function getActiveLocaleTag() {
  return activeLocaleTag;
}

export function t(key, ...substitutions) {
  let message = messageCatalog?.[key];
  if (!message && typeof chrome !== "undefined" && chrome.i18n?.getMessage) {
    message = chrome.i18n.getMessage(key, substitutions);
    if (message) return message;
  }
  if (!message) return key;
  if (substitutions.length) return applySubstitutions(message, substitutions);
  return message;
}

export function errorMessage(error) {
  if (!error) return t("errorUnknown");
  const code = error.code || "";
  if (code) {
    const localized = t(`error_${code}`);
    if (localized && localized !== `error_${code}`) return localized;
  }
  return error.message || String(error);
}

export function formatErrorWithCode(error) {
  const code = error?.code ? `[${error.code}] ` : "";
  return `${code}${errorMessage(error)}`;
}

export function applyI18n(root) {
  if (typeof document === "undefined") return;
  const scope = root || document;

  scope.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.dataset.i18n;
    if (!key) return;
    const attr = el.dataset.i18nAttr;
    const text = t(key);
    if (attr) {
      for (const name of attr.split(",").map((part) => part.trim()).filter(Boolean)) {
        el.setAttribute(name, text);
      }
    } else {
      el.textContent = text;
    }
  });

  scope.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const key = el.dataset.i18nPlaceholder;
    if (key) el.placeholder = t(key);
  });
}

export function dateTimeLocale() {
  return activeLocaleTag.startsWith("zh") ? "zh-CN" : "en-US";
}

export function setDocumentLang(tag = activeLocaleTag) {
  if (typeof document === "undefined") return;
  document.documentElement.lang = tag.startsWith("zh") ? "zh-CN" : "en";
}

export function jobStepLabel(step) {
  if (!step) return "";
  const key = `jobStep_${step}`;
  const label = t(key);
  return label !== key ? label : "";
}

export function formatJobStep(job) {
  if (!job?.step) return "";
  if (job.step === "extract_done" && job.length) {
    return t("jobStep_extract_done", String(job.length));
  }
  if (job.step === "model_prepare" && job.modelCharCount != null) {
    return t("jobStep_model_prepare", String(job.modelCharCount), String(job.modelCharTotal ?? ""));
  }
  return jobStepLabel(job.step);
}
