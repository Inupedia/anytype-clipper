const DEFAULT_SETTINGS = {
  cherryBaseUrl: "http://127.0.0.1:23333",
  apiKey: "",
  model: "silicon:Qwen/Qwen3.5-397B-A17B",
  mcpServerId: "fp8q__QS_5DaKQXQ-YcAU",
  spaceId: "bafyreietu7ymgdzujweho4d2bfpsbr6pzf252gtbmsvibkecr7sw5hf3ae.17m77tggi2rxs",
  spaceName: "Personal Note Taking",
  typeKey: "paper",
  typeId: "bafyreicjikrbpmposjjdvj4zrna46vgml6abpdobiuo7fiwudxothsqg2u",
  templateId: "bafyreifrmh3n6mkfgwax2oak47k6bkri3d2dzz236effi33cb7xgzvmin4",
  templateName: "📄 论文速读笔记"
};

const form = document.querySelector("#optionsForm");
const statusNode = document.querySelector("#status");
const resetButton = document.querySelector("#resetButton");
const discoverButton = document.querySelector("#discoverButton");
const mcpServerSelect = document.querySelector("#mcpServerSelect");
const spaceSelect = document.querySelector("#spaceSelect");
const typeSelect = document.querySelector("#typeSelect");
const templateSelect = document.querySelector("#templateSelect");
const motion = window.gsap;

let discovery = null;
let entryAnimated = false;

document.addEventListener("DOMContentLoaded", load);
form.addEventListener("submit", save);
resetButton.addEventListener("click", reset);
discoverButton.addEventListener("click", discover);
mcpServerSelect.addEventListener("change", applySelectedMcpServer);
spaceSelect.addEventListener("change", applySelectedSpace);
typeSelect.addEventListener("change", applySelectedType);
templateSelect.addEventListener("change", applySelectedTemplate);

async function load() {
  animateEntry();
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
  animateSave();
}

async function discover() {
  discoverButton.disabled = true;
  flash("正在发现 Cherry MCP 和 Anytype 配置...");
  animateDiscoverStart();
  try {
    const response = await chrome.runtime.sendMessage({
      type: "DISCOVER_ANYTYPE_TARGETS",
      settings: readFormSettings()
    });
    if (!response.ok) throw response.error;

    discovery = response.result;
    renderDiscovery(discovery);
    applyDiscoveredSelection(discovery.selected);
    flash("发现完成，已回填推荐配置");
    animateDiscoveryComplete();
  } catch (error) {
    flash(`${error?.code ? `[${error.code}] ` : ""}${error?.message || String(error)}`, true);
    animateStatusError();
  } finally {
    discoverButton.disabled = false;
  }
}

async function reset() {
  await chrome.storage.local.set(DEFAULT_SETTINGS);
  await load();
  flash("已恢复默认配置");
}

function readFormSettings() {
  const settings = {};
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    settings[key] = form.elements[key]?.value.trim() || "";
  }
  return settings;
}

function renderDiscovery(result) {
  fillSelect(
    mcpServerSelect,
    result.mcpServers,
    result.selected.mcpServerId,
    (server) => server.id,
    (server) => `${server.name} (${server.id})`
  );
  fillSelect(
    spaceSelect,
    result.spaces,
    result.selected.spaceId,
    (space) => space.id,
    (space) => `${space.name} (${space.id})`
  );
  fillSelect(
    typeSelect,
    result.types,
    result.selected.typeId,
    (type) => type.id,
    (type) => `${type.name}${type.key ? ` / ${type.key}` : ""}`
  );
  fillSelect(
    templateSelect,
    result.templates,
    result.selected.templateId,
    (template) => template.id,
    (template) => `${template.name} (${template.id})`
  );
}

function fillSelect(select, items, selectedValue, getValue, getLabel) {
  select.textContent = "";
  for (const item of items || []) {
    const option = document.createElement("option");
    option.value = getValue(item);
    option.textContent = getLabel(item);
    select.append(option);
  }
  if (selectedValue) select.value = selectedValue;
  animateSelect(select);
}

