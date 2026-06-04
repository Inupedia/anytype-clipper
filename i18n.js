/**
 * Thin wrapper around chrome.i18n (default locale: en).
 */

export function t(key, ...substitutions) {
  if (typeof chrome !== "undefined" && chrome.i18n?.getMessage) {
    const message = chrome.i18n.getMessage(key, substitutions);
    if (message) return message;
  }
  return key;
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

export function applyI18n(root = document) {
  root.querySelectorAll("[data-i18n]").forEach((el) => {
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

  root.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const key = el.dataset.i18nPlaceholder;
    if (key) el.placeholder = t(key);
  });
}

export function dateTimeLocale() {
  const ui = chrome.i18n?.getUILanguage?.() || "en";
  return ui.toLowerCase().startsWith("zh") ? "zh-CN" : "en-US";
}

export function setDocumentLang() {
  const ui = chrome.i18n?.getUILanguage?.() || "en";
  document.documentElement.lang = ui.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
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
