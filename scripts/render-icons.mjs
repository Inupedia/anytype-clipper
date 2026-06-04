#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const iconsDir = path.join(root, "icons");
const chrome =
  process.env.CHROME_PATH ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

for (const size of [16, 48, 128]) {
  const svg = fs.readFileSync(path.join(iconsDir, `icon${size}.svg`), "utf8");
  const htmlPath = path.join(iconsDir, `_render-${size}.html`);
  const pngPath = path.join(iconsDir, `icon${size}.png`);
  fs.writeFileSync(
    htmlPath,
    `<!doctype html><html><head><style>body{margin:0;background:transparent}svg{width:${size}px;height:${size}px}</style></head><body>${svg}</body></html>`
  );
  execFileSync(
    chrome,
    [
      "--headless=new",
      "--disable-gpu",
      `--window-size=${size},${size}`,
      `--screenshot=${pngPath}`,
      `file://${htmlPath}`
    ],
    { stdio: "inherit" }
  );
  fs.rmSync(htmlPath);
}

console.log("Wrote icons/icon{16,48,128}.png");
