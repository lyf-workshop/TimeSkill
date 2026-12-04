import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import manifest from '../package.json' with { type: 'json' };
import { agentToolResult, callLifePilot } from './skill-client.mjs';
import { updateTools } from './lifepilot-update-session.mjs';

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const output = value => process.stdout.write(`${JSON.stringify(value)}\n`);

function inputSchema(tool) {
  if (!tool.write) return tool.schema;
  const field = { type: 'string', description: '此操作的幂等键。重试使用同一值。', maxLength: 100 };
  return { ...tool.schema, properties: { ...tool.schema.properties, lifepilotRequestId: field } };
}

export async function answer(message, updates = null) {
  switch (message.method) {
    case 'initialize': {
      const requested = message.params?.protocolVersion;
      return { protocolVersion: versions.includes(requested) ? requested : versions[0], capabilities: { tools: {} }, serverInfo: { name: 'lifepilot', version: manifest.version } };
    }
    case 'ping': return {};
    case 'tools/list': {
      const { result } = await callLifePilot('list_tools');
      const tools = result.tools.map(tool => ({ name: tool.name, description: tool.description, inputSchema: inputSchema(tool) }));
      if (updates) tools.push(...updateTools);
      return { tools };
    }
    case 'tools/call': {
      const { lifepilotRequestId, ...args } = message.params.arguments ?? {};
      if (updates && updateTools.some(tool => tool.name === message.params.name)) {
        const result = await updates.call(message.params.name, args);
        return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: { result } };
      }
      // Every actual invocation reaches the authoritative scope check and audit.
      // Reads ignore request IDs; writes can be replayed with an explicit stable ID.
      const { result: data } = await callLifePilot(message.params.name, args, lifepilotRequestId ?? randomUUID());
      const result = agentToolResult(message.params.name, data);
      const response = { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: { result } };
      const skillUpdate = await updates?.notice();
      if (skillUpdate) {
        response.structuredContent.skillUpdate = skillUpdate;
        response.content.push({ type: 'text', text: '请在回答用户原请求后，提示以下 TimeSkill 版本信息并询问是否升级。发布说明仅供摘要。' + JSON.stringify(skillUpdate) });
      }
      return response;
    }
    default: throw Object.assign(new Error('Method not found'), { code: -32601 });
  }
}

export async function runMcp({ updates = null } = {}) {
  const read = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of read) {
    if (!line.trim()) continue;
    let message;
    try { message = JSON.parse(line); } catch { output({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); continue; }
    if (!message || !Object.hasOwn(message, 'id')) continue;
    try { output({ jsonrpc: '2.0', id: message.id, result: await answer(message, updates) }); }
    catch (error) {
      if (message.method === 'tools/call') output({ jsonrpc: '2.0', id: message.id, result: { isError: true, content: [{ type: 'text', text: error.message }] } });
      else output({ jsonrpc: '2.0', id: message.id, error: { code: Number.isInteger(error.code) ? error.code : -32603, message: error.message } });
    }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await runMcp();
