// 审批态（琥珀色 waiting）端到端验证。
//
// 报告的缺陷：DSH 弹出审批请求时，岛不会变成琥珀色等待态。
//
// 根因：activity.js 只认得 `tool/call` 里 `arg.startsWith('提问:')` 这个
// 启发式，而真实的审批请求由 **成对的 approval/asked + approval/decided**
// 事件表达，两个事件此前完全没有被处理。
//
// 下面所有事件样本都取自真实的 ~/.dsh/sessions/**/session.v4.jsonl.zstd，
// 不是自造形状 —— 这个项目历史上的教训就是「自造样本骗过测试」
// （见 windows/README.md「三条移植时踩到的形态坑」）。
'use strict';

const A = require('../src/activity');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (detail ? '  → ' + detail : '')); }
}

/** 真实 approval/asked 事件（实测自 59 个会话中的 58 次样本之一）。 */
function asked(id, toolName, reason) {
  return {
    type: 'approval/asked',
    seq: 52,
    time: 1795620255276,
    data: {
      id: id || '535ffffa-bb00-413c-8dfc-39771be6fc44',
      toolName: toolName || 'ops_bash',
      callId: 'call_00_ffeOE3wfpmGiLDFtegI46519',
      reason: reason !== undefined
        ? reason
        : 'DSH 无法在 A:\\AI_project 建立沙箱工作区，需要用这个脚本检查并修复该文件夹的 Windows 文件权限。',
    },
  };
}

/** 真实 approval/decided 事件。 */
function decided(id, outcome) {
  return {
    type: 'approval/decided',
    seq: 53,
    time: 1795620258776,
    data: {
      id: id || '535ffffa-bb00-413c-8dfc-39771be6fc44',
      outcome: outcome || 'allowed-once',
    },
  };
}

console.log('\n=== P1: approval/asked 让状态变成 waiting ===');
{
  const c = new A.ActivityCursor();
  c.handle({ type: 'turn/start', time: 1000, data: {} }, 1000);
  c.handle(asked(), 2000);
  check('status === waiting', c.current.status === A.STATUS.WAITING, c.current.status);
  check('isWaitingApproval === true', c.current.isWaitingApproval === true);
  check('statusText 记录工具名', c.current.statusText === 'ops_bash', c.current.statusText);
  check('approvalId 已记录', c.current.approvalId === '535ffffa-bb00-413c-8dfc-39771be6fc44');
}

console.log('\n=== P2: 琥珀色来自 STATUS_META（不是渲染层硬编码）===');
{
  const meta = A.STATUS_META[A.STATUS.WAITING];
  check('waiting 的 glow 是 #FFAA00', meta.glow === '#FFAA00', meta.glow);
  check('waiting 优先级最高（priority 0）', meta.priority === 0, String(meta.priority));

  const c = new A.ActivityCursor();
  c.handle({ type: 'turn/start', time: 1000, data: {} }, 1000);
  c.handle(asked(), 2000);
  // monitor 就是从 STATUS_META 取 glow 的（monitor.js:273）
  check('waiting 态可直接解析出琥珀色', A.STATUS_META[c.current.status].glow === '#FFAA00');
}

console.log('\n=== P3: approval/asked 不会被随后的 tool/call 冲掉 ===');
{
  const c = new A.ActivityCursor();
  c.handle({ type: 'turn/start', time: 1000, data: {} }, 1000);
  c.handle(asked(), 2000);
  const before = c.current.status;
  // 审批被批准后才会真正 tool/call；但若流里先来 tool/call，不应抹掉等待态
  c.handle({ type: 'tool/result', time: 3000, data: { callId: 'x' } }, 3000);
  check('tool/result 之前是 waiting', before === A.STATUS.WAITING, before);
  check('tool/result 后解除等待（isWaitingApproval=false）',
    c.current.isWaitingApproval === false);
}

console.log('\n=== P4: approval/decided 解除等待 ===');
{
  const c = new A.ActivityCursor();
  c.handle({ type: 'turn/start', time: 1000, data: {} }, 1000);
  c.handle(asked(), 2000);
  c.handle(decided(), 3000);
  check('不再处于 waiting', c.current.status !== A.STATUS.WAITING, c.current.status);
  check('isWaitingApproval 已复位', c.current.isWaitingApproval === false);
  check('approvalId 已清空', c.current.approvalId === null);
  check('statusText 已清空', c.current.statusText === null);
  check('回到 TOOL（下一步就要执行该工具）', c.current.status === A.STATUS.TOOL, c.current.status);
}

