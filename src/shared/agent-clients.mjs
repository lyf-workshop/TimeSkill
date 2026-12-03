export const agentClients = Object.freeze(['codex', 'openclaw', 'claude', 'gemini', 'qoder']);

export const isAgentClient = client => agentClients.includes(client);
