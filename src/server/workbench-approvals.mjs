import { approvalResult } from './agent.mjs';

export function workbenchOverview(workspace, integrations) {
  const configured = integrations.filter(item => item.configured);
  return {
    pendingCount: workspace.approvals.filter(item => item.status === 'pending').length,
    connectedCount: configured.length,
    calendarConnected: configured.some(item => ['icloud-calendar', 'google-calendar'].includes(item.id)),
  };
}

export function workbenchIntegrations(workspace, integrations) {
  return integrations.map(({id, name, description, actions, configured, issue}) => {
    const sync = workspace.jobs.calendarSources?.[id];
    return {id, name, description, actions, configured, ...(issue && {issue}),
      ...(configured && sync?.syncedAt && {sync: {syncedAt: sync.syncedAt, name: sync.name, calendarsSynced: sync.calendarsSynced}})};
  });
}

export function workbenchApprovals(workspace, integrations) {
  const providerNames = new Map(integrations.map(item => [item.id, item.name]));
  const items = workspace.approvals.map(item => {
    const action = item.action;
    const plan = item.externalPlan;
    return {
      id: item.id, detail: item.detail, createdAt: item.createdAt, decidedAt: item.decidedAt,
      requestedBy: item.requestedBy, tool: action.name, provider: providerNames.get(action.provider) || action.provider,
      sourceApprovalId: action.sourceApprovalId, ...approvalResult(item),
      ...(item.remoteReceipt && {receipt: item.remoteReceipt}),
      ...(plan && {sourceRecord: {provider: plan.sourceName, id: plan.taskId, title: plan.title}, targetName: plan.targetName}),
    };
  });
  // Older activities may have no recorded proposal ID. Preserve their own receipt and undo target.
  const activities = workspace.activity.filter(item => item.approvalId || item.undo?.kind === 'remote')
    .map(({id, approvalId, title, detail, status, createdAt, undone, undo}) => ({
      id, approvalId, title, detail, status, createdAt, undone,
      undoable: Boolean(undo) && !undone && status === 'done',
    }));
  return {items, activities};
}