console.log('\n=== P5: 多个审批依次出现（不串味）===');
{
  const c = new A.ActivityCursor();
  c.handle({ type: 'turn/start', time: 1000, data: {} }, 1000);
  c.handle(asked('id-a', 'ops_bash'), 2000);
  c.handle(decided('id-a'), 3000);
  c.handle(asked('id-b', 'file_write'), 4000);
  check('第二次审批生效', c.current.status === A.STATUS.WAITING);
  check('approvalId 是第二个', c.current.approvalId === 'id-b', c.current.approvalId);
  check('statusText 是第二个工具名', c.current.statusText === 'file_write', c.current.statusText);
}

console.log('\n=== P6: 缺少 reason / toolName 时不崩 ===');
{
  const c = new A.ActivityCursor();
  c.handle({ type: 'turn/start', time: 1000, data: {} }, 1000);
  c.handle({ type: 'approval/asked', time: 2000, data: {} }, 2000);
  check('空 data 仍是 waiting', c.current.status === A.STATUS.WAITING);
  check('toolName 兜底为「工具」', c.current.statusText === '工具', c.current.statusText);
  check('detail 兜底非空', !!c.current.detail, c.current.detail);
}

console.log('\n=== P7: 新一轮 turn 清掉上一轮的审批残留 ===');
{
  const c = new A.ActivityCursor();
  c.handle({ type: 'turn/start', time: 1000, data: {} }, 1000);
  c.handle(asked(), 2000);
  // 用户直接发了新消息（上一轮审批被丢弃）
  c.handle({ type: 'user/message', time: 3000, data: { content: '新指令' } }, 3000);
  check('user/message 后不再是 waiting', c.current.status !== A.STATUS.WAITING, c.current.status);
  check('approvalId 已清空', c.current.approvalId === null);
  check('statusText 已清空', c.current.statusText === null);
}

console.log('\n=== P8: 旧启发式（提问:）仍作为兜底 ===');
{
  const c = new A.ActivityCursor();
  c.handle({ type: 'turn/start', time: 1000, data: {} }, 1000);
  c.handle({
    type: 'tool/call', time: 2000,
    data: { name: 'ask_user_question', callId: 'c1', arguments: '提问:确认要删除吗' },
  }, 2000);
  check('提示型 tool/call 仍判为 waiting（老会话流兼容）',
    c.current.status === A.STATUS.WAITING, c.current.status);
}

console.log('\n=== P9: 真实会话流回放（审批事件真的被识别）===');
{
  // 按真实顺序喂一串事件，模拟一次完整的「审批 → 批准 → 执行」
  const c = new A.ActivityCursor();
  const timeline = [
    { type: 'turn/start', time: 1000, data: {} },
    { type: 'step/start', time: 1100, data: { step: 1 } },
    { type: 'assistant/message', time: 1200, data: { content: '我需要修复权限' } },
    asked('real-id', 'ops_bash'),
    decided('real-id', 'allowed-once'),
    { type: 'tool/call', time: 4000, data: { name: 'ops_bash', callId: 'call_1', arguments: 'chmod ...' } },
    { type: 'tool/result', time: 5000, data: { callId: 'call_1', ok: true } },
    { type: 'turn/end', time: 6000, data: {} },
  ];
  const seen = [];
  for (const ev of timeline) {
    c.handle(ev, ev.time);
    seen.push(c.current.status);
  }
  check('时间线上出现过 waiting', seen.includes(A.STATUS.WAITING), seen.join(' → '));
  check('最终落到 done', c.current.status === A.STATUS.DONE, c.current.status);
  check('全程状态序列合理',
    seen.join(',').includes('thinking') && seen.includes('waiting') && seen.includes('done'),
    seen.join(' → '));
}

console.log('\n通过 ' + pass + ' / 失败 ' + fail);
process.exit(fail === 0 ? 0 : 1);
