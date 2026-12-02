// 交互修正验证：①完成态扫光停用 ②拖窗改为中键。
//
// ① 用户反馈：绿色完成态有一条从左到右的闪光，不需要。
//    那是 .band::before 的 done-glint 一次性扫光。
//
// ② 用户反馈：岛会粘在鼠标指针上跟着跑。
//    根因是 BrowserWindow 的 movable:true —— Windows 把窗口声明为系统可拖拽，
//    鼠标在窗口任意位置按下移动时系统直接接管成原生窗口拖拽（HTCAPTION），
//    绕过渲染层的「点击 vs 拖动」判断。
//    修法：movable:false + 渲染层自定义拖窗改为**中键**触发。
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '..', 'src');
const css = fs.readFileSync(path.join(SRC, 'styles.css'), 'utf8');
const renderer = fs.readFileSync(path.join(SRC, 'renderer.js'), 'utf8');
const main = fs.readFileSync(path.join(SRC, 'main.js'), 'utf8');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (detail ? '  → ' + detail : '')); }
}
function declOf(text, sel) {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(?:^|\\})\\s*' + esc + '\\s*\\{([^}]*)\\}', 'gm');
  let m, out = '';
  while ((m = re.exec(text))) out += m[1];
  return out;
}

console.log('\n=== D1: 完成态扫光已停用 ===');
{
  check('存在扫光停用段落', /扫光停用/.test(css));
  const block = /─ 扫光停用[^\n]*\n[\s\S]*$/m.exec(css)[0];
  check('停用块命中 data-status="done" 的 .band::before',
    /\.island\[data-status="done"\]\s+\.band::before/.test(block));
  check('停用块设置 animation: none', /animation:\s*none/.test(block));
  check('停用块设置 display: none', /display:\s*none/.test(block));
  // 定位真实的小节标题（带 ─ 装饰线的那一行），避开注释里的交叉引用
  check('停用块在原始规则之后（层叠胜出）',
    css.indexOf('───────────────── 扫光停用') > css.indexOf('.island[data-status="done"][data-glow="1"] .band::before'));
}

