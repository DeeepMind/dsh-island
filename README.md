# 🏝️ DSH DeepIsland

**专为 DeepSeek Harness 设计的双端原生灵动岛状态栏**

实时感知智能体状态 · 深度思维链解析 · 多会话并行监控 · 一键跳转交互

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Platform](https://img.shields.io/badge/Platform-macOS%20%7C%20Windows-blue.svg)](#-平台支持)
[![Version](https://img.shields.io/badge/Version-1.0.0-blue.svg)](../../releases)
[![Tests](https://img.shields.io/badge/Tests-341%20%2B%20714%20passing-brightgreen.svg)](#-开发与测试)

<br>

<img src="docs/screenshots/hud-multi.png" alt="DSH DeepIsland" width="760">

<p align="center">
  <sub>在 macOS 物理刘海或 Windows 屏幕顶端悬浮窗实时显示智能体进度，点击即刻跳转对应会话。</sub>
</p>

---

## 💡 为什么需要 DeepIsland

使用 DeepSeek Harness 进行长链路工程任务时，智能体常在后台经历漫长的深度思考与工具调用。频繁切屏确认进度不仅打断心流，更容易错过需要人工介入的时机。

DeepIsland 把状态感知推到系统前台：

- **双端原生形态**：macOS 顶端刘海硬件融合；Windows 顶端无边框贴边悬浮。两端共用同一套视觉语言——纯黑底 + 状态色内发光带。
- **双路状态仲裁**：以会话多帧 zstd 事件流（`ActivityCursor`）为主通道，宿主投影文件作兜底，回合终结时有 `sawTurnEnd` 机制抑制幽灵唤醒。
- **人在回路即时提醒**：审批请求与用户选择对话框都会立刻切换到琥珀色等待态，并自动展开面板。
- **会话一键穿梭**：点击列表直接拉起 DSH 并聚焦至对应会话，零权限依赖、免键盘模拟。
- **轻量低开销**：快照只传渲染层真正会读的字段，按内容指纹（`rev`）去重推送；空闲或隐藏时轮询自适应降到 1s。

---

## 📸 状态展示

### 紧凑折叠态（Compact）

屏幕顶端常驻，以色彩呈现智能体实时动作，不遮挡日常视线：

| 💭 深度思考 | ⚡ 工具执行 | 🔀 多会话并行 |
| :---: | :---: | :---: |
| <img src="docs/screenshots/compact-thinking.png" width="260"> | <img src="docs/screenshots/compact-tool.png" width="260"> | <img src="docs/screenshots/compact-multi.png" width="260"> |
| 实时截取思维链要点（蓝） | 显示当前工具与操作对象（青） | 显示优先级最高会话 + 数量角标 |

### 悬停展开态（HUD）

鼠标悬停 0.2s 平滑展开，显示耗时、轮次、工具调用数、上下文占用及多任务列表：

| 单会话深度监控 | 工具调用与耗时 | 多任务并行调度 |
| :---: | :---: | :---: |
| <img src="docs/screenshots/hud-thinking.png" width="260"> | <img src="docs/screenshots/hud-tool.png" width="260"> | <img src="docs/screenshots/hud-multi.png" width="260"> |
| 进度、思考耗时、上下文量 | 实时执行命令与参数 | 按优先级排序，点击切换聚焦 |

---

## 🎨 五种状态

灵动岛以颜色 + 文案表达智能体当前所处阶段，多会话时按优先级取最高的一个显示。

| 状态 | 颜色 | 标题 | 触发场景 |
| :--- | :--- | :--- | :--- |
| **等待人工确认** | 琥珀 `#FFAA00` | 等待人工确认 | 审批请求（`approval/asked`） |
| **等待你的选择** | 琥珀 `#FFAA00` | 等待你的选择 | 用户选择对话框（`ask_user_question`） |
| **执行中** | 青 `#00D2AA` | 执行 `工具名` | 工具调用进行中 |
| **深度思考** | 蓝 `#4E7CFF` | 深度思考中… | 模型推理阶段 |
| **任务完成** | 绿 `#4ADE80` | 任务已完成 | 回合结束（保留 5 秒） |
| **待命** | 灰 `#50505A` | DeepSeek 待命 | 无活跃任务 |

两种「等待」共用琥珀色——它们的本质相同：智能体停在那里，等你。

### 状态驻留（防抖）

工程任务中「思考 ⇄ 执行」会高频交替，状态色因此跳动。灵动岛为此内置了**最小驻留时间**：

- 新状态需持续 **1 秒** 才真正显示
- `等待人工确认` / `待命` **不受限制**，立即显示

状态判定本身不受影响——面板里的工具名、调用次数、详情文字始终实时更新，只有颜色变化被平滑。

### 颜色过渡

状态色之间以 **700ms** 缓入缓出过渡，不会出现生硬的跳变。

---

## ⚡ 核心功能

- **深度思考链解析**：从 `assistant/message` 提取 `reasoning` 内容，长思考不再显示为空白等待。
- **多会话并发管理**：同时追踪多个后台任务，状态优先级排序为 `等待审批 > 工具执行 > 思考中 > 已完成`。
- **阻塞事件主动唤起**：需要人工确认时，指示切换为琥珀色并**自动展开 HUD**，不会让请求一直晾着。
- **上下文占用预警**：面板内 2px 进度条呈现实时上下文用量，超过 50% 转琥珀、80% 转红。
- **界面动效**：宽/高/圆角共用一条按 SwiftUI 弹簧解析式采样的 `linear()` 曲线；展开时内容分层阶梯入场；思考呼吸、工具脉冲、等待心跳等动效全部受「光效开关」与系统 `prefers-reduced-motion` 双重门控。
- **精确窗口置顶**：Windows 端以 `screen-saver` 层级 + 周期重断言保证不被最大化窗口遮挡。
- **无感本机跳转**：通过本机回环 HTTP 握手桥与 DSH 内部视图管理器联动，点击即可精准唤起并定位目标会话。

---

## 🚀 快速安装

### 推荐：DSH 插件管理器一键安装

插件充当控制面与本机通信桥，并负责应用端缺失时的静默自愈安装。

1. 打开 **DSH Desktop** → **插件管理**。
2. 输入完整的 Git 仓库地址并安装：
   ```text
   git+<本仓库地址>
   ```
3. 在安装完成弹窗中点击 **「立即启用」**（写入 `dsh.profile.bundles` 配置）。
4. **重启 DSH Desktop**。插件加载后将自动下载校验对应系统的原生应用，数秒后灵动岛即刻呈现。

<details>
<summary><b>🔍 验证安装状态</b></summary>

在终端执行健康检查：

```bash
curl -s http://127.0.0.1:47311/health
# 返回 {"ok":true,"keys":[...]} 即表示控制面与跳转桥正常运转
```

</details>

<details>
<summary><b>🛠️ 备用方案：手动编译安装独立应用</b></summary>

无需插件控制面亦可独立运行原生灵动岛（仅失去一键跳转能力）：

**macOS 原生构建：**
```bash
cd swift
./build.sh install
```

**Windows 便携部署：**
从 Releases 下载最新发行版压缩包，解压至 `%LOCALAPPDATA%\Programs\DSHNotch\` 即可。

详见 [`swift/INSTALL.md`](./swift/INSTALL.md) 与 [`windows/README.md`](./windows/README.md)。

</details>

---

## 🎮 交互指南

| 触发操作 | 响应动作 | 说明 |
| :--- | :--- | :--- |
| **悬停 0.2 秒** | 展开 HUD 面板 | 查看上下文用量、工具详情及多会话列表 |
| **移出 0.35 秒** | 收起面板 | 平滑淡出，不干扰主屏操作 |
| **单击岛体空白处** | 锁定 / 解锁常驻 | 常驻状态下鼠标移开不会自动收拢 |
| **单击会话条目** | 穿梭跳转会话 | 拉起后台 DSH 窗口并切换至该会话上下文 |
| **右键岛体** | 原生菜单 | 钉住/取消、隐藏、打开 DSH 设置、打开配置目录、退出 |
| **中键拖动** | 移动岛体位置 | 鼠标中键按住拖动（无中键设备可用 `Alt` + 左键） |
| **HUD 键盘** | `↑/↓` 选行、`Enter` 跳转、`Esc` 取消钉住 | 键盘可达性与焦点环 |
| **托盘 / 菜单栏图标** | 系统级控制菜单 | 显示/隐藏灵动岛、开机启动、跳转桥状态、打开配置目录 |

---

## ⚙️ 配置说明

配置文件位于各系统标准应用数据目录的 `client-config.json`：

- **macOS**：`~/Library/Application Support/DSHNotch/client-config.json`
- **Windows**：`%APPDATA%\DSHNotch\client-config.json`

修改后即时生效（应用端按 `mtime` 自适应轮询配置：活跃 250ms / 空闲或隐藏 1s，无需重启）：

| 参数名 | 类型 | 默认值 | 描述 |
| :--- | :---: | :---: | :--- |
| `enabled` | boolean | `true` | 灵动岛主开关 |
| `notchEnabled` | boolean | `true` | 是否显示屏幕顶端灵动岛 |
| `jumpEnabled` | boolean | `true` | 是否启用点击一键跳转会话 |
| `hideWhenIdle` | boolean | `false` | 待命状态下是否完全隐藏岛体 |
| `glowEffect` | boolean | `true` | 状态色光晕与呼吸动效 |
| `expandOnHover` | boolean | `true` | 鼠标悬停自动展开 HUD |
| `scale` | number | `1.0` | 界面整体缩放比例（0.5 ~ 2.0） |
| `placement` | string | `"notch"` | 放置模式：`notch` 顶部贴边 / `floating` 居中悬浮 / `top-right` 右上角 / `top-left` 左上角 |
| `platformMode` | string | `"auto"` | 视觉风格：`auto` / `macos` / `windows` |
| `showSubagentCount` | boolean | `true` | 并行子代理运行时显示数字角标 |
| `bridgeEnabled` | boolean | `true` | 本机回环通信服务开关 |
| `bridgePort` | number | `47311` | 本机通信端口（冲突时向后顺延并回写 `bridge.json`） |
| `autoInstallApp` | boolean | `true` | 缺少原生应用时自动拉取匹配版本安装 |

### 放置模式对照

| `placement` | 横向 | 纵向 | 圆角 |
| :--- | :--- | :--- | :--- |
| `notch` | 屏幕水平居中 | 贴顶 | 仅下方两角 |
| `floating` | 屏幕水平居中 | 贴顶 + 10px | 四角全圆 |
| `top-right` | 距右边缘 16px | 贴顶 + 10px | 四角全圆 |
| `top-left` | 距左边缘 16px | 贴顶 + 10px | 四角全圆 |

---

## 🏛️ 体系架构

系统解耦为 **插件控制面** 与 **原生呈现宿主**，两者通过回环接口通信：

```
┌────────────────────────────────────────────────────────┐
│                   DSH Desktop Host                     │
│  ┌──────────────────────┐    ┌──────────────────────┐  │
│  │   UI / Workspace     │    │   Session Storage    │  │
│  │ (openSession Hook)   │    │ (*.jsonl.zstd 流追加) │  │
│  └──────────▲───────────┘    └──────────┬───────────┘  │
└─────────────┼───────────────────────────┼──────────────┘
              │ 轮询 /next                 │ 增量多帧解压
┌─────────────┴───────────┐               │
│  插件控制面 (127.0.0.1)  │               │
│  (端口 47311 / IPC 桥)   │               │
└─────────────▲───────────┘               │
              │ POST /jump                ▼
┌─────────────┴──────────────────────────────────────────┐
│             原生状态栏端 (Swift / Electron)             │
│        - ActivityCursor 增量游标 (Multi-frame Zstd)     │
│        - 弹簧物理动效渲染 (Spring Dynamics)             │
└────────────────────────────────────────────────────────┘
```

<details>
<summary><b>🔬 核心技术点</b></summary>

1. **多帧级联 Zstandard 流解包**：DSH 以追加模式写入压缩事件流，由多个独立 Zstd 帧顺序拼接（魔数 `0x28 0xB5 0x2F 0xFD`）。单帧解压器只能解析首帧，会丢失大量后续事件。DeepIsland 实现了帧边界探测与级联重组，确保事件零截断。

2. **状态仲裁双通道**：以高实时性事件流（`ActivityCursor`）为主通道，会话读写锁冲突或文件不完整时自动切换至宿主投影文件补间，并在回合终结时以 `sawTurnEnd` 抑制幽灵唤醒。

3. **精准跳转回环握手**：点击事件通过 `POST /jump` 入队，由嵌入 DSH 渲染上下文的客户端轮询拾取，调用 `ctx.uiWorkspace.openSession` 切换视图，同时触发系统级窗口置顶聚焦。

4. **状态最小驻留**：在事件判定与视觉呈现之间插入一层驻留判断，只延迟 `status` 字段的上位，其余信息保持实时——既消除高频抖动，又不牺牲信息时效性。

</details>

---

## 💻 平台支持

| 平台 | 实现语言 | 视觉形态 | 系统兼容性 |
| :--- | :--- | :--- | :--- |
| **macOS** | Swift + AppKit (`NSPanel`) | 物理刘海吸附融合 | macOS 13.0 (Ventura) 及以上，原生适配 Apple Silicon / Intel |
| **Windows** | Electron + HTML5 / CSS3 | 顶端无边框悬浮窗 | Windows 10 / 11 64-bit |

---

## 🧪 开发与测试

项目包含两套无外部测试框架依赖的原生测试集：

```bash
# 1. 插件端自动化测试（341 项）
node test/run.mjs all

# 2. Windows 原生端回归测试（714 项）
cd windows && npm test

# 3. macOS 原生端测试套件
cd swift && ./build.sh all-tests

# 4. 驱动真实渲染层生成 2x 高清实机状态截图
cd windows && npm run shots

# 5. Windows 渲染层性能基准
cd windows && npm run perf
```

> **Windows 端提示**：部分能力（zstd 解压）依赖 Node.js 22+ 内置的 `node:zlib` 实现，请使用 Node 22 或更高版本运行测试与构建。

---

## ❓ 常见问题

<details>
<summary><b>Q: 插件安装完成后，屏幕顶端没有出现灵动岛？</b></summary>

1. 确认已在插件卡片上点击 **「立即启用」**，并**彻底重启 DSH Desktop**（必须退出进程重开，仅关闭主窗口无效）。
2. 检查配置中的 `notchEnabled` 是否为 `true`。
3. 若开启了 `hideWhenIdle`，待命状态下岛体会隐藏，属正常行为。
</details>

<details>
<summary><b>Q: 点击会话条目无法跳转到 DSH 窗口？</b></summary>

1. 确认 `jumpEnabled` 为开启状态；
2. 确认控制面端口 `47311` 未被安全软件拦截；
3. 检查托盘菜单中「跳转桥」是否显示「已连上」，若显示待处理条数，说明请求已入队但未被执行。
</details>

<details>
<summary><b>Q: 灵动岛被其他窗口遮挡？</b></summary>

Windows 端已采用高优先级置顶层级并周期性重断言，可应对绝大多数场景。少数程序的全屏独占模式会夺走整个屏幕，此时系统级浮窗无法显示——这是操作系统的独占显示机制所致。
</details>

<details>
<summary><b>Q: 自动下载原生程序时提示网络失败？</b></summary>

插件内置代理感知模块，会自动读取系统 `HTTP_PROXY` 与 `HTTPS_PROXY` 环境变量走隧道下载。若网络受限，可手动下载 Release 产物放置于目标目录，插件检测到已有可执行文件会自动跳过下载。
</details>

---

## 📄 开源许可证

本项目基于 [MIT 许可证](./LICENSE) 开源。
