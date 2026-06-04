# Anytype Clipper

[![CI](https://github.com/Inupedia/anytype-clipper/actions/workflows/ci.yml/badge.svg)](https://github.com/Inupedia/anytype-clipper/actions/workflows/ci.yml)

Chrome extension (Manifest V3) that clips the **current webpage or PDF** into **Anytype** using [Cherry Studio](https://github.com/CherryHQ/cherry-studio)'s local API and Anytype MCP. Collect related articles in a **queue**, synthesize them with your model into **one reading note**, and track progress in the popup.

<p align="center">
  <img src="docs/screenshots/demo.gif" alt="Anytype Clipper demo" width="360">
</p>

| Clip current page | Article queue | Job progress |
| --- | --- | --- |
| ![Clip current page](docs/screenshots/clip-current.png) | ![Queue](docs/screenshots/queue.png) | ![Jobs](docs/screenshots/jobs.png) |

## Features

- **Single-page clip** — Extract readable text (Mozilla Readability) or PDF text (PDF.js), run your Cherry model, create an Anytype object.
- **Queue & batch synthesis** — Add similar articles while browsing; merge into one consolidated Anytype note (one LLM pass, one object).
- **Write target picker** — Choose Space, Type, and optional template per session from Anytype MCP (layers button in the popup).
- **Background jobs** — Popup closes after submit; progress appears on the **Jobs** tab.
- **English & Chinese UI** — Default English; switch in extension options or follow the browser language.

## Requirements

- Chrome or another Chromium browser.
- [Cherry Studio](https://github.com/CherryHQ/cherry-studio) API server at `http://127.0.0.1:23333` (default).
- Cherry API key (Settings → API Server).
- Anytype MCP server configured in Cherry Studio.

## Install (developer / unpacked)

```sh
git clone https://github.com/Inupedia/anytype-clipper.git
cd anytype-clipper
npm install
npm run vendor
npm run icons:png
npm run ci
```

1. Open `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select this folder.
2. Open extension **Options** → paste your Cherry API key and pick a model.
3. In the popup, set **Write target** (Space + Type). Clip or use the queue.

For `file://` pages, enable **Allow access to file URLs** on the extension details page.

## Chrome Web Store

See [docs/CHROME_WEB_STORE.md](docs/CHROME_WEB_STORE.md) for packaging and publishing steps. Privacy policy: [docs/PRIVACY.md](docs/PRIVACY.md).

## Configuration

| Setting | Where | Notes |
| --- | --- | --- |
| API base URL | Options | Default `http://127.0.0.1:23333` |
| API key | Options | Stored in `chrome.storage.local` only |
| Model | Options | Cherry model id, e.g. `silicon:…` |
| UI language | Options | Auto / English / 中文 |
| Write target | Popup (layers) | Space, Type, template via MCP |

The extension does not bundle secrets. Extracted page text is sent only to your local Cherry server (which may forward to your configured model provider).

## Supported sources

- `http` / `https` web pages
- Direct PDF URLs the extension can fetch
- `file://` when file access is allowed

Not supported in v0.1.0: paywalled pages, Google Docs app shell, arbitrary authenticated downloads.

## Development

```sh
npm run check
npm test
npm run ci
npm run pack:extension   # dist/anytype-clipper-v0.1.0.zip
npm run screenshots      # regenerate README assets (requires Chrome)
```

Optional live smoke test (models + MCP only, no Anytype write):

```sh
CHERRY_API_KEY=your_key npm run smoke:live
```

## Architecture

```text
popup / options
  → background service worker
    → content script + Readability (web)
    → PDF.js (direct PDFs)
    → Cherry /v1/chat/completions
    → Cherry Anytype MCP → create object
```

## License

MIT — see [LICENSE](LICENSE).

---

# Anytype Clipper（中文）

Chrome 扩展（MV3）：通过 [Cherry Studio](https://github.com/CherryHQ/cherry-studio) 本地 API 与 Anytype MCP，把**当前网页或 PDF** 剪藏进 **Anytype**。可把多篇相似文章加入**队列**，由模型**合并总结为一条阅读笔记**。

<p align="center">
  <img src="docs/screenshots/demo.gif" alt="演示" width="360">
</p>

| 当前页面 | 队列 | 任务 |
| --- | --- | --- |
| ![当前页面](docs/screenshots/clip-current.png) | ![队列](docs/screenshots/queue.png) | ![任务](docs/screenshots/jobs.png) |

## 功能

- **单页剪藏**：Readability 提取网页正文，或 PDF.js 提取 PDF 文本，经 Cherry 模型生成笔记并写入 Anytype。
- **队列合并**：浏览时把多篇文章加入队列，一次模型调用合成一篇笔记、创建一个 Anytype 对象。
- **写入目标**：在弹窗中通过层叠图标选择 Space、Type、可选模板。
- **后台任务**：提交后可关闭弹窗，在「任务」页查看进度。
- **中英文界面**：默认英文；可在选项中切换或跟随浏览器语言。

## 环境要求

- Chrome 或其它 Chromium 浏览器
- Cherry Studio API（默认 `http://127.0.0.1:23333`）
- Cherry API 密钥、已在 Cherry 中配置的 Anytype MCP

## 安装（开发者模式）

```sh
git clone https://github.com/Inupedia/anytype-clipper.git
cd anytype-clipper
npm install
npm run vendor
npm run icons:png
npm run ci
```

1. 打开 `chrome://extensions` → **开发者模式** → **加载已解压的扩展程序** → 选择本目录。
2. 打开扩展**选项**，填写 Cherry API Key 并选择模型。
3. 在弹窗中设置**写入目标**后即可剪藏或使用队列。

本地 `file://` 页面需在扩展详情中开启「允许访问文件网址」。

## Chrome 网上应用店

上架步骤见 [docs/CHROME_WEB_STORE.md](docs/CHROME_WEB_STORE.md)。隐私说明：[docs/PRIVACY.md](docs/PRIVACY.md)。

## 开发与打包

```sh
npm run ci
npm run pack:extension
npm run screenshots   # 需本机 Chrome，用于更新 README 截图
```

## 许可

MIT — 见 [LICENSE](LICENSE)。
