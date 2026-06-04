import fs from "node:fs";
import path from "node:path";

const ignoredDirs = new Set([".git", "node_modules", "vendor", "dist", "coverage"]);
const secretPatterns = [
  new RegExp(["cs", "sk"].join("-") + "-[A-Za-z0-9-]{12,}"),
  /Authorization:\s*Bearer\s+[A-Za-z0-9._-]+/i
];

const findings = [];
walk(".");

if (findings.length) {
  for (const finding of findings) {
    console.error(`${finding.file}:${finding.line}: possible secret`);
  }
  process.exit(1);
}

console.log("secret scan ok");

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ignoredDirs.has(entry.name)) continue;
    const filePath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(filePath);
      continue;
    }
    if (!entry.isFile()) continue;
    scanFile(filePath);
  }
}

function scanFile(filePath) {
  const buffer = fs.readFileSync(filePath);
  if (buffer.includes(0)) return;
  const text = buffer.toString("utf8");
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    if (secretPatterns.some((pattern) => pattern.test(line))) {
      findings.push({ file: filePath, line: index + 1 });
    }
  });
}
