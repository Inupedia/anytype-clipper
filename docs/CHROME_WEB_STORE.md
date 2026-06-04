# Publish to Chrome Web Store

## Prerequisites

1. [Chrome Web Store Developer account](https://chrome.google.com/webstore/devconsole) (one-time registration fee).
2. Passing CI and a release zip:

   ```sh
   npm install
   npm run vendor
   npm run icons:png
   npm run ci
   npm run pack:extension
   ```

   Upload `dist/anytype-clipper-v0.1.0.zip` (version from `package.json`).

## Listing copy (English — primary)

| Field | Suggested text |
| --- | --- |
| **Name** | Anytype Clipper |
| **Summary** | Clip webpages and PDFs into Anytype via Cherry Studio. Queue articles and synthesize one reading note. |
| **Description** | Anytype Clipper connects your browser to Anytype through Cherry Studio's local API and Anytype MCP. Clip the current page, or collect several related articles in a queue and merge them into a single Anytype reading note. Pick Space, Type, and template in the popup; jobs continue in the background. Requires Cherry Studio running locally with an API key and Anytype MCP configured. No cloud backend from the extension authors. |
| **Category** | Productivity |
| **Language** | English (add Chinese if you publish a second locale) |

## Store assets

| Asset | File in repo |
| --- | --- |
| Icon 128×128 | `icons/icon128.png` |
| Screenshots (1280×800) | `docs/screenshots/store-clip.png`, `store-queue.png`, `store-jobs.png` |
| Optional promo / marquee | Regenerate with `npm run screenshots` |

## Privacy

- **Privacy policy URL:** `https://github.com/Inupedia/anytype-clipper/blob/main/docs/PRIVACY.md`
- **Single purpose:** Save web/PDF reading material into the user's Anytype workspace via their own Cherry Studio setup.
- Declare: storage, activeTab, tabs, broad host permissions, and localhost access to Cherry.

## Upload steps

1. [Developer Dashboard](https://chrome.google.com/webstore/devconsole) → **New item**.
2. Upload the zip from `dist/`.
3. Fill listing (English first), upload screenshots and icon.
4. Set visibility (unlisted for beta, public when ready).
5. Submit for review.

## After approval

- Tag a GitHub release matching the store version.
- Attach the same zip to the GitHub Release for reproducible installs.

## 中文说明（上架参考）

- **名称：** Anytype Clipper  
- **简介：** 通过 Cherry Studio 将网页/PDF 剪藏到 Anytype；支持队列合并为一篇阅读笔记。  
- **隐私政策链接：** 同上 GitHub `docs/PRIVACY.md`  
- 需说明依赖本机 Cherry Studio，数据发往用户自选的模型与 Anytype 空间。
