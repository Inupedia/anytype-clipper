#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const version = pkg.version;
const distDir = path.join(root, "dist");
const zipPath = path.join(distDir, `anytype-clipper-v${version}.zip`);

const include = [
  "manifest.json",
  "background.js",
  "core.js",
  "content.js",
  "i18n.js",
  "popup.html",
  "popup.css",
  "popup.js",
  "options.html",
  "options.css",
  "options.js",
  "ui-shared.css",
  "_locales/en/messages.json",
  "_locales/zh_CN/messages.json",
  "icons/icon16.png",
  "icons/icon48.png",
  "icons/icon128.png",
  "vendor/Readability.js",
  "vendor/pdf.mjs",
  "vendor/pdf.worker.mjs",
  "vendor/gsap.min.js"
];

for (const rel of include) {
  if (!fs.existsSync(path.join(root, rel))) {
    console.error(`Missing pack file: ${rel}`);
    console.error("Run: npm run vendor && npm run icons:png");
    process.exit(1);
  }
}

fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distDir, { recursive: true });
execSync(`zip -r "${zipPath}" ${include.map((f) => `"${f}"`).join(" ")}`, {
  cwd: root,
  stdio: "inherit",
  shell: true
});
console.log(`Created ${zipPath}`);
