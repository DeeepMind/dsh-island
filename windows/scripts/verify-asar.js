// 校验：已安装的 app.asar 内容是否与 windows/src 源码逐字一致。
//
// 为什么用 extractAll 而不是 extractFile：asar 的 listPackage() 返回的条目名
// 是**展示用**的反斜杠路径（\src\main.js），而 extractFile() 内部按路径段
// 查找，直接喂展示名会报 "not found"。extractAll 一次性解包，既是真实读取，
// 也顺带证明归档本身可正常展开（正是 Electron 运行时的读法）。
'use strict';
const asar = require('@electron/asar');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ARCHIVE = process.argv[2] ||
  'C:/Users/DeepMind/AppData/Local/Programs/DSHNotch/resources/app.asar';
const ROOT = path.join(__dirname, '..');

const FILES = ['src/main.js', 'src/config.js', 'src/snapshot.js',
  'src/renderer.js', 'src/styles.css', 'src/index.html'];

const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-asar-'));
asar.extractAll(ARCHIVE, stage);

let allSame = true;
for (const rel of FILES) {
  const packedPath = path.join(stage, ...rel.split('/'));
  if (!fs.existsSync(packedPath)) {
    console.log('❌ 归档里缺 ' + rel);
    allSame = false;
    continue;
  }
  const packed = fs.readFileSync(packedPath, 'utf8');
  const local = fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8');
  const same = packed === local;
  if (!same) allSame = false;
  console.log((same ? '✅ 一致    ' : '❌ 不一致  ') + rel);
}

const read = (rel) => fs.readFileSync(path.join(stage, ...rel.split('/')), 'utf8');
const main = read('src/main.js');
const cfg = read('src/config.js');
const rnd = read('src/renderer.js');
const snap = read('src/snapshot.js');

console.log('');
console.log('placement 四档定位 :', /placement === 'top-right'/.test(main) && /placement === 'top-left'/.test(main));
console.log('platformMode 枚举  :', /PLATFORM_MODES/.test(cfg) && /PLATFORM_MODES/.test(snap));
console.log('data-placement 输出:', /data-placement/.test(rnd));
console.log('data-theme 输出    :', /data-theme/.test(rnd));
console.log('');

fs.rmSync(stage, { recursive: true, force: true });
console.log(allSame ? '结论：打包内容与源码完全一致 ✅' : '结论：存在不一致，需要重新打包 ❌');
process.exit(allSame ? 0 : 1);
