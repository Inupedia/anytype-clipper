import fs from "node:fs";

const manifest = JSON.parse(fs.readFileSync("manifest.json", "utf8"));
const enMessages = JSON.parse(fs.readFileSync("_locales/en/messages.json", "utf8"));
const zhMessages = JSON.parse(fs.readFileSync("_locales/zh_CN/messages.json", "utf8"));
const requiredFiles = [
  "background.js",
  "core.js",
  "content.js",
  "popup.html",
  "popup.js",
  "options.html",
  "options.js",
  "i18n.js",
  "_locales/en/messages.json",
  "_locales/zh_CN/messages.json",
  "vendor/Readability.js",
  "vendor/pdf.mjs",
  "vendor/pdf.worker.mjs",
  "vendor/gsap.min.js",
  "ui-shared.css",
  "icons/icon16.png",
  "icons/icon48.png",
  "icons/icon128.png"
];

assert(manifest.manifest_version === 3, "manifest_version must be 3");
assert(manifest.default_locale === "en", "default_locale must be en");
assert(manifest.background?.service_worker === "background.js", "background service worker is missing");
assert(manifest.background?.type === "module", "background service worker must be a module");
assert(manifest.action?.default_popup === "popup.html", "default popup is missing");
assert(manifest.options_page === "options.html", "options page is missing");
assert(manifest.permissions.includes("storage"), "storage permission is required");
assert(manifest.permissions.includes("activeTab"), "activeTab permission is required");
assert(manifest.host_permissions.includes("http://127.0.0.1:23333/*"), "Cherry Studio host permission is required");
assert(manifest.icons?.["128"] === "icons/icon128.png", "128px icon is required for Chrome Web Store");

for (const file of requiredFiles) {
  assert(fs.existsSync(file), `${file} is missing`);
}

const manifestText = JSON.stringify(manifest);
assert(!manifestText.includes("cs-sk-"), "manifest must not contain a Cherry Studio API key");

const enKeys = Object.keys(enMessages).sort();
const zhKeys = Object.keys(zhMessages).sort();
assert(enKeys.join() === zhKeys.join(), "en and zh_CN locale keys must match");

console.log("manifest validation ok");

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}
