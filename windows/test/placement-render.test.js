// placement / platformMode 端到端渲染验证。
//
// 为什么需要这一套：W1–W9 只验「配置读得对」，S8 只验「源码里有没有这段」。
// 两者都通过，仍可能是「读到了但渲染层没接」—— 而这恰好就是本次要修的
// 原始缺陷（placement 写进 client_settings 后没有任何代码读它）。
//
// 这里用 jsdom 把**生产渲染层本身**跑起来（src/index.html + renderer.js +
// styles.css），喂真实形状的快照，再断言 DOM 上真的出现了
// data-placement / data-theme 以及对应的圆角规则。
//
// 依赖 jsdom 是可选的：没装就跳过（CI 环境不一定有）。

'use strict';

const fs = require('node:fs');
const path = require('node:path');

let JSDOM;
try {
  ({ JSDOM } = require('jsdom'));
} catch {
  console.log('（跳过：未安装 jsdom。`npm i -D jsdom` 后重跑）');
  process.exit(0);
}

const SRC = path.join(__dirname, '..', 'src');
const html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(SRC, 'styles.css'), 'utf8');
const renderer = fs.readFileSync(path.join(SRC, 'renderer.js'), 'utf8');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (detail ? '  → ' + detail : '')); }
}

/** 造一个最小但形状正确的 v2 快照（字段口径对齐 snapshot.js buildSnapshot）。 */
function snap(config, extra) {
  return {
    version: 2,
    rev: 'r-' + JSON.stringify(config),
    config: Object.assign({
      scale: 1, glowEffect: true, expandOnHover: true,
      notchEnabled: true, idleHide: false, jumpEnabled: true,
      placement: 'notch', platformMode: 'auto',
    }, config),
    entries: [{
      id: 's1', status: 'thinking', title: '测试会话',
      elapsedText: '12s', stepText: '第 2 轮',
      todoDone: 1, todoTotal: 3, pendingTools: 0,
    }],
    bridge: { ok: true, port: 47311, pending: 0 },
    jump: null,
    ...(extra || {}),
  };
}

/**
 * 在 jsdom 里加载生产渲染层。
 *
 * 渲染层的入口是 `window.island.onSnapshot(...)`（preload 暴露）。
 * 这里用一个最小的 preload 替身把回调接住，然后手动喂快照。
 */
function boot() {
  const dom = new JSDOM(html, { runScripts: 'outside-only', pretendToBeVisual: true });
  const { window } = dom;

  // 记录渲染层注册进来的入口
  const api = { onSnapshot: null, onCursor: null, onJump: null };
  window.island = {
    onSnapshot: (fn) => { api.onSnapshot = fn; },
    onCursor: (fn) => { api.onCursor = fn; },
    onJump: (fn) => { api.onJump = fn; },
    setInteractive: () => {},
    jump: () => Promise.resolve(true),
    openDsh: () => Promise.resolve(true),
    openConfigDir: () => {},
    contextMenu: () => {},
    notify: () => {},
    hide: () => {},
    show: () => {},
    quit: () => {},
    toggleNotch: () => Promise.resolve(true),
    setDrag: () => {},
  };
  window.matchMedia = window.matchMedia || (() => ({
    matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }));
  // 渲染层会按需读这些 —— 给个空实现，避免它因为「没有宿主」而不挂载
  window.ResizeObserver = window.ResizeObserver || class {
    observe() {} unobserve() {} disconnect() {}
  };

  window.eval(renderer);
  return { dom, window, api };
}

console.log('\n=== R1: 渲染层确实挂上了快照入口 ===');
{
  const { window, api } = boot();
  check('window.island.onSnapshot 被注册', typeof api.onSnapshot === 'function');
  check('快照为 undefined 时不抛错', (() => {
    try { api.onSnapshot(undefined); return true; } catch { return false; }
  })());
  window.close();
}

