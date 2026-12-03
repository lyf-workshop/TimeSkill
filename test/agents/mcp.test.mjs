import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { callIntegration, getIntegrations, getIntegrationTools } from '../../src/server/integrations.mjs';

const inputSchema = {
  type: 'object',
  properties: { query: { type: 'string' } },
  required: ['query'],
  additionalProperties: false,
};
const read = { name: 'notes.find', description: 'Find notes', mode: 'read', schema: inputSchema };
const write = { name: 'notes.create', description: 'Create a note', schema: inputSchema };
const secret = 'mock-mcp-token';

function config(address, tools = [read, write]) {
  return { AGENT_MCP_URL: address, AGENT_MCP_TOKEN: secret, AGENT_MCP_TOOLS: JSON.stringify(tools) };
}

test('MCP configuration allowlists local tool names, rebinds on changes, and rejects unsafe addresses', () => {
  const env = config('https://mcp.example/tools');
  const enabled = getIntegrationTools(env).filter(tool => tool.provider === 'mcp');
  assert.deepEqual(enabled.map(({ name, write }) => ({ name, write })), [
    { name: 'mcp_notes-find', write: false },
    { name: 'mcp_notes-create', write: true },
  ]);
  const status = getIntegrations(env).find(provider => provider.id === 'mcp');
  assert.equal(status.configured, true);
  assert(!JSON.stringify(status).includes(secret));

  env.AGENT_MCP_URL = 'https://mcp.example/new-tools';
  assert.notEqual(getIntegrationTools(env).find(tool => tool.name === enabled[1].name).binding, enabled[1].binding);
  for (const address of ['http://mcp.example/tools', 'https://u:p@mcp.example/tools',
    'https://mcp.example/tools?token=bad', 'https://mcp.example/tools#fragment']) {
    assert.equal(getIntegrations(config(address)).find(provider => provider.id === 'mcp').configured, false);
    assert.equal(getIntegrationTools(config(address)).some(tool => tool.provider === 'mcp'), false);
  }
  assert.equal(getIntegrationTools(config('https://mcp.example/tools', [write, { ...write, name: 'notes-create' }]))
    .some(tool => tool.provider === 'mcp'), false);
});

test('MCP 2026 Streamable HTTP calls only a configured tool and treats interrupted writes as uncertain', async () => {
  const address = 'https://mcp.example/tools';
  const env = config(address);
  const requests = [];
  const fake = async (url, options) => {
    assert.equal(url.toString(), address);
    assert.equal(options.redirect, 'error');
    assert.equal(new Headers(options.headers).get('Authorization'), `Bearer ${secret}`);
    const request = JSON.parse(options.body);
    requests.push(request.method);
    const reply = (result) => Response.json({ jsonrpc: '2.0', id: request.id, result });
    if (request.method === 'server/discover') return reply({ supportedVersions: ['2026-07-28'], capabilities: { tools: {} } });
    assert.equal(request.method, 'tools/call');
    assert.equal(new Headers(options.headers).get('MCP-Protocol-Version'), '2026-07-28');
    if (request.params.name === 'notes.create') return new Response(null, { status: 503 });
    assert.equal(request.params.name, 'notes.find');
    assert.deepEqual(request.params.arguments, { query: 'Release' });
    return reply({ resultType: 'complete', content: [], structuredContent: { title: 'Matched note' } });
  };
  await assert.rejects(callIntegration('mcp_notes-remove', { query: 'Release' }, { env, fetch: fake }));
  await assert.rejects(callIntegration('mcp_notes-find', { query: 'Release', destination: 'https://elsewhere.example' }, { env, fetch: fake }));
  assert.equal(requests.length, 0);
  assert.deepEqual(await callIntegration('mcp_notes-find', { query: 'Release' }, { env, fetch: fake }),
    { data: { title: 'Matched note' } });
  await assert.rejects(callIntegration('mcp_notes-create', { query: 'Release' }, { env, fetch: fake }),
    { httpStatus: 503, uncertain: true });
  assert.deepEqual(requests, ['server/discover', 'tools/call', 'server/discover', 'tools/call']);
});

test('MCP legacy Streamable HTTP connects locally and refuses even same-origin redirects', async (t) => {
  const requested = [];
  const methods = [];
  const server = createServer(async (req, res) => {
    requested.push(req.url);
    if (req.url === '/redirect') {
      res.writeHead(307, { Location: '/unexpected' });
      return res.end();
    }
    if (req.method !== 'POST') {
      res.writeHead(405);
      return res.end();
    }
    if (req.url !== '/mcp' || req.headers.authorization !== `Bearer ${secret}`) {
      res.writeHead(403);
      return res.end();
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const { id, method, params } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    methods.push(method);
    if (method === 'notifications/initialized') {
      res.writeHead(202);
      return res.end();
    }
    const reply = method === 'initialize'
      ? { result: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'test', version: '1.0.0' } } }
      : method === 'tools/call' && params.name === 'notes.find'
        ? { result: { content: [{ type: 'text', text: params.arguments.query }] } }
        : { error: { code: -32601, message: 'Method not found' } };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id, ...reply }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  const address = `http://127.0.0.1:${server.address().port}`;
  const result = await callIntegration('mcp_notes-find', { query: 'Release' }, { env: config(`${address}/mcp`) });
  assert.deepEqual(result.data, { text: ['Release'], truncated: false });
  assert.deepEqual(methods, ['server/discover', 'initialize', 'notifications/initialized', 'tools/call']);

  await assert.rejects(callIntegration('mcp_notes-find', { query: 'Release' }, { env: config(`${address}/redirect`) }));
  assert(!requested.includes('/unexpected'));
});
