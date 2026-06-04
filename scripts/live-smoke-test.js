import {
  DEFAULT_SETTINGS,
  MCP_PROTOCOL_VERSION,
  choosePreferred,
  normalizeMcpServers,
  parseMcpResponseText,
  trimSlash
} from "../core.js";

const apiKey = process.env.CHERRY_API_KEY;
const baseUrl = trimSlash(process.env.CHERRY_BASE_URL || DEFAULT_SETTINGS.cherryBaseUrl);
let mcpServerId = process.env.CHERRY_MCP_SERVER_ID || "";

if (!apiKey) {
  console.log("Skipping live smoke test: set CHERRY_API_KEY to test Cherry Studio locally.");
  process.exit(0);
}

const headers = {
  Authorization: `Bearer ${apiKey}`,
  "Content-Type": "application/json"
};

await testModels();
await testMcpDiscovery();
await testMcpInitialize();
console.log("live smoke test ok");

async function testModels() {
  const response = await fetch(`${baseUrl}/v1/models`, { headers });
  if (!response.ok) throw new Error(`/v1/models failed: HTTP ${response.status}`);
  const json = await response.json();
  if (!Array.isArray(json.data)) throw new Error("/v1/models returned an unexpected payload");
}

async function testMcpDiscovery() {
  const response = await fetch(`${baseUrl}/v1/mcps`, { headers });
  if (!response.ok) throw new Error(`/v1/mcps failed: HTTP ${response.status}`);
  const servers = normalizeMcpServers(await response.json());
  const server = choosePreferred(
    servers,
    mcpServerId || DEFAULT_SETTINGS.mcpServerId,
    (item) => /anytype/i.test(`${item.name} ${item.id}`)
  );
  if (!server) throw new Error("/v1/mcps did not return an Anytype MCP server");
  mcpServerId = server.id;
}

async function testMcpInitialize() {
  const response = await fetch(`${baseUrl}/v1/mcps/${mcpServerId}/mcp`, {
    method: "POST",
    headers: {
      ...headers,
      Accept: "application/json, text/event-stream"
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 0,
      method: "initialize",
      params: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: {
          name: "anytype-paper-clipper-live-smoke",
          version: "0.1.0"
        }
      }
    })
  });

  if (!response.ok) throw new Error(`MCP initialize failed: HTTP ${response.status}`);
  if (!response.headers.get("mcp-session-id")) throw new Error("MCP initialize did not return mcp-session-id");
  const json = parseMcpResponseText(await response.text());
  if (json.error) throw new Error(json.error.message || "MCP initialize returned an error");
}
