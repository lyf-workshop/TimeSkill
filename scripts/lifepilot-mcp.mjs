import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { agentToolResult, callLifePilot } from './skill-client.mjs';

const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const output = value => process.stdout.write(`${JSON.stringify(value)}\n`);
const read = createInterface({ input: process.stdin, crlfDelay: Infinity });

function inputSchema(tool) {
  if (!tool.write) return tool.schema;
  const field = { type: 'string', description: '此操作的幂等键。重试使用同一值。', maxLength: 100 };
  return { ...tool.schema, properties: { ...tool.schema.properties, lifepilotRequestId: field } };
}

async function answer(message) {
  switch (message.method) {
    case 'initialize': {
      const requested = message.params?.protocolVersion;
      return { protocolVersion: versions.includes(requested) ? requested : versions[0], capabilities: { tools: {} }, serverInfo: { name: 'lifepilot', version: '0.3.0' } };
    }
    case 'ping': return {};
    case 'tools/list': {
      const { result } = await callLifePilot('list_tools');
      return { tools: result.tools.map(tool => ({ name: tool.name, description: tool.description, inputSchema: inputSchema(tool) })) };
    }
    case 'tools/call': {
      const { lifepilotRequestId, ...args } = message.params.arguments ?? {};
      // Every actual invocation reaches the authoritative scope check and audit.
      // Reads ignore request IDs; writes can be replayed with an explicit stable ID.
      const { result: data } = await callLifePilot(message.params.name, args, lifepilotRequestId ?? randomUUID());
      const result = agentToolResult(message.params.name, data);
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: { result } };
    }
    default: throw Object.assign(new Error('Method not found'), { code: -32601 });
  }
}

for await (const line of read) {
  if (!line.trim()) continue;
  let message;
  try { message = JSON.parse(line); } catch { output({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); continue; }
  if (!message || !Object.hasOwn(message, 'id')) continue;
  try { output({ jsonrpc: '2.0', id: message.id, result: await answer(message) }); }
  catch (error) {
    if (message.method === 'tools/call') output({ jsonrpc: '2.0', id: message.id, result: { isError: true, content: [{ type: 'text', text: error.message }] } });
    else output({ jsonrpc: '2.0', id: message.id, error: { code: Number.isInteger(error.code) ? error.code : -32603, message: error.message } });
  }
}
