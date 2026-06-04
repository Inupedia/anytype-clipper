const DEFAULT_SETTINGS = {
  cherryBaseUrl: "http://127.0.0.1:23333",
  apiKey: "",
  model: "silicon:Qwen/Qwen3.5-397B-A17B",
  handoffAgentId: "cherry-claw-default",
  mcpServerId: "fp8q__QS_5DaKQXQ-YcAU",
  spaceId: "bafyreietu7ymgdzujweho4d2bfpsbr6pzf252gtbmsvibkecr7sw5hf3ae.17m77tggi2rxs",
  typeKey: "paper",
  templateId: "bafyreifrmh3n6mkfgwax2oak47k6bkri3d2dzz236effi33cb7xgzvmin4"
};

const form = document.querySelector("#optionsForm");
const statusNode = document.querySelector("#status");
const resetButton = document.querySelector("#resetButton");

document.addEventListener("DOMContentLoaded", load);
form.addEventListener("submit", save);
resetButton.addEventListener("click", reset);

async function load() {
  const settings = {
    ...DEFAULT_SETTINGS,
    ...(await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS)))
  };
  for (const [key, value] of Object.entries(settings)) {
    const input = form.elements[key];
    if (input) input.value = value || "";
  }
}

async function save(event) {
  event.preventDefault();
  const settings = {};
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    settings[key] = form.elements[key].value.trim();
  }
  await chrome.storage.local.set(settings);
  flash("配置已保存");
}

async function reset() {
  await chrome.storage.local.set(DEFAULT_SETTINGS);
  await load();
  flash("已恢复默认配置");
}

function flash(message) {
  statusNode.textContent = message;
  setTimeout(() => {
    statusNode.textContent = "";
  }, 2200);
}
