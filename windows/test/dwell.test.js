// 状态最小驻留（防抖）验证。
//
// 用户反馈：thinking ⇄ tool 切换太密集（实测一个会话 1030 次切换，
// 其中 thinking 502 / tool 480），蓝青高频闪烁，要求「至少稳定一秒以上」。
//
// 做法：状态判定逻辑不动，只在显示层做驻留控制 ——
//   - thinking / tool / done 之间互切：新状态须持续 >= MIN_DWELL_MS 才上位
//   - waiting / idle：立即上位（审批要立刻看到，空闲要立刻反映）
'use strict';
const A = require('../src/activity');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (detail ? '  → ' + detail : '')); }
}

/** 构造一个最小但合法的会话事件。 */
let SEQ = 0;
function ev(type, data, time) {
  SEQ += 1;
  return { type, seq: SEQ, time: time || 1000, data: data || {} };
}
function resetSeq() { SEQ = 0; }

/** 走真实入口 apply()，才能测到驻留结算。 */
function step(cursor, e, now) {
  cursor.apply([e], now, null);
  return cursor.current.status;
}

console.log('\n=== W1: 常量与例外清单 ===');
{
  check('MIN_DWELL_MS 是 1000（用户要求「稳定一秒以上」）',
    A.ActivityCursor.MIN_DWELL_MS === 1000, String(A.ActivityCursor.MIN_DWELL_MS));
  const inst = A.ActivityCursor.instantStatuses;
  check('waiting 不受驻留限制（审批必须立刻看到）', inst.includes('waiting'), inst.join(','));
  check('idle 不受驻留限制（空闲要立刻反映）', inst.includes('idle'), inst.join(','));
  check('thinking/tool/done 受限制', !inst.includes('thinking') && !inst.includes('tool') && !inst.includes('done'));
}

console.log('\n=== W2: thinking → tool 的抖动会被压住 ===');
{
  resetSeq();
  const c = new A.ActivityCursor();
  step(c, ev('turn/start'), 1000);                 // 首帧：立刻显示 thinking
  check('首拍立即显示 thinking（不能空着）', c.current.status === 'thinking', c.current.status);

  // 200ms 后来了 tool/call —— 不够 1s，应被压住
  const s1 = step(c, ev('tool/call', { name: 'ops_bash', callId: 'c1' }), 1200);
  check('200ms 内的 tool 不上位（仍显示 thinking）', s1 === 'thinking', s1);

  // 再过 300ms 来了 tool/result —— 候选被取消
  const s2 = step(c, ev('tool/result', { callId: 'c1' }), 1500);
  check('回到 thinking 时候选被清空', s2 === 'thinking', s2);
  check('候选已清空', c.pendingStatus === null, String(c.pendingStatus));
}

console.log('\n=== W3: 持续够 1000ms 的 tool 一定会上位 ===');
{
  resetSeq();
  const c = new A.ActivityCursor();
  step(c, ev('turn/start'), 1000);

  // tool/call 后持续轮询（每拍 250ms，模拟真实轮询）
  step(c, ev('tool/call', { name: 'ops_bash', callId: 'c1' }), 1200);   // 候选起点 1200
  check('第一拍仍是 thinking', c.current.status === 'thinking', c.current.status);

  step(c, ev('step/start', { step: 2 }), 1450);   // 只是别的无关事件
  check('1450 仍 thinking', c.current.status === 'thinking', c.current.status);

  step(c, ev('step/start', { step: 3 }), 2100);   // 2200-1200 >= 1000
  check('持续 900ms 还不满 → 仍 thinking', c.current.status === 'thinking', c.current.status);

  step(c, ev('step/start', { step: 4 }), 2250);   // 2250-1200 >= 1000
  check('持续 1050ms → tool 上位', c.current.status === 'tool', c.current.status);
}

console.log('\n=== W4: waiting 立刻上位（不等 1 秒）===');
{
  resetSeq();
  const c = new A.ActivityCursor();
  step(c, ev('turn/start'), 1000);          // thinking
  const s = step(c, ev('approval/asked', { id: 'a1', toolName: 'ops_bash' }), 1100);
  check('审批 100ms 后立刻变琥珀（waiting）', s === 'waiting', s);
  check('不需要等 1 秒', c.current.status === 'waiting');
}

console.log('\n=== W5: 用户选择框也立刻上位 ===');
{
  resetSeq();
  const c = new A.ActivityCursor();
  step(c, ev('turn/start'), 1000);
  const args = JSON.stringify({ questions: [{ id: 'q', question: '选哪个？', options: [] }] });
  const s = step(c, ev('tool/call', { name: 'ask_user_question', callId: 'q1', arguments: args }), 1050);
  check('ask_user_question 立刻 waiting', s === 'waiting', s);
}

