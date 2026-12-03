import { createHash } from "node:crypto";
import { Client, SdkHttpError, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import Ajv from "ajv";
import Ajv2020 from "ajv/dist/2020.js";

const environment = ["AGENT_MCP_URL", "AGENT_MCP_TOKEN", "AGENT_MCP_TOOLS"];
const configurationCache = new WeakMap();
const loopback = new Set(["127.0.0.1", "localhost", "[::1]"]);
const toolName = /^[a-zA-Z0-9_.-]{1,60}$/;

function parseConfiguration([address, token, input]) {
  if (!address && !input) return { tools: [] };

  let endpoint;
  try {
    endpoint = new URL(address);
  } catch {
    return { tools: [], issue: "MCP 地址无效。" };
  }
  if (endpoint.username || endpoint.password || endpoint.href.includes("?") || endpoint.href.includes("#")
    || (endpoint.protocol !== "https:" && !(endpoint.protocol === "http:" && loopback.has(endpoint.hostname)))) {
    return { tools: [], issue: "MCP 地址应使用 HTTPS 或本机 HTTP，并省略账号、查询参数和片段。" };
  }
  if (/\r|\n/.test(token)) return { tools: [], issue: "MCP 令牌格式无效。" };

  try {
    const entries = JSON.parse(input);
    if (!Array.isArray(entries) || !entries.length) throw new Error("Empty tool list");
    const names = new Set();
    const options = { strict: false, validateFormats: false, ownProperties: true };
    const draft7 = new Ajv(options);
    const draft2020 = new Ajv2020(options);
    const tools = entries.map(({ name, description, mode = "write", schema }) => {
      if (typeof name !== "string" || !toolName.test(name) || typeof description !== "string" || !description.trim()
        || !["read", "write"].includes(mode) || schema?.type !== "object") throw new Error("Invalid tool entry");
      const localName = `mcp_${name.replaceAll(".", "-")}`;
      if (names.has(localName)) throw new Error("Duplicate tool name");
      names.add(localName);
      const destination = endpoint.href;
      const binding = createHash("sha256").update(JSON.stringify([destination, name, mode, schema])).digest("hex");
      const validator = schema.$schema?.includes("draft-07") ? draft7 : draft2020;
      return {
        remoteName: name,
        validate: validator.compile(schema),
        definition: { name: localName, description: description.trim(), schema, provider: "mcp", write: mode === "write",
          destructive: false, destination, binding },
      };
    });
    return { endpoint, token, tools };
  } catch {
    return { tools: [], issue: "请为 MCP 设置有效的工具白名单及 JSON Schema。" };
  }
}

function configuration(env) {
  const values = environment.map((key) => env[key]?.trim() || "");
  const cached = configurationCache.get(env);
  if (cached && values.every((value, index) => value === cached.values[index])) return cached.result;
  const result = parseConfiguration(values);
  configurationCache.set(env, { values, result });
  return result;
}

export function getMcpIntegration(env) {
  const { tools, issue } = configuration(env);
  return {
    id: "mcp",
    name: "MCP 扩展",
    description: "调用管理员配置的外部工具",
    environment,
    configured: tools.length > 0,
    actions: tools.map(({ definition }) => definition.name),
    ...(issue && { issue }),
  };
}

export function getMcpTools(env) {
  return configuration(env).tools.map(({ definition }) => definition);
}

function mcpResult(result) {
  if (result.structuredContent !== undefined) {
    const serialized = JSON.stringify(result.structuredContent);
    return serialized.length <= 20_000 ? result.structuredContent : { excerpt: serialized.slice(0, 20_000), truncated: true };
  }
  let remaining = 20_000;
  let truncated = false;
  const text = [];
  for (const content of result.content || []) {
    if (content.type !== "text") continue;
    if (remaining <= 0) {
      truncated ||= Boolean(content.text.length);
      continue;
    }
    text.push(content.text.slice(0, remaining));
    remaining -= content.text.length;
  }
  return { text, truncated: truncated || remaining < 0 };
}

export async function callMcpTool(name, args, { env, fetch }) {
  const { endpoint, token, tools } = configuration(env);
  const tool = tools.find(({ definition }) => definition.name === name);
  if (!tool) throw new Error("此 MCP 工具未列入当前白名单。");
  if (!tool.validate(args)) throw new Error("MCP 工具参数与配置的 JSON Schema 不符。");

  const client = new Client({ name: "compass-personal-agent", version: "0.1.0" }, {
    versionNegotiation: { mode: "auto", probe: { maxRetries: 0 } },
    inputRequired: { autoFulfill: false },
  });
  let callStarted = false;
  let callSent = false;
  const transport = new StreamableHTTPClientTransport(endpoint, {
    requestInit: { redirect: "error", ...(token && { headers: { Authorization: `Bearer ${token}` } }) },
    onInsufficientScope: "throw",
    fetch: (input, init) => {
      if (new URL(input).href !== endpoint.href) throw new Error("Unexpected MCP destination");
      const message = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      if (message?.method === "tools/call") {
        if (callSent) throw new Error("MCP tool call already sent");
        callSent = true;
      }
      const timeout = AbortSignal.timeout(init?.method === "DELETE" ? 2_000 : 12_000);
      const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
      return fetch(input, { ...init, signal, redirect: "error" });
    },
  });

  try {
    await client.connect(transport, { timeout: 12_000 });
    callStarted = true;
    const result = await client.callTool({ name: tool.remoteName, arguments: args }, {
      timeout: 12_000,
      toolDefinition: { name: tool.remoteName, inputSchema: tool.definition.schema },
    });
    if (result.isError) throw new Error("MCP application error");
    return { data: mcpResult(result) };
  } catch (error) {
    const httpStatus = error instanceof SdkHttpError ? error.status : undefined;
    const knownRejection = httpStatus >= 400 && httpStatus < 500 && httpStatus !== 408;
    const message = callStarted ? "MCP 工具执行失败。" : "MCP 服务握手失败，请核对服务器地址和权限。";
    throw Object.assign(new Error(message), {
      ...(httpStatus && { httpStatus }),
      uncertain: callSent && tool.definition.write && !knownRejection,
    });
  } finally {
    if (transport.sessionId) await transport.terminateSession().catch(() => {});
    await client.close().catch(() => {});
  }
}