console.log('\n=== D2: 两条扫光**都**已停用（tool 循环 + done 一次性）===');
{
  // 第一版只停了 done，用户回来说「还有」—— 真正的主因是 tool 的 3s 循环流光。
  // 这两条都必须停，少一条用户就会继续看到闪。
  check('.band::after（工具流光）仍在样式表里留档', /\.band::after\s*\{/.test(css));
  check('band-sheen keyframes 仍在（留档，便于恢复）', /@keyframes band-sheen/.test(css));
  check('done-glint keyframes 仍在（留档）', /@keyframes done-glint/.test(css));

  const disableBlock = /─ 扫光停用[^\n]*\n[\s\S]*$/m.exec(css)[0].replace(/\/\*[\s\S]*?\*\//g, '');
  check('停用块覆盖 tool 态的 .band::after',
    /\.island\[data-status="tool"\]\[data-glow="1"\]\s+\.band::after/.test(disableBlock));
  check('停用块覆盖 done 态的 .band::before',
    /\.island\[data-status="done"\]\[data-glow="1"\]\s+\.band::before/.test(disableBlock));
}

console.log('\n=== D3: 窗口不再是系统可拖拽（movable:false）===');
{
  const createBlock = /new BrowserWindow\(\{([\s\S]*?)\}\)/.exec(main);
  check('找到 BrowserWindow 配置', !!createBlock);
  if (createBlock) {
    check('movable 为 false', /movable:\s*false/.test(createBlock[1]),
      (/movable:\s*\w+/.exec(createBlock[1]) || ['(未设置)'])[0]);
    check('注释说明了为什么（HTCAPTION / 粘鼠标）',
      /HTCAPTION|粘在鼠标|系统可拖拽/.test(main));
  }
}

console.log('\n=== D4: 拖窗改由渲染层的**中键**触发 ===');
{
  check('定义了 DRAG_BUTTON', /const DRAG_BUTTON\s*=\s*1/.test(renderer),
    (/const DRAG_BUTTON\s*=\s*\d+/.exec(renderer) || ['(缺失)'])[0]);
  check('DRAG_BUTTON 是 1（中键，MouseEvent.button 口径）',
    /const DRAG_BUTTON\s*=\s*1/.test(renderer));

  const downFn = /function onDragDown\(ev\)\s*\{([\s\S]*?)\n  \}/.exec(renderer);
  check('找到 onDragDown', !!downFn);
  if (downFn) {
    const body = downFn[1];
    check('判定中键', /ev\.button\s*===\s*DRAG_BUTTON/.test(body));
    check('左键需要 Alt 才允许（没有中键的逃生口）',
      /ev\.button\s*===\s*0\s*&&\s*ev\.altKey/.test(body));
    check('纯左键**不再**能启动拖窗（无 Alt 的 button===0 不成立）',
      !/if\s*\(\s*ev\.button\s*!==\s*0\s*\|\|\s*!state\.interactive\s*\)\s*return;/.test(body),
      '仍在用旧的「左键即拖」判定');
    check('中键时 preventDefault（掐掉自动滚动）', /preventDefault\(\)/.test(body));
  }
}

console.log('\n=== D5: 保留拖拽阈值（区分点击与拖动）===');
{
  check('DRAG_THRESHOLD_PX 仍定义', /const DRAG_THRESHOLD_PX\s*=\s*\d+/.test(renderer),
    (/const DRAG_THRESHOLD_PX\s*=\s*\d+/.exec(renderer) || ['(缺失，常量被误删)'])[0]);
  const moveFn = /function onDragMove\(ev\)\s*\{([\s\S]*?)\n  \}/.exec(renderer);
  check('找到 onDragMove', !!moveFn);
  if (moveFn) {
    check('位移小于阈值时不启动', /Math\.hypot\(dx, dy\)\s*<\s*DRAG_THRESHOLD_PX/.test(moveFn[1]));
    check('真正开始拖才 setPointerCapture', /setPointerCapture/.test(moveFn[1]));
  }
}

console.log('\n=== D6: 中键的浏览器默认行为被拦掉 ===');
{
  check('拦截 auxclick（自动滚动）',
    /addEventListener\('auxclick'/.test(renderer));
  check('拦截中键 mousedown', /addEventListener\('mousedown'/.test(renderer));
  check('只拦中键，不误伤左键',
    /ev\.button\s*===\s*DRAG_BUTTON/.test(renderer));
}

console.log('\n=== D7: 拖拽 IPC 链路完好（没有被改坏）===');
{
  check('主进程仍处理 drag-start',
    /ipcMain\.handle\('island:drag-start'/.test(main));
  check('主进程仍处理 drag-move',
    /ipcMain\.handle\('island:drag-move'/.test(main));
  check('主进程仍处理 drag-end',
    /ipcMain\.handle\('island:drag-end'/.test(main));
  check('渲染层仍调用拖窗 IPC',
    /window\.island\.dragStart\(\)/.test(renderer)
    && /window\.island\.dragMove\(/.test(renderer)
    && /window\.island\.dragEnd\(\)/.test(renderer));
}

console.log('\n=== D2b: jsdom 实算：任何状态都没有扫光动画 ===');
{
  let JSDOM = null;
  try { ({ JSDOM } = require('jsdom')); } catch { /* 无 jsdom 则跳过 */ }
  if (!JSDOM) {
    console.log('  （跳过：未安装 jsdom）');
  } else {
    const probe = (st) => {
      const html = '<!DOCTYPE html><html><head><style>' + css + '</style></head><body>'
        + '<div class="island" data-status="' + st + '" data-glow="1" data-live="1">'
        + '<div class="island-clip"><div class="band" id="b"></div></div></div></body></html>';
      const w = new JSDOM(html, { pretendToBeVisual: true }).window;
      const b = w.document.getElementById('b');
      return {
        after: w.getComputedStyle(b, '::after'),
        before: w.getComputedStyle(b, '::before'),
      };
    };
    for (const st of ['idle', 'thinking', 'tool', 'waiting', 'done']) {
      const r = probe(st);
      const noAfterAnim = r.after.animationName === 'none' || r.after.animationName === '';
      const noBeforeAnim = r.before.animationName === 'none' || r.before.animationName === '';
      check(st + ' 态无扫光动画', noAfterAnim && noBeforeAnim,
        '::after=' + r.after.animationName + ' ::before=' + r.before.animationName);
    }
    // 反向确认：工具态那条循环流光确实是被人为停掉的，不是本来就没有
    const tool = probe('tool');
    check('tool 态 .band::after 被置为不显示', tool.after.display === 'none', tool.after.display);
  }
}

console.log('\n=== D8: 审批态仍有可见提示（关辉光后的替代方案）===');{
  // 关掉 .island::after 后，原本挂在上面的「等待确认外圈心跳」跟着失效了。
  // 审批是唯一必须主动吸引注意的场景，必须有替代提示，否则用户根本注意不到。
  check('存在审批态高亮替代段落', /审批态的高亮替代/.test(css));
  const block = /审批态的高亮替代[\s\S]*$/m.exec(css)[0];
  check('waiting 态画 outline', /\.island\[data-status="waiting"\]\[data-glow="1"\]\s*\{[^}]*outline:/.test(block)
    || /\.island\[data-status="waiting"\]\[data-glow="1"\]\s*\{/.test(block));
  // 直接取 waiting 那条**规则块本身**的声明（不含注释、不含后续 keyframes）
  const rule = /\.island\[data-status="waiting"\]\[data-glow="1"\]\s*\{([^}]*)\}/.exec(css);
  check('找到 waiting 的高亮规则', !!rule);
  if (rule) {
    const body = rule[1].replace(/\/\*[\s\S]*?\*\//g, '');
    check('替代方案用 outline 而非 box-shadow（不填平圆角）',
      /outline:/.test(body) && !/box-shadow/.test(body),
      body.replace(/\s+/g, ' ').trim().slice(0, 100));
    check('外圈不参与布局（outline-offset 而非 margin/padding）',
      /outline-offset/.test(body));
  }
  check('有 outline-heartbeat 关键帧', /@keyframes outline-heartbeat/.test(css));
  check('glow=0 时 outline 一并关闭',
    /\.island\[data-status="waiting"\]\[data-glow="0"\]\s*\{[^}]*outline:\s*none/.test(block)
    || /data-glow="0"[\s\S]{0,120}outline:\s*none/.test(block));
}

console.log('\n=== D9: jsdom 实算：只有 waiting 有外圈 ===');
{
  let JSDOM = null;
  try { ({ JSDOM } = require('jsdom')); } catch { /* 无 jsdom 则跳过 */ }
  if (!JSDOM) {
    console.log('  （跳过：未安装 jsdom）');
  } else {
    const probe = (status, glow) => {
      const html = '<!DOCTYPE html><html><head><style>' + css + '</style></head><body>'
        + '<div class="island" data-status="' + status + '" data-glow="' + glow + '" id="i">'
        + '<div class="island-clip"><div class="band"></div></div></div></body></html>';
      const w = new JSDOM(html, { pretendToBeVisual: true }).window;
      const s = w.getComputedStyle(w.document.getElementById('i'));
      return { style: s.outlineStyle, anim: s.animationName };
    };
    const wait = probe('waiting', '1');
    check('waiting + glow=1 → 有 outline', wait.style === 'solid', wait.style);
    check('waiting + glow=1 → 有心跳动画', wait.anim === 'outline-heartbeat', wait.anim);

    for (const st of ['thinking', 'tool', 'done', 'idle']) {
      const r = probe(st, '1');
      check(st + ' 不画外圈', r.style === 'none', r.style);
    }
    const off = probe('waiting', '0');
    check('waiting + glow=0 → 外圈关闭', off.style === 'none' && off.anim === 'none',
      off.style + ' / ' + off.anim);
  }
}

console.log('\n通过 ' + pass + ' / 失败 ' + fail);
process.exit(fail === 0 ? 0 : 1);
