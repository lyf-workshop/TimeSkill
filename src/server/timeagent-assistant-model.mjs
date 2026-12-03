import { modelConfiguration } from './agent.mjs';
import { campusDay, DAY, dateTime, epoch, MINUTE, shiftDay } from '../shared/timeagent-model.mjs';
import { RequestError } from './workspace.mjs';

const ollama = 'http://127.0.0.1:11434';
const actions = ['list_events', 'find_free_time', 'create_event', 'clarify'];
const fields = {
  action: { type: 'string', enum: actions }, start: { type: 'string' }, end: { type: 'string' },
  title: { type: 'string' }, location: { type: 'string' }, minutes: { type: 'integer' }, type: { type: 'string', enum: ['course','exam','meeting','sport','personal','focus'] },
};
const schema = { type: 'object', additionalProperties: false, required: ['action','start','end'], properties: fields };
const unavailable = '未连接到可用的大模型。可在本机启动已有的 Ollama 对话模型，或在个人服务配置兼容模型。';

export async function resolveAssistantModel(env, discoverLocal = true) {
  if (env.TIMEAGENT_WEB_AI === 'off') return { reason: '服务已关闭网页 AI。' };
  const configured = modelConfiguration(env);
  if (env.AGENT_MODEL || env.AGENT_MODEL_BASE_URL) {
    if (!configured.configured) return { reason: configured.issue || '请完整设置模型名称和模型地址。' };
    const local = ['127.0.0.1','localhost','[::1]'].includes(new URL(configured.baseURL).hostname);
    return { provider: 'configured', model: configured.name, baseURL: configured.baseURL.replace(/\/$/,''), local };
  }
  if (!discoverLocal) return { reason:'该站点尚未配置专用演示模型。' };
  try {
    const response = await fetch(ollama + '/api/tags', { redirect: 'error', signal: AbortSignal.timeout(1800) });
    if (!response.ok) return { reason: unavailable };
    const { models } = await response.json();
    // Restrict discovery to installed chat models. Ollama cloud entries can have local metadata.
    const candidates = models.filter(item => typeof item.name === 'string' && !item.remote_model && !item.remote_host
      && !/cloud|embed|coder|translate|vision-only/i.test(item.name) && item.size > 100_000_000);
    const families = [/^gemma4:/i, /^qwen(2\.5|3(?:\.\d+)?):/i, /^gemma3:/i, /^llama3(?:\.\d+)?:/i, /^deepseek-r1:/i];
    for (const family of families) {
      const selected = candidates.filter(item => family.test(item.name)).sort((a,b) => a.size - b.size)[0];
      if (selected) return { provider: 'ollama', model: selected.name, baseURL: ollama, local: true };
    }
  } catch { /* Service stopped, incompatible, or unavailable. */ }
  return { reason: unavailable };
}

function systemInstruction(now) {
  const today = campusDay(now);
  const weekday = day => '周' + '日一二三四五六'[new Date(epoch(day)).getUTCDay()];
  const dates = Array.from({ length: 15 }, (_, i) => shiftDay(today, i)).map(day => day + weekday(day)).join('，');
  return [
    '你是校园日历意图解析器。只返回一个 JSON 对象。不得代答日程或猜测空闲，只选择下面的一项。',
    'list_events 查询日程，问课程时附 type:"course"。find_free_time 查空档，minutes 是所需连续分钟（未指定为30）。',
    'create_event 仅用于明确要求新增一次组会、讨论会或会议，必须有明确的日期、开始时间和结束时间或时长，title 从请求提取。不可将查空、建议、否定、修改、删除或复合请求解释成新建。其他或信息不足用 clarify。',
    '创建会议时，如果用户给出地点，照原文附上 location。不要编造地点或会议名称。',
    'start 和 end 为北京时间 YYYY-MM-DDTHH:mm，不加秒/时区。查询是左闭右开。单日全天从该日00:00到次日00:00，下午是12:00至18:00。创建应按用户要求计算结束时间。只返回该操作相关字段。不要输出说明。',
    '每次都输出 action、start、end。需要询问用户时返回 {"action":"clarify","start":"","end":""}。',
    '空档示例 {"action":"find_free_time","start":"2030-01-01T12:00","end":"2030-01-01T18:00","minutes":60}。',
    '新建示例：2030年1月2日9点到10点在图书馆开读书讨论会 → {"action":"create_event","start":"2030-01-02T09:00","end":"2030-01-02T10:00","title":"读书讨论会","location":"图书馆"}。',
    '当前北京时间 ' + new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'}).format(now)
      + '。今天=' + today + '，明天=' + shiftDay(today,1) + '，后天=' + shiftDay(today,2) + '。近日日期：' + dates,
  ].join('\n');
}

function checkIntent(value) {
  if (!value || !actions.includes(value.action) || Object.keys(value).some(key => !Object.hasOwn(fields,key))) return null;
  if (value.action === 'clarify') return null;
  let start, end;
  try {
    start = dateTime(value.start, { allowDate: value.action !== 'create_event' });
    end = dateTime(value.end, { allowDate: value.action !== 'create_event' });
  } catch { return null; }
  const duration = epoch(end) - epoch(start);
  if (duration <= 0 || duration > 31 * DAY) return null;
  const args = {start,end};
  if (value.action === 'create_event') {
    if (typeof value.title !== 'string' || !value.title.trim() || value.title.length > 100 || duration > 8 * 60 * MINUTE) return null;
    if (value.location !== undefined && (typeof value.location !== 'string' || value.location.length > 240)) return null;
    return { tool: value.action, arguments: {...args, title:value.title.trim(), type:'meeting',
      ...(value.location?.trim() && {location:value.location.trim()})} };
  }
  args.calendarScope = 'workspace';
  if (value.action === 'find_free_time') {
    const minutes = value.minutes ?? 30;
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 840) return null;
    args.minutes = minutes;
  } else {
    args.limit = 50;
    if (value.type !== undefined) {
      if (!fields.type.enum.includes(value.type)) return null;
      args.type = value.type;
    }
  }
  return {tool:value.action, arguments:args};
}

export async function inferAssistantAction(config, env, message) {
  const native = config.provider === 'ollama';
  const messages = [{ role:'system', content:systemInstruction(new Date()) }, {role:'user', content:message}];
  const body = native ? {model:config.model, messages, stream:false, format:schema,
    ...(config.model.startsWith('gemma4:') && {think:false}), options:{temperature:0,num_ctx:2048,num_predict:384}}
    : {model:config.model, messages, stream:false, temperature:0, response_format:{type:'json_object'},
      ...(env.AGENT_MODEL_DISABLE_THINKING === 'true' && {enable_thinking:false})};
  const headers = {'Content-Type':'application/json'};
  if (!native && env.AGENT_MODEL_API_KEY?.trim()) headers.Authorization = 'Bearer ' + env.AGENT_MODEL_API_KEY.trim();
  let content;
  try {
    const response = await fetch(config.baseURL + (native ? '/api/chat' : '/chat/completions'), {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(120_000), headers, body:JSON.stringify(body),
    });
    if (!response.ok) throw new Error('provider');
    const data = await response.json();
    content = native ? data.message?.content : data.choices?.[0]?.message?.content;
  } catch {
    throw new RequestError('模型没有完成本次解析。请检查模型是否可用后重试。',503);
  }
  try { return checkIntent(JSON.parse(content)); }
  catch { return null; }
}
