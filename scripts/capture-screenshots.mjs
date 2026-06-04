#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import gifenc from "gifenc";
import { PNG } from "pngjs";

const { GIFEncoder, quantize, applyPalette } = gifenc;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "docs", "screenshots");
const chrome =
  process.env.CHROME_PATH ||
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const demos = [
  { html: "demo-clip.html", png: "clip-current.png", store: "store-clip.png" },
  { html: "demo-queue.html", png: "queue.png", store: "store-queue.png" },
  { html: "demo-jobs.html", png: "jobs.png", store: "store-jobs.png" }
];

function shot(fileUrl, outPath, width, height) {
  execFileSync(
    chrome,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      `--window-size=${width},${height}`,
      `--screenshot=${outPath}`,
      fileUrl
    ],
    { stdio: "inherit" }
  );
}

fs.mkdirSync(outDir, { recursive: true });
const frames = [];

for (const demo of demos) {
  const fileUrl = `file://${path.join(outDir, demo.html)}`;
  const popupPath = path.join(outDir, demo.png);
  shot(fileUrl, popupPath, 360, 492);
  frames.push(fs.readFileSync(popupPath));
  shot(fileUrl, path.join(outDir, demo.store), 1280, 800);
}

const gif = GIFEncoder();
for (const frameBuf of frames) {
  const { width, height, data } = PNG.sync.read(frameBuf);
  const palette = quantize(data, 256);
  const index = applyPalette(data, palette);
  gif.writeFrame(index, width, height, { palette, delay: 1100, dispose: 2 });
}
gif.finish();
fs.writeFileSync(path.join(outDir, "demo.gif"), Buffer.from(gif.bytes()));
console.log("Wrote docs/screenshots/*.png, store-*.png, demo.gif");
