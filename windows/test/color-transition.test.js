// 状态色过渡（绿→黄→蓝）验证。
//
// 报告的缺陷：状态色变化时是硬切，没有过渡。
//
// 根因：--glow 是普通 CSS 变量，字符串替换式的，**不可插值**；
// renderer 每拍直接 setProperty 新值，所有消费点同一帧跳到新色。
//
// 修法：用 @property 把它注册成 <color>，再给 :root 与逐元素写 --dot
// 的地方各写一条 transition。
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'styles.css'), 'utf8');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (detail ? '  → ' + detail : '')); }
}

function declOf(sel) {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(?:^|\\})\\s*' + esc + '\\s*\\{([^}]*)\\}', 'gm');
  let m, out = '';
  while ((m = re.exec(css))) out += m[1];
  return out;
}

console.log('\n=== C1: @property 注册（没有它，transition 对变量无效）===');
{
  const glow = /@property\s+--glow\s*\{([^}]*)\}/.exec(css);
  check('--glow 用 @property 注册', !!glow);
  if (glow) {
    check('syntax 是 <color>（可插值的前提）',
      /syntax:\s*['"]<color>['"]/.test(glow[1]), glow[1].replace(/\s+/g, ' ').trim());
    check('inherits: true（--glow 定义在 :root，靠继承下发）',
      /inherits:\s*true/.test(glow[1]));
    check('有 initial-value', /initial-value:\s*#/.test(glow[1]));
  }

  const dot = /@property\s+--dot\s*\{([^}]*)\}/.exec(css);
  check('--dot 也注册为 <color>（状态点是逐元素写的）',
    !!dot && /syntax:\s*['"]<color>['"]/.test(dot[1]) && /inherits:\s*true/.test(dot[1]));
}

console.log('\n=== C2: :root 上挂了颜色过渡 ===');
{
  const root = declOf(':root');
  check('transition 包含 --glow', /transition:[^;]*--glow\s+var\(--glow-ms\)/.test(root),
    (/transition:[^;]*/.exec(root) || [''])[0].slice(0, 90));
  check('transition 包含 --dot', /transition:[^;]*--dot\s+var\(--glow-ms\)/.test(root));
  check('时长走 --glow-ms 变量（单一来源）', /--glow-ms:/.test(root));
}

console.log('\n=== C2b: 时长取值合理（颜色比位移慢，但要短到不拖沓）===');
{
  const m = /--glow-ms:\s*(\d+)ms/.exec(css);
  const ms = m ? Number(m[1]) : 0;
  check('--glow-ms 已定义且是数字', !!m, m ? m[1] : '(缺失)');
  // 280ms 是初版值，用户实测「太快」；低于它说明又被人改回去了
  check('时长 >= 400ms（280ms 被用户实测判定为太快）', ms >= 400, ms + 'ms');
  check('时长 <= 1200ms（再长会与下次状态变化打架）', ms <= 1200, ms + 'ms');
  check('比形变弹簧 340ms 慢（形状先到位、颜色随后追上）', ms > 340, ms + 'ms');
}

console.log('\n=== C2c: 时长没有散落在各处的硬编码 ===');
{
  // 先剥掉注释：否则文档里提到的「280ms」会被当成真实声明，
  // 产生「明明改对了却报硬编码」的假红（这条检查本身踩过一次）。
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const decls = [];
  const re = /transition:\s*([^;}]+)/g;
  let m;
  while ((m = re.exec(stripped))) decls.push(m[1].trim());
  check('至少解析出若干条 transition（否则检查无意义）', decls.length >= 4, String(decls.length));

  const glowHard = decls.filter((d) => /(?:^|[,\s])--(?:glow|dot)\s+\d+m?s/.test(d));
  check('没有「--glow/--dot Nms」形式的硬编码', glowHard.length === 0, glowHard.join(' | '));

  const bgHard = decls.filter((d) => /(?:^|[,\s])background(?:-color)?\s+\d+m?s/.test(d));
  check('没有「background Nms」形式的硬编码', bgHard.length === 0, bgHard.join(' | '));
}

console.log('\n=== C3: 状态点自己也过渡（:root 管不到元素级 inline 变量）===');
{
  const dot = declOf('.dot');
  check('.dot 的 transition 含 --dot', /transition:[^;]*--dot\s+var\(--glow-ms\)/.test(dot),
    (/transition:[^;]*/.exec(dot) || [''])[0].slice(0, 90));
  check('.dot 的 transition 含 background-color', /transition:[^;]*background-color/.test(dot));
  check('.dot 仍未过渡 box-shadow（契约 §6.2 禁止）',
    !/transition:[^;]*box-shadow/.test(dot));
}

console.log('\n=== C4: 主要着色面都跟随过渡 ===');
{
  const band = declOf('.band');
  check('.band（内发光带）过渡 background', /transition:[^;]*background\s+var\(--glow-ms\)/.test(band),
    (/transition:[^;]*/.exec(band) || [''])[0].slice(0, 120));

  const fill = declOf('.pressure-fill');
  check('.pressure-fill（压力条）过渡 background', /transition:[^;]*background\s+var\(--glow-ms\)/.test(fill));
  check('.pressure-fill 仍保留 width 的 snap 过渡',
    /transition:[^;]*width\s+260ms/.test(fill));

  const badge = declOf('.badge');
  check('.badge 已有 color/background-color 过渡', !!badge && /transition:/.test(badge));
}

console.log('\n=== C5: 没有引入 box-shadow / filter 的过渡（性能红线）===');
{
  // 契约 §6.2：软件渲染下过渡 box-shadow/filter = 每帧重绘模糊，帧率塌
  const bad = [];
  const re = /transition:\s*([^;}]+)/g;
  let m;
  while ((m = re.exec(css))) {
    if (/box-shadow|filter/.test(m[1])) bad.push(m[1].trim());
  }
  check('全文件没有 box-shadow / filter 过渡', bad.length === 0, bad.join(' | '));
}

console.log('\n=== C6: 减少动态效果时颜色过渡一并关闭 ===');
{
  const media = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}/.exec(css);
  check('存在 prefers-reduced-motion 块', !!media);
  if (media) {
    check('块内把 transition-duration 压到 0.01ms（覆盖自定义属性过渡）',
      /transition-duration:\s*0\.01ms\s*!important/.test(media[1]));
    check('块内选择器命中 ::before/::after（.band 等伪元素也在内）',
      /\*::before/.test(media[1]) && /\*::after/.test(media[1]));
  }
}

console.log('\n通过 ' + pass + ' / 失败 ' + fail);
process.exit(fail === 0 ? 0 : 1);
