// 构建配置断言：electronLanguages 必须裁掉多余的语言包。
//
// 背景：Electron 运行时自带 55 个 locales/*.pak（约 49 MB），
// 而本应用只用得到中文与英文。不裁剪的话安装目录 368 MB 里有 49 MB
// 是死重量 —— 对「常驻屏幕顶端的状态栏」这种小工具毫无意义。
//
// electron-builder 的 `electronLanguages` 会在打包时删掉不匹配的 .pak
// （见 node_modules/app-builder-lib/out/electron/ElectronFramework.js）。
// 这里钉住：配置在、且只留中英文、且每种都真实存在于 Electron 的 locales 里。
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const pkgPath = path.join(__dirname, '..', 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (detail ? '  → ' + detail : '')); }
}

console.log('\n=== L1: electronLanguages 已配置 ===');
{
  const langs = pkg.build && pkg.build.electronLanguages;
  check('build.electronLanguages 存在', Array.isArray(langs) && langs.length > 0, JSON.stringify(langs));

  if (Array.isArray(langs)) {
    const lower = langs.map((s) => String(s).trim().toLowerCase());
    check('只保留中文与英文（不裁 = 55 个 pak / 49 MB）',
      lower.every((l) => l.startsWith('zh') || l === 'en-us' || l === 'en-gb'),
      lower.join(','));
    check('至少包含 zh-CN（中文界面不失效）', lower.includes('zh-cn'), lower.join(','));
    check('至少包含 en-US（英文界面 / 默认语言）', lower.includes('en-us'), lower.join(','));
    check('数量不超过 4 个（裁掉的是绝大多数）', langs.length <= 4, String(langs.length));
  }
}

console.log('\n=== L2: 配置的语言名与 Electron 的 .pak 文件名对得上 ===');
{
  // 名字写错会**静默**导致该语言被删掉 —— Electron 会退回默认语言。
  // 所以把真实存在的 locales 当作对照表：只要本机装了 DSHNotch 就可以核。
  const installDir = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'DSHNotch');
  const localesDir = path.join(installDir, 'locales');
  if (fs.existsSync(localesDir)) {
    const available = fs.readdirSync(localesDir)
      .filter((f) => f.endsWith('.pak'))
      .map((f) => f.replace(/\.pak$/i, ''));
    console.log('  ℹ️  本机 locales 共有 ' + available.length + ' 个');
    const langs = (pkg.build && pkg.build.electronLanguages) || [];
    for (const l of langs) {
      check(l + ' 在 Electron 的 locales 里存在', available.includes(l),
        '可用示例: ' + available.slice(0, 5).join(',') + '…');
    }
  } else {
    console.log('  （跳过：本机没装 DSHNotch，无法对照 locales 目录）');
  }
}

console.log('\n=== L3: 打包配置没有被别的字段覆盖 ===');
{
  check('build.files 仍只含 src / assets / package.json',
    Array.isArray(pkg.build.files) && pkg.build.files.length === 3,
    JSON.stringify(pkg.build.files));
  check('win.target 仍含 zip（插件自动安装用）',
    Array.isArray(pkg.build.win.target) && pkg.build.win.target.includes('zip'));
  check('artifactName 仍含版本号占位（插件按名字找资产）',
    /DSHNotch-\$\{version\}-win/.test(pkg.build.win.artifactName || ''),
    pkg.build.win.artifactName);
}

console.log('\n通过 ' + pass + ' / 失败 ' + fail);
process.exit(fail === 0 ? 0 : 1);
