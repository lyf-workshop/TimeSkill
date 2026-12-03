const routes = new Set([
  'GET /api/timeagent/state',
  'POST /api/timeagent/tool',
  'GET /api/timeagent/assistant/status',
  'POST /api/timeagent/assistant/run',
  'POST /api/timeagent/assistant/confirm',
]);

export function isWorkbenchDataRoute(method, path) {
  return routes.has(method + ' ' + path);
}
