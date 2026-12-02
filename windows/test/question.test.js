// 用户选择对话框（ask_user_question）的等待态验证。
//
// 报告的缺陷：DSH 弹出「需要你选择」的对话框时，岛显示蓝色/青色，
// 而不是琥珀色。
//
// 根因：ask_user_question 被当作普通工具走 `tool` 态（#00D2AA）；
// 唯一能触发 waiting 的守卫是 `arg.startsWith('提问:')`，而真实参数是
// JSON（{"questions":[{"id":…}]}），那个前缀永远不命中。
//
// 语义：等用户选择 = 人在回路 = 智能体自己推进不了 = 与审批同级。
// 所以走 waiting 态（琥珀 #FFAA00），标题写「等待你的选择」以区别于审批。
'use strict';
const A = require('../src/activity');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (detail ? '  → ' + detail : '')); }
}

/** 真实 ask_user_question 调用（args 是 JSON 字符串，取自本机会话流）。 */
const REAL_ARGS = JSON.stringify({
  questions: [{
    id: 'target',
    header: '改哪一端',
    question: '你主要想改哪个平台的界面？（两端代码是各自独立的实现）',
    multi_select: true,
    options: [
      { label: 'Windows 端（Electron，推荐先改）', description: '在本机可直接运行' },
      { label: 'macOS 端（SwiftUI）', description: '本机是 Windows' },
    ],
  }],
});

function askedTool(args, time) {
  return {
    type: 'tool/call',
    time: time || 2000,
    data: { name: 'ask_user_question', callId: 'call_q1', arguments: args },
  };
}

console.log('\n=== Q1: ask_user_question 进入 waiting（不再是 tool）===');
{
  const c = new A.ActivityCursor();
  c.handle({ type: 'turn/start', time: 1000, data: {} }, 1000);
  c.handle(askedTool(REAL_ARGS), 2000);
  check('status === waiting', c.current.status === A.STATUS.WAITING, c.current.status);
  check('颜色是琥珀 #FFAA00',
    A.STATUS_META[c.current.status].glow === '#FFAA00', A.STATUS_META[c.current.status].glow);
  check('isWaitingApproval === true', c.current.isWaitingApproval === true);
  check('标题是「等待你的选择」', c.current.title === '等待你的选择', c.current.title);
  check('statusText 为空（不是审批某个工具）', c.current.statusText === null, String(c.current.statusText));
}

console.log('\n=== Q2: 详情取第一个问题的题干（不是整段 JSON）===');
{
  const c = new A.ActivityCursor();
  c.handle({ type: 'turn/start', time: 1000, data: {} }, 1000);
  c.handle(askedTool(REAL_ARGS), 2000);
  check('detail 是该问题的题干',
    c.current.detail.startsWith('你主要想改哪个平台的界面'), c.current.detail);
  check('detail 不含 JSON 噪声（没有 {"questions"）',
    !c.current.detail.includes('{"questions"') && !c.current.detail.includes('"id"'),
    c.current.detail);
  check('detail 长度受控（<= 120）', c.current.detail.length <= 120, String(c.current.detail.length));
}

console.log('\n=== Q3: extractQuestionText 对多种形态容错 ===');
{
  check('JSON 字符串 → 取题干', A.extractQuestionText(REAL_ARGS) === '你主要想改哪个平台的界面？（两端代码是各自独立的实现）',
    A.extractQuestionText(REAL_ARGS));
  check('已解析对象 → 同样取题干',
    A.extractQuestionText({ questions: [{ question: '选哪个？' }] }) === '选哪个？');
  check('没有 question 字段 → 退回 header',
    A.extractQuestionText({ questions: [{ header: '确认' }] }) === '确认');
  check('空 questions → null', A.extractQuestionText({ questions: [] }) === null);
  check('非 JSON 字符串 → null（如 "提问:xxx"）',
    A.extractQuestionText('提问:确认吗') === null, String(A.extractQuestionText('提问:确认吗')));
  check('undefined → null', A.extractQuestionText(undefined) === null);
  check('坏 JSON → null 且不抛错', A.extractQuestionText('{"questions":[') === null);
  check('null → null', A.extractQuestionText(null) === null);
}

console.log('\n=== Q4: 普通工具仍是青色（不能被误判）===');
{
  const c = new A.ActivityCursor();
  c.handle({ type: 'turn/start', time: 1000, data: {} }, 1000);
  c.handle({ type: 'tool/call', time: 2000, data: { name: 'ops_bash', callId: 'c9', arguments: 'ls -la' } }, 2000);
  check('ops_bash → tool 态', c.current.status === A.STATUS.TOOL, c.current.status);
  check('颜色是青色 #00D2AA',
    A.STATUS_META[c.current.status].glow === '#00D2AA', A.STATUS_META[c.current.status].glow);
}

console.log('\n=== Q5: 用户作答后（tool/result）解除等待 ===');
{
  const c = new A.ActivityCursor();
  c.handle({ type: 'turn/start', time: 1000, data: {} }, 1000);
  c.handle(askedTool(REAL_ARGS), 2000);
  const during = c.current.status;
  c.handle({ type: 'tool/result', time: 3000, data: { callId: 'call_q1', ok: true } }, 3000);
  check('等待期间是 waiting', during === A.STATUS.WAITING, during);
  check('作答后不再 waiting', c.current.status !== A.STATUS.WAITING, c.current.status);
  check('isWaitingApproval 已复位', c.current.isWaitingApproval === false);
}

console.log('\n=== Q6: humanInLoopTools 清单 ===');
{
  check('包含 ask_user_question',
    A.ActivityCursor.humanInLoopTools.includes('ask_user_question'),
    A.ActivityCursor.humanInLoopTools.join(','));
  check('不含普通工具 ops_bash',
    !A.ActivityCursor.humanInLoopTools.includes('ops_bash'));
}

console.log('\n=== Q7: 与审批态语义一致（同为 waiting / 同一颜色）===');
{
  const c1 = new A.ActivityCursor();
  c1.handle({ type: 'turn/start', time: 1000, data: {} }, 1000);
  c1.handle({ type: 'approval/asked', time: 2000, data: { id: 'a', toolName: 'ops_bash' } }, 2000);

  const c2 = new A.ActivityCursor();
  c2.handle({ type: 'turn/start', time: 1000, data: {} }, 1000);
  c2.handle(askedTool(REAL_ARGS), 2000);

  check('审批与选择框状态相同', c1.current.status === c2.current.status, c1.current.status + ' vs ' + c2.current.status);
  check('审批与选择框颜色相同', A.STATUS_META[c1.current.status].glow === A.STATUS_META[c2.current.status].glow);
  check('但标题不同（可区分）', c1.current.title !== c2.current.title,
    c1.current.title + ' vs ' + c2.current.title);
}

console.log('\n=== Q8: 多问题只取第一个（不撑爆详情行）===');
{
  const multi = JSON.stringify({
    questions: [
      { id: 'a', question: '第一个问题：改哪端？', options: [] },
      { id: 'b', question: '第二个问题：改什么？', options: [] },
    ],
  });
  const c = new A.ActivityCursor();
  c.handle({ type: 'turn/start', time: 1000, data: {} }, 1000);
  c.handle(askedTool(multi), 2000);
  check('detail 是第一个问题', c.current.detail === '第一个问题：改哪端？', c.current.detail);
}

console.log('\n通过 ' + pass + ' / 失败 ' + fail);
process.exit(fail === 0 ? 0 : 1);