console.log('\n=== W6: 从 waiting 恢复到 tool 也走驻留（不闪）===');
{
  resetSeq();
  const c = new A.ActivityCursor();
  step(c, ev('turn/start'), 1000);
  step(c, ev('approval/asked', { id: 'a1', toolName: 'ops_bash' }), 1100);   // waiting
  check('处于 waiting', c.current.status === 'waiting');

  const s = step(c, ev('approval/decided', { id: 'a1', outcome: 'allowed-once' }), 1200);
  check('审批结束后 100ms 内不立刻跳回 tool（避免一闪）', s === 'waiting', s);

  const s2 = step(c, ev('step/start', { step: 9 }), 2300);
  check('持续够 1s → 回到 tool', s2 === 'tool', s2);
}

console.log('\n=== W7: 高频抖动被量化收窄（关键指标）===');
{
  // 模拟真实模式：thinking → tool → thinking → tool … 每 150ms 一次
  resetSeq();
  const c = new A.ActivityCursor();
  const shown = [];
  let t = 1000;
  step(c, ev('turn/start'), t);
  shown.push(c.current.status);

  for (let i = 0; i < 20; i++) {
    t += 150;
    const isTool = i % 2 === 0;
    step(c, isTool
      ? ev('tool/call', { name: 'ops_bash', callId: 'c' + i })
      : ev('tool/result', { callId: 'c' + (i - 1) }), t);
    if (shown[shown.length - 1] !== c.current.status) shown.push(c.current.status);
  }
  // 未加限制时这里会有 20 次可见切换；加了之后应该极少。
  // 注意：150ms 间隔的抖动**从来攒不满 1 秒**，因此正确结果是
  // 「一次都不切、稳稳停在初始状态」—— 这正是用户要的「稳定」。
  const switches = shown.length - 1;
  check('150ms 间隔抖动 20 次 → 可见切换大幅减少（<= 2）', switches <= 2,
    '实际可见切换 ' + switches + ' 次：' + shown.join(' → '));
  check('持续抖动时状态保持稳定（不跟着抖）', shown.length === 1,
    '状态序列：' + shown.join(' → '));
}

console.log('\n=== W7b: 真实长任务不受影响（不会卡死）===');
{
  // 工具真的执行 5 秒 —— 驻留控制不该妨碍它正常显示成 tool
  resetSeq();
  const c = new A.ActivityCursor();
  let t = 1000;
  step(c, ev('turn/start'), t);
  step(c, ev('tool/call', { name: 'ops_bash', callId: 'long' }), (t += 100));
  // 之后每 250ms 轮询一次，但没有新事件（工具在慢慢跑）
  for (let i = 0; i < 8; i++) {
    t += 250;
    c.apply([], t, null);
  }
  check('工具持续执行 2 秒后显示为 tool', c.current.status === 'tool', c.current.status);

  // 结果回来 → 回到 thinking（同样要驻留）
  step(c, ev('tool/result', { callId: 'long' }), (t += 250));
  check('结果返回瞬间仍显示 tool（不闪）', c.current.status === 'tool', c.current.status);
  for (let i = 0; i < 5; i++) { t += 250; c.apply([], t, null); }
  check('够 1 秒后回到 thinking', c.current.status === 'thinking', c.current.status);
}

console.log('\n=== W8: 状态字段实时更新，只有 status 被压住 ===');
{
  resetSeq();
  const c = new A.ActivityCursor();
  step(c, ev('turn/start'), 1000);
  step(c, ev('tool/call', { name: 'ops_bash', callId: 'c1', arguments: 'ls -la' }), 1100);
  check('status 仍是 thinking（被压住）', c.current.status === 'thinking', c.current.status);
  check('但 currentTool 已实时更新为 ops_bash', c.current.currentTool === 'ops_bash', c.current.currentTool);
  check('toolCount 已实时 +1', c.toolCount === 1, String(c.toolCount));
}

console.log('\n=== W9: reset 清空驻留状态 ===');
{
  resetSeq();
  const c = new A.ActivityCursor();
  step(c, ev('turn/start'), 1000);
  step(c, ev('tool/call', { name: 'ops_bash', callId: 'c1' }), 1100);
  c.reset();
  check('shownStatus 清空', c.shownStatus === null, String(c.shownStatus));
  check('pendingStatus 清空', c.pendingStatus === null, String(c.pendingStatus));
  // 重放新会话时首拍仍要立刻显示
  resetSeq();
  const s = step(c, ev('turn/start'), 5000);
  check('reset 后首拍立即显示', s === 'thinking', s);
}

console.log('\n=== W10: 无事件时不崩 ===');
{
  resetSeq();
  const c = new A.ActivityCursor();
  const a = c.apply([], 1000, null);
  check('空事件流返回 idle 快照', a && a.status === 'idle', a && a.status);
}

console.log('\n通过 ' + pass + ' / 失败 ' + fail);
process.exit(fail === 0 ? 0 : 1);
