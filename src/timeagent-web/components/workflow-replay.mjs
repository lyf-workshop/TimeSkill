import { esc, ico } from './ui.mjs';

const stepNames = ['用户指令', 'Skill 调用', '日历结果'];

export function replayHtml(record) {
  const event = record?.result?.event;
  const change = record?.steps?.find(step => step.after?.id === event?.id);
  if (!record?.verified || !record.prompt || !record.tool || !event?.id || !change) return '';
  const date = (value) => value?.slice(0, 10) || '';
  const clock = (value) => value?.slice(11, 16) || '';
  const time = event.start && event.end ? clock(event.start) + '–' + clock(event.end) : '';
  const at = new Date(record.executedAt);
  const stamp = Number.isNaN(at.getTime()) ? '' : new Intl.DateTimeFormat('zh-CN', {
    timeZone:'Asia/Shanghai',month:'long',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
  }).format(at);
  const args = record.arguments || {};
  return `<section class="workflow-replay" data-workflow-replay aria-label="已保存的真实工作流">
    <div class="workflow-replay-heading"><strong>${esc(record.platform)} 实测回放</strong>
      <small>${esc([record.model,stamp].filter(Boolean).join(' · '))}</small></div>
    <div class="workflow-steps" role="group" aria-label="查看工作流阶段">
      ${stepNames.map((name,i) => `<button type="button" data-replay-step="${i}" aria-pressed="${i===0}">${ico(['user','terminal','calendar'][i],15)}${name}</button>${i<2 ? '<span aria-hidden="true">→</span>' : ''}`).join('')}
    </div>
    <div class="workflow-frames" aria-live="polite">
      <div data-replay-frame><blockquote>${esc(record.prompt)}</blockquote></div>
      <div data-replay-frame hidden><code class="workflow-tool">${esc(record.tool)}</code>
        <dl class="workflow-arguments"><dt>标题</dt><dd>${esc(args.title)}</dd><dt>时间</dt><dd>${esc(date(args.start))}　${esc(clock(args.start))}–${esc(clock(args.end))}</dd><dt>地点</dt><dd>${esc(args.location)}</dd></dl></div>
      <div data-replay-frame hidden>${record.replyExcerpt ? `<p class="workflow-reply"><b>${esc(record.platform)} 回复节选</b>　${esc(record.replyExcerpt)}</p>` : ''}<div class="workflow-calendar-result"><div><small>北京时间</small><time>${esc(date(event.start))}</time></div>
        <div><strong>${esc(event.title)}</strong><span>${esc(time)}　${esc(event.location)}</span></div></div>
        <small class="workflow-receipt">已从测试工作区读回 · ${esc(event.id)}</small></div>
    </div>
    <footer><button type="button" data-replay-play>${ico('play',14)}<span>播放过程</span></button>
      <a href="./evidence/agent.json" target="_blank" rel="noopener">组会调用记录 ${ico('arrowUp',12)}</a></footer>
    <details class="workflow-import"><summary>另一条实测 · 把 ICS 附件交给 OpenClaw</summary>
      <p>用户让 OpenClaw 导入两项实验安排，再查询当天的日历。Skill 写入「材料实验预习」和「材料实验复盘」，OpenClaw 随后查回了两项记录。</p>
      <a href="./evidence/openclaw-import.json" target="_blank" rel="noopener">核对导入结果</a> · <a download href="./evidence/study-week.ics">下载本次示例附件</a></details>
  </section>`;
}

const mounted = new WeakSet();
export function bindReplay(root) {
  if (!root) return;
  const players = root.matches?.('[data-workflow-replay]') ? [root] : root.querySelectorAll('[data-workflow-replay]');
  for (const player of players) {
    if (mounted.has(player)) continue;
    mounted.add(player);
    const steps = [...player.querySelectorAll('[data-replay-step]')];
    const frames = [...player.querySelectorAll('[data-replay-frame]')];
    const play = player.querySelector('[data-replay-play]');
    let current = 0, timer = 0;
    function show(index) {
      current = index;
      steps.forEach((step,i) => step.setAttribute('aria-pressed', String(i === index)));
      frames.forEach((frame,i) => { frame.hidden = i !== index; });
    }
    function stop() {
      clearTimeout(timer);
      timer = 0;
      const ended = current === steps.length-1;
      play.innerHTML = ico(ended ? 'reset' : 'play',14) + '<span>' + (ended ? '重新播放' : current ? '继续播放' : '播放过程') + '</span>';
    }
    function advance() {
      if (!player.isConnected || document.hidden || player.closest('details:not([open])')) return stop();
      show(current+1);
      if (current === steps.length-1) return stop();
      timer = setTimeout(advance,3200);
    }
    for (const [i,step] of steps.entries()) {
      step.addEventListener('click',() => { show(i); stop(); });
    }
    play.addEventListener('click',() => {
      if (timer) return stop();
      if (current === steps.length-1) show(0);
      play.innerHTML = ico('pause',14) + '<span>暂停播放</span>';
      timer = setTimeout(advance,3200);
    });
    player.closest('details')?.addEventListener('toggle',event => { if (!event.currentTarget.open) stop(); });
  }
}