function applyDiscoveredSelection(selected) {
  form.elements.mcpServerId.value = selected.mcpServerId || "";
  form.elements.spaceId.value = selected.spaceId || "";
  form.elements.spaceName.value = selected.spaceName || "";
  form.elements.typeId.value = selected.typeId || "";
  form.elements.typeKey.value = selected.typeKey || "";
  form.elements.templateId.value = selected.templateId || "";
  form.elements.templateName.value = selected.templateName || "";
}

function applySelectedMcpServer() {
  const server = discovery?.mcpServers?.find((item) => item.id === mcpServerSelect.value);
  if (!server) return;
  form.elements.mcpServerId.value = server.id;
}

function applySelectedSpace() {
  const space = discovery?.spaces?.find((item) => item.id === spaceSelect.value);
  if (!space) return;
  form.elements.spaceId.value = space.id;
  form.elements.spaceName.value = space.name;
}

function applySelectedType() {
  const type = discovery?.types?.find((item) => item.id === typeSelect.value);
  if (!type) return;
  form.elements.typeId.value = type.id;
  form.elements.typeKey.value = type.key;
}

function applySelectedTemplate() {
  const template = discovery?.templates?.find((item) => item.id === templateSelect.value);
  if (!template) return;
  form.elements.templateId.value = template.id;
  form.elements.templateName.value = template.name;
}

function flash(message, isError = false) {
  statusNode.textContent = message;
  statusNode.className = isError ? "error" : "";
  animateStatus();
  setTimeout(() => {
    statusNode.textContent = "";
    statusNode.className = "";
  }, 2200);
}

function animateEntry() {
  if (!motion || entryAnimated) return;
  entryAnimated = true;
  motion.from(".hero", { y: -14, opacity: 0, duration: 0.42, ease: "power3.out" });
  motion.from("form > label, .discovery, .actions", {
    y: 14,
    opacity: 0,
    duration: 0.34,
    stagger: 0.035,
    delay: 0.08,
    ease: "power2.out"
  });
  motion.to(".ambient", {
    x: -26,
    y: 20,
    scale: 1.14,
    duration: 5.4,
    repeat: -1,
    yoyo: true,
    ease: "sine.inOut"
  });
}

function animateDiscoverStart() {
  if (!motion) return;
  motion.to(discoverButton, { scale: 0.985, duration: 0.12, yoyo: true, repeat: 1, ease: "power1.inOut" });
  motion.fromTo(".discovery", { borderColor: "rgba(114, 248, 209, 0.24)" }, { borderColor: "rgba(114, 248, 209, 0.68)", duration: 0.25 });
}

function animateDiscoveryComplete() {
  if (!motion) return;
  motion.to(".discovery", { borderColor: "rgba(114, 248, 209, 0.24)", duration: 0.45, delay: 0.2 });
  motion.fromTo(".discovery label", { y: 5, opacity: 0.78 }, { y: 0, opacity: 1, duration: 0.22, stagger: 0.035, ease: "power2.out" });
}

function animateSelect(select) {
  if (!motion || !select.options.length) return;
  motion.fromTo(select, { boxShadow: "0 0 0 1px rgba(114, 248, 209, 0.55)" }, { boxShadow: "0 0 0 1px rgba(255, 255, 255, 0.025) inset", duration: 0.45 });
}

function animateSave() {
  if (!motion) return;
  motion.fromTo("button[type='submit']", { scale: 0.98 }, { scale: 1, duration: 0.22, ease: "back.out(2)" });
}

function animateStatus() {
  if (!motion || !statusNode.textContent) return;
  motion.fromTo(statusNode, { y: 4, opacity: 0 }, { y: 0, opacity: 1, duration: 0.2, ease: "power2.out" });
}

function animateStatusError() {
  if (!motion) return;
  motion.fromTo(statusNode, { x: -5 }, { x: 0, duration: 0.24, ease: "elastic.out(1, 0.45)" });
}
