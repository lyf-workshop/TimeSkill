import { randomUUID } from 'node:crypto';
import { inferAssistantAction, resolveAssistantModel } from './timeagent-assistant-model.mjs';
import { runWorkspaceTool } from './timeagent-service.mjs';
import { RequestError } from './workspace.mjs';

const source = '网页 Agent';
const expiryMs = 10 * 60_000;
let activeInferences = 0;

export function createWorkspaceAssistant({env, mode, store, publicOrigin}) {
  const personal = mode === 'personal';
  const proposals = new Map();
  function model(req) {
    const remoteDemo = !personal && publicOrigin && req.headers.host === new URL(publicOrigin).host;
    return resolveAssistantModel(env,!remoteDemo);
  }
  function invoke(trace,tool,args,requestId) {
    const {result} = runWorkspaceTool(store,{tool,arguments:args,requestId},source);
    trace.push({tool,arguments:args,result});
    return result;
  }
  function occupied(trace,event) {
    const check = invoke(trace,'check_conflicts',{start:event.start,end:event.end});
    return [...check.events,...check.ruleWindows.map(w => ({...w,title:w.ruleName}))];
  }
  function expire() {
    for (const [id,p] of proposals) if (p.expires <= Date.now()) proposals.delete(id);
  }
  return {
    async status(req) {
      const config = await model(req);
      return {workspace:personal ? 'personal' : 'demo',available:!!config.model,
        ...(config.model ? {model:config.model,local:config.local} : {reason:config.reason})};
    },
    async run(req,{message,workspace}) {
      if (workspace !== undefined && workspace !== (personal ? 'personal' : 'demo')) throw new RequestError('当前工作区与请求不一致。',409);
      if (typeof message !== 'string' || !message.trim() || message.length > 1000) throw new RequestError('请输入 1 至 1000 字的日程指令。');
      const config = await model(req);
      if (!config.model) throw new RequestError(config.reason,503);
      if (activeInferences >= 2) throw new RequestError('模型正在处理其他请求，请稍后重试。',429);
      let action;
      activeInferences++;
      try { action = await inferAssistantAction(config,env,message.trim()); }
      finally { activeInferences--; }
      if (!action) return {status:'clarification',reply:'请说明要查询的日期或空档时长；新建会议请提供名称和起止时间。'};
      // In the demonstration the only authoritative calendar belongs to this browser.
      if (!personal) return {status:'local_action',action,model:config.model};
      const trace = [];
      if (action.tool !== 'create_event') {
        const result = invoke(trace,action.tool,action.arguments);
        const free = action.tool === 'find_free_time';
        const rows = free ? result.slots : result.events;
        return {status:'completed',trace,rows,reply:`在个人工作区找到 ${rows.length} ${free ? '段符合条件的空档' : '项日程'}。`};
      }
      const event = action.arguments;
      const rows = occupied(trace,event);
      if (rows.length) return {status:'conflict',rows,trace,reply:'此时段已有日程或留空规则，请另选时间。'};
      expire();
      if (proposals.size >= 80) proposals.delete(proposals.keys().next().value);
      const id = randomUUID();
      proposals.set(id,{event,expires:Date.now()+expiryMs});
      return {status:'confirmation_required',proposal:{id,event},trace,reply:'核对时间与地点后，即可写入个人日历。'};
    },
    confirm({proposalId}) {
      if (!personal) throw new RequestError('示例日程须在当前浏览器确认。',404);
      expire();
      const proposal = proposals.get(proposalId);
      if (!proposal) throw new RequestError('本次待确认操作已失效，请重新运行指令。',409);
      if (proposal.completed) return proposal.completed;
      const {event} = proposal;
      const trace = [];
      if (occupied(trace,event).length) throw new RequestError('确认时该时段已被占用，请重新选择。',409);
      // These synchronous store operations run in one turn. No other user edit can enter between the recheck and create.
      const sourceKey = 'workbench-agent:'+proposalId;
      const saved = invoke(trace,'create_event',{...event,sourceKey},proposalId).event;
      const result = invoke(trace,'list_events',{start:event.start,end:event.end,sourceKey,includeBlocks:false});
      const readback = result.events.find(row => row.id === saved.id || row.seriesId === saved.id);
      if (!readback) throw new RequestError('工作台未能读回本次日程，请在执行记录中核对。',409);
      proposal.completed = {status:'completed',trace,readback,reply:'已在当前个人日历中写入并读回这场会议。'};
      return proposal.completed;
    },
  };
}