console.log('\n=== R2: placement 真的反映到 DOM（本次修复的核心）===');
{
  const cases = ['notch', 'floating', 'top-right', 'top-left'];
  for (const p of cases) {
    const { window, api } = boot();
    api.onSnapshot(snap({ placement: p }));
    const el = window.document.getElementById('island');
    check('placement=' + p + ' → data-placement="' + p + '"',
      el.getAttribute('data-placement') === p, el.getAttribute('data-placement'));
    // :root 上也要有一份，CSS 的形态规则按它选择
    check('placement=' + p + ' → :root 同步',
      window.document.documentElement.getAttribute('data-placement') === p);
    window.close();
  }
}

console.log('\n=== R3: platformMode 映射到主题（恒为 windows）===');
{
  // 本渲染层只在 Windows 跑，主题恒为 windows。
  // 'macos' 已被移除：送进来也只会落到 windows，不会切到不存在的主题。
  const table = [['auto', 'windows'], ['windows', 'windows'], ['macos', 'windows']];
  for (const [mode, want] of table) {
    const { window, api } = boot();
    api.onSnapshot(snap({ platformMode: mode }));
    const el = window.document.getElementById('island');
    check('platformMode=' + mode + ' → data-theme="' + want + '"',
      el.getAttribute('data-theme') === want, el.getAttribute('data-theme'));
    window.close();
  }
}

console.log('\n=== R4: 非法值不炸、退回默认 ===');
{
  const { window, api } = boot();
  api.onSnapshot(snap({ placement: 'top_right', platformMode: 'fluent' }));
  const el = window.document.getElementById('island');
  check('非法 placement 退回 notch', el.getAttribute('data-placement') === 'notch',
    el.getAttribute('data-placement'));
  check('非法 platformMode 退回 windows 主题', el.getAttribute('data-theme') === 'windows',
    el.getAttribute('data-theme'));
  window.close();
}

console.log('\n=== R5: 配置变化能实时切属性（不重建 DOM）===');
{
  const { window, api } = boot();
  api.onSnapshot(snap({ placement: 'notch' }));
  const el = window.document.getElementById('island');
  const before = el;
  api.onSnapshot(snap({ placement: 'top-right' }));
  check('第二次快照后属性已切换', el.getAttribute('data-placement') === 'top-right',
    el.getAttribute('data-placement'));
  check('元素本体没被重建（同一个节点对象）',
    window.document.getElementById('island') === before);
  window.close();
}

console.log('\n=== R6: scale 真的写进了 --scale（0.5~2.0 全段）===');
{
  for (const s of [0.5, 1, 1.3, 1.6, 2]) {
    const { window, api } = boot();
    api.onSnapshot(snap({ scale: s }));
    const v = window.document.documentElement.style.getPropertyValue('--scale');
    check('scale=' + s + ' → --scale=' + s, v === String(s), v || '(空)');
    window.close();
  }
}

console.log('\n=== R7: CSS 形态规则存在且与 placement 对应 ===');
{
  check('非 notch 时四角全圆（药丸，不贴顶）',
    /\.island:not\(\[data-placement="notch"\]\)\s*\{[^}]*border-radius: var\(--r-collapsed\)/.test(css));
  check('非 notch 且展开时用展开半径',
    /\.island:not\(\[data-placement="notch"\]\)\[data-expanded="1"\]\s*\{[^}]*border-radius: var\(--r-expanded\)/.test(css));
  check('notch 仍保留「顶端方角贴屏」的默认规则',
    /\.island\s*\{[^}]*border-radius: 0 0 var\(--r-collapsed\) var\(--r-collapsed\)/.test(css));
}

console.log('\n=== R8: glowEffect 开关真的生效 ===');
{
  const on = boot();
  on.api.onSnapshot(snap({ glowEffect: true }));
  check('glowEffect=true → data-glow="1"',
    on.window.document.getElementById('island').getAttribute('data-glow') === '1');
  on.window.close();

  const off = boot();
  off.api.onSnapshot(snap({ glowEffect: false }));
  check('glowEffect=false → data-glow="0"',
    off.window.document.getElementById('island').getAttribute('data-glow') === '0');
  off.window.close();
}

console.log('\n通过 ' + pass + ' / 失败 ' + fail);
process.exit(fail === 0 ? 0 : 1);
