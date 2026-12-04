import { stageApproval } from './agent.mjs';
import { getIntegrations, integrationTools, validateIntegrationArgs, verifiedDraftRecipient } from './integrations.mjs';
import { toolEnabled } from './skill-catalog.mjs';
import { recordActivity, RequestError } from './workspace.mjs';

const providers = new Set(['feishu','google-tasks','gmail','notion','github']);
const clientId = '工作台应用操作';
const requestIdFormat = /^[a-zA-Z0-9_.:-]{1,100}$/;

function available(item, tool, workspace, env) {
  return item.configured && providers.has(item.id) && tool.provider === item.id && toolEnabled(workspace,tool.name)
    && (tool.name !== 'notion_create_page' || Boolean(env.NOTION_PARENT_PAGE_ID?.trim()));
}

export function workbenchAppTools(workspace, item, env) {
  return integrationTools.filter(tool => available(item,tool,workspace,env))
    .map(({name,description,schema,write}) => ({name,description,schema,mode:write ? 'write' : 'read'}));
}

export async function runAppAction(store, env, call, input) {
  if (input.workspaceId !== undefined && input.workspaceId !== store.get().workspaceId)
    throw new RequestError('当前工作区已变化，请刷新后重新核对。',409);
  const item = getIntegrations(env).find(i => i.id === input.provider);
  const tool = integrationTools.find(t => t.name === input.tool);
  if (!item || !tool || !available(item,tool,store.get(),env))
    throw new RequestError('此连接没有启用所选操作。',403);
  if (input.requestId !== undefined && (typeof input.requestId !== 'string' || !requestIdFormat.test(input.requestId)))
    throw new RequestError('请求 ID 格式无效。');
  const args = input.arguments === undefined ? {} : input.arguments;
  try { validateIntegrationArgs(args,tool.schema); }
  catch (error) { throw new RequestError(error.message); }
  if (tool.write && !input.requestId) throw new RequestError('写入提案需要唯一的请求 ID。');
  const activity = (status, detail) => store.mutate(state => {
    recordActivity(state,item.name + ' · ' + tool.name,detail,{kind:'tool',status});
  });
  try {
    if (!tool.write) {
      const { data } = await call(tool.name,args,{env});
      activity('done','已在个人工作台读取应用数据。');
      return {kind:'read',data};
    }
    const existing = store.get().approvals.some(a => a.requestedBy === clientId && a.action.requestId === input.requestId);
    if (tool.name === 'gmail_send_draft' && !existing) {
      const binding = env.AGENT_MANAGED_PROVIDER_BINDINGS?.gmail;
      const { data } = await call('gmail_get_draft',{draftId:args.draftId},{env});
      try { verifiedDraftRecipient(args,data); }
      catch (error) { throw new RequestError(error.message,409); }
      if (binding !== env.AGENT_MANAGED_PROVIDER_BINDINGS?.gmail) throw new RequestError('Gmail 连接已变化，请重新读取草稿。',409);
    }
    const { approvalId, status } = await stageApproval(store,tool,args,env,{clientId,requestId:input.requestId,call});
    return {kind:'proposal',approvalId,status};
  } catch (error) {
    const detail = String(error.message).slice(0,350);
    activity('failed',detail);
    if (error instanceof RequestError) throw error;
    throw new RequestError(detail,502);
  }
}
