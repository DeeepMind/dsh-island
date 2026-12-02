'use strict';
/**
 * 活动状态与增量游标 —— Windows 版。
 *
 * 移植自 `swift/Sources/DSHNotch/Core/Activity.swift` 与 `SessionEvent.swift`。
 *
 * ## ⚠️ 真实数据上的重要落差（别假装不存在）
 *
 * Swift 版的状态是从事件流里的 `tool/call` / `tool/result` / `turn/end`
 * 推出来的。但本机实测的 Windows 会话文件里，**`type` 只有 `session` 一种**
 * —— 拿不到任何 `tool/*`。也就是说：
 *
 * - 这一整套游标在真实数据上**跑不出状态**（永远 idle）；
 * - 真正能用的判定在 `monitor.js` 的 `inferFromProjection()`（读投影的
 *   `openStep` / `pendingCalls` / `seq`）。
 *
 * 那为什么还把它完整搬过来？两个理由：
 * 1. DSH 以后把 `tool/*` 事件写进这个文件，这里**不用改一行**就能重新生效；
 * 2. 删掉它等于把「我们其实拿不到工具事件」这个事实藏起来 —— 留着，
 *    并在 README 里写清楚，下一个人一眼能看见落差在哪。
 */

const STALE_MS = 90_000;      // 与 Swift 版 `staleAfterMs` 一致
const DONE_HOLD_MS = 5_000;   // 与 Swift 版 `doneHoldMs` 一致

/** 状态枚举（字符串值即 Swift 的 rawValue）。 */
const STATUS = {
  IDLE: 'idle',
  THINKING: 'thinking',
  TOOL: 'tool',
  WAITING: 'waiting',
  DONE: 'done',
};

/** 各状态的兜底标题 / 角标 / 光晕色 —— 与插件端 CSS 一致。 */
const STATUS_META = {
  idle: { title: 'DeepSeek 待命', detail: '等待指令输入', badge: 'Ready', glow: '#50505A', priority: 4 },
  thinking: { title: '深度思考中...', detail: '解析任务上下文中', badge: 'Thinking', glow: '#4E7CFF', priority: 2 },
  tool: { title: '执行中', detail: '', badge: 'Executing Tool', glow: '#00D2AA', priority: 1 },
  waiting: { title: '等待人工确认', detail: '', badge: 'Action Required', glow: '#FFAA00', priority: 0 },
  done: { title: '任务已完成', detail: '', badge: 'Done', glow: '#4ADE80', priority: 3 },
};

/** 一次采样的完整快照。字段与 Swift `Activity` 逐一对应。 */
function newActivity() {
  return {
    status: STATUS.IDLE,
    title: STATUS_META.idle.title,
    detail: STATUS_META.idle.detail,
    currentTool: null,
    toolCount: 0,
    isWaitingApproval: false,
    /** 正在等审批的工具名（来自 approval/asked 的 toolName）。非审批态为 null。 */
    statusText: null,
    /** 审批请求 id（来自 approval/asked），用于和 approval/decided 配对。 */
    approvalId: null,
    turnStartTime: null,
    turn: null,
    step: null,
    pendingAgents: 0,
    pendingTools: 0,
    proj: null,
  };
}

/** 是否处于活跃态（决定岛收不收起）。`.done` 也算 —— 要让用户看见结果。 */
function isActive(a) {
  return !!a && a.status !== STATUS.IDLE;
}

/** 毫秒 → mm:ss（超一小时给 h:mm:ss）。 */
function formatDuration(ms) {
  if (!(ms > 0) || !Number.isFinite(ms)) return '00:00';
  const total = Math.floor(ms / 1000);
  if (total >= 3600) {
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }
  const m = Math.floor(total / 60);
  const s = total % 60;
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}

// ───────────────────────── 事件参数的可展示文本 ─────────────────────────

/**
 * 把 `data.arguments`（可能是对象，也可能是「内嵌 JSON 的字符串」）
 * 变成一行人看得懂的字。Swift 版 `FlexibleJSON.displayText` 的直译。
 */
function displayText(value) {
  if (value === null || value === undefined) return null;
  let obj = value;
  if (typeof value === 'string') {
    const s = value.trim();
    if (!s) return null;
    if (s.startsWith('{') || s.startsWith('[')) {
      try {
        const parsed = JSON.parse(s);
        if (parsed && typeof parsed === 'object') return pickFrom(parsed);
      } catch { /* 不是 JSON，当纯文本 */ }
    }
    return s;
  }
  if (typeof value !== 'object') return null;
  if (Array.isArray(value)) return null;
  return pickFrom(value);
}

/** 按优先级取一个能代表这次调用的字段。 */
function pickFrom(obj) {
  const first = (...keys) => {
    for (const k of keys) {
      const v = obj[k];
      if (typeof v === 'string' && v) return v;
      if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    }
    return null;
  };
  const c = first('command');
  if (c) return c;
  const p = first('file_path', 'path', 'filePath');
  if (p) return p;
  const pat = first('pattern');
  if (pat) return '搜索 "' + pat + '"';
  const q = first('question');
  if (q) return '提问: ' + q;
  const d = first('description');
  if (d) return d;

  const keys = Object.keys(obj).sort();
  if (keys.length === 0) return null;
  const parts = [];
  for (const k of keys) {
    const v = obj[k];
    if (v === null || v === undefined) continue;
    if (typeof v === 'object') continue;
    parts.push(k + ': ' + String(v));
  }
  return parts.length ? parts.join(', ') : null;
}

/** 提取助手的思考或文本片段，优先取深度思考 reasoning */
function extractMessageText(d) {
  if (!d) return null;
  if (typeof d.text === 'string' && d.text.trim()) return d.text.trim();
  if (d.message && Array.isArray(d.message.content)) {
    let reasoning = null;
    let normalText = null;
    for (const part of d.message.content) {
      if (part && typeof part.text === 'string' && part.text.trim()) {
        if (part.type === 'reasoning') reasoning = part.text.trim();
        else if (part.type === 'text' || !part.type) normalText = part.text.trim();
      }
    }
    return reasoning || normalText;
  }
  return null;
}

/**
 * 从 `ask_user_question` 的 arguments 里取出**第一个问题的题干**。
 *
 * arguments 可能是两种形态：
 *   - 已经是对象（renderer/monitor 链路里常已被解析）
 *   - 原始 JSON 字符串（事件流里就是字符串，见 tool/call 的 data.arguments）
 *
 * 拿题干而不是整段 JSON：HUD 的详情行只有这么宽，塞进去一坨
 * `{"questions":[{"id":…` 对用户毫无意义。题干才是「要你做什么」。
 *
 * 任何异常都返回 null —— 状态判定绝不能因为参数格式不认识而抛错。
 *
 * @param {string|object} args
 * @returns {string|null}
 */
function extractQuestionText(args) {
  try {
    let obj = args;
    if (typeof args === 'string') {
      const s = args.trim();
      if (!s.startsWith('{') && !s.startsWith('[')) return null;
      obj = JSON.parse(s);
    }
    if (!obj || typeof obj !== 'object') return null;
    const list = Array.isArray(obj.questions) ? obj.questions : null;
    if (!list || !list.length) return null;
    const q = list[0];
    if (!q || typeof q !== 'object') return null;
    const text = (typeof q.question === 'string' && q.question.trim())
      || (typeof q.header === 'string' && q.header.trim())
      || null;
    return text ? text.slice(0, 120) : null;
  } catch {
    return null;
  }
}

// ────────────────────────────── 游标 ──────────────────────────────
/**
 * 增量事件游标：按 `seq` 单调推进，只处理新事件。
 *
 * 与 Swift 版同一套原则 —— 游标不能依赖数组引用，每次可喂全量事件，
 * 靠 `seq` 去重，所以即使每拍重新解压整个文件也不会重复处理。
 */
class ActivityCursor {
  constructor() {
    this.lastSeq = 0;
    this.toolCount = 0;
    this.turnStart = null;
    this.current = newActivity();
    this.sawTurnEnd = false;
    this.everSawEvent = false;
    this.doneAt = null;
    this.lastEventTime = null;
    // 驻留控制（见 settleStatus）：shownStatus 是「用户当前看到的状态」，
    // pendingStatus/pendingSince 是「等够时间才能上位的候选」。
    this.shownStatus = null;
    this.desiredStatus = null;
    this.pendingStatus = null;
    this.pendingSince = null;
    this.statusShownAt = null;
    this.callNames = new Map();
  }

  /** 被派发子代理的工具名（命中即在「在飞调用」里计入子代理数）。 */
  static get agentTools() {
    return ['subagent', 'send_message'];
  }

  /**
   * 状态最小驻留时间（防抖）。
   *
   * 为什么需要：一次工程任务里 `thinking ⇄ tool` 会来回跳几百次 ——
   * 每个工具调用的间隙都是一次思考（实测本机一个会话 1030 次切换，
   * 其中 thinking 502 次 / tool 480 次）。状态色因此高频闪烁（蓝↔青），
   * 用户明确反馈「太密集，至少要稳定一秒以上」。
   *
   * 做法：**不改变判定逻辑**，只延迟「把新状态显示出来」。真正的状态
   * （this.current.status）仍然实时更新，这里额外记一个 pendingStatus 与
   * 它开始的时间；只有它持续够 MIN_DWELL_MS，才允许上位。
   *
   * ⚠️ 两类状态**不受限制**，必须立刻显示：
   *   - `waiting`（审批 / 等用户选择）：用户可能正盯着屏幕等它亮，
   *     晚 1 秒才知道要审批是不可接受的
   *   - `idle`：表示「没人干活了」，延迟显示只会让人以为还在忙
   * 也就是说：限制只作用于 thinking ⇄ tool ⇄ done 这些高频循环。
   *
   * ⚠️ 高优先级抢低优先级时也要立刻上：比如正在 tool 里执行，
   * 突然要审批 —— 那是 waitng 的分支，已被上一条覆盖。
   */
  static get MIN_DWELL_MS() {
    return 1000;
  }

  /** 这批瞬间切换、不需要驻留控制的状态。 */
  static get instantStatuses() {
    return [STATUS.WAITING, STATUS.IDLE];
  }

  /**
   * 会让「智能体停在那里等用户」的工具。
   *
   * 这类调用与审批（approval/asked）在语义上是同一件事：**人在回路**，
   * 智能体自己推进不了。所以它们也走 `waiting` 态（琥珀色），
   * 而不是 `tool` 态（青色）—— 青色读作「正在自动执行」，会误导用户
   * 以为不需要自己动手。
   *
   * 当前只有 `ask_user_question`：DSH 弹出选项面板让用户选择，
   * 智能体整轮阻塞直到用户作答。实测本机会话里出现 52 次。
   *
   * ⚠️ 别再靠「参数以『提问:』开头」判断：真实参数是 JSON
   * （`{"questions":[{"id":…,"options":[…]}]}`），那个前缀永远不命中。
   */
  static get humanInLoopTools() {
    return ['ask_user_question'];
  }

  reset() {
    this.lastSeq = 0;
    this.toolCount = 0;
    this.turnStart = null;
    this.current = newActivity();
    this.sawTurnEnd = false;
    this.everSawEvent = false;
    this.doneAt = null;
    this.lastEventTime = null;
    // 驻留控制的状态（见 settleStatus）。reset 必须一并清掉，
    // 否则「重放/切会话」后残留的 shownStatus 会把新会话的首拍压住。
    this.shownStatus = null;
    this.desiredStatus = null;
    this.pendingStatus = null;
    this.pendingSince = null;
    this.statusShownAt = null;
    this.callNames.clear();
  }

  /**
   * 推进游标并返回最新快照。
   * @param {Array<object>} events 事件流（可给全量）
   * @param {number} now 当前毫秒时间戳
   * @param {object|null} proj 投影快照
   */
  apply(events, now, proj = null) {
    const list = Array.isArray(events) ? events : [];

    // 文件被截断/替换 → 游标失效，重来
    let maxSeq = -Infinity;
    for (const e of list) {
      if (e && typeof e.seq === 'number' && e.seq > maxSeq) maxSeq = e.seq;
    }
    if (Number.isFinite(maxSeq) && maxSeq < this.lastSeq) this.reset();

    for (const ev of list) {
      if (!ev || typeof ev.seq !== 'number' || ev.seq <= this.lastSeq) continue;
      this.lastSeq = ev.seq;
      this.everSawEvent = true;
      this.lastEventTime = (typeof ev.time === 'number' ? ev.time : now);
      this.handle(ev, now);
    }
    if (!this.everSawEvent) return newActivity();

    // 驻留控制：一拍结算一次（本批事件都已处理完，now 是最新的真实时刻）。
    // 放在这里而不是 handle 里 —— 理由见 handle 的注释。
    this.settleStatus(now);

    // toolCount 是游标的私有累计量，必须显式写进快照
    // （早期漏了这步 → HUD 里「工具调用」永远显示 0 次）
    this.current.toolCount = this.toolCount;

    // 回合结束后的静默期：到点自动转回待命（岛收起）
    if (this.current.status === STATUS.DONE && this.doneAt !== null
        && now - this.doneAt > DONE_HOLD_MS) {
      // 走 commitStatus 而不是直接赋 status：这是一次**确定要显示**的转换，
      // 必须同步 shownStatus，否则下一拍 settleStatus 会以为「还显示着 done」，
      // 把 idle 当成候选再压 1 秒，岛会多亮一秒。
      this.commitStatus(STATUS.IDLE, now);
      this.current.title = STATUS_META.idle.title;
      this.current.detail = STATUS_META.idle.detail;
      this.current.currentTool = null;
      this.doneAt = null;
    }

    this.merge(proj);
    return this.current;
  }

  /** 把投影指标并进快照。 */
  merge(p) {
    if (!p) {
      this.current.proj = null;
      this.current.pendingAgents = 0;
      this.current.pendingTools = 0;
      return;
    }
    this.current.proj = p;
    if (this.current.turn === null || this.current.turn === undefined) this.current.turn = p.turns;
    if (this.current.step === null || this.current.step === undefined) this.current.step = p.steps;

    const ids = Array.isArray(p.pendingCallIds) ? p.pendingCallIds : [];
    this.current.pendingTools = ids.length;
    let agents = 0;
    for (const id of ids) {
      const name = this.callNames.get(id);
      if (name && ActivityCursor.agentTools.includes(name)) agents += 1;
    }
    this.current.pendingAgents = agents;
  }

  /**
   * 处理一条事件。
   *
   * ⚠️ 这里**不做**驻留控制 —— 驻留控制必须按「一拍一次」结算，
   * 而 apply() 一次可能喂进来十几条事件（首帧全量重放、积压追赶）。
   * 若在这里逐事件结算，同一拍内 now 恒定，候选状态永远攒不够时间，
   * 反而会被错误地压住。结算统一放在 apply() 的末尾，见 settleStatus()。
   */
  handle(ev, now) {
    this.applyEvent(ev, typeof now === 'number' ? now : Date.now());
    // applyEvent 里所有 `cur.status = X` 都是「真实意图」，逐条记下来。
    // 必须在每条事件之后同步，而不是整批之后 —— 一批里最后一条事件的
    // 意图才是要落地的那个。
    this.desiredStatus = this.current.status;
  }

  /**
   * 驻留控制：决定「候选状态」什么时候真正上位。
   *
   * 关键点：**状态判定本身不受影响**，`this.current` 上的字段（标题、
   * 详情、工具名、计数…）每拍都按最新事件更新；只有 `status` 这一个
   * 字段被压住 —— 因为它才是驱动颜色的那一个，也才是抖动的来源。
   * 这样 HUD 里的文字信息保持实时，只有「变色」变稳。
   *
   * @param {number} now 本拍的基准时间（毫秒）
   */
  settleStatus(now) {
    const cur = this.current;
    // ⚠️ 用 desiredStatus（applyEvent 写入的真实意图），**不能**用 cur.status ——
    // 后者可能已经被上一拍的驻留控制回退成 shown 值。用它会得出
    // 「意图又变回 thinking 了」的错误结论，把候选清掉，状态就永远上不去。
    const want = this.desiredStatus !== null && this.desiredStatus !== undefined
      ? this.desiredStatus
      : cur.status;
    const shown = this.shownStatus;

    if (want === shown) {
      // 回到已显示的状态：清掉候选，避免「中间态」攒够时间后突然冒出来
      this.pendingStatus = null;
      this.pendingSince = null;
      return;
    }

    // 立即上位的两类：
    //   1. waiting（审批/等选择）—— 用户要知道「该我了」，不能晚
    //   2. idle          —— 「没人干活」必须及时反映，否则岛一直亮着
    if (ActivityCursor.instantStatuses.includes(want)) {
      this.commitStatus(want, now);
      return;
    }

    // 候选第一次出现：记下时间，先**不上位**
    if (this.pendingStatus !== want) {
      this.pendingStatus = want;
      this.pendingSince = now;
      // 首帧（还没显示过任何状态）或驻留时长为 0（测试关闭防抖）：
      // 立刻显示，否则首拍会是空的。
      if (shown === null || this.minDwellMs <= 0) {
        this.commitStatus(want, now);
        return;
      }
      // ⚠️ 关键：候选记录完必须把 status 回退成已显示的那个。
      // 早期版本在这里直接 `return`，导致 applyEvent 刚写的 `tool`
      // 原样留在 cur.status 上 —— 驻留控制形同虚设（实测 20 次抖动
      // 一次都没被压住）。回退是这套机制存在的全部意义。
      cur.status = shown;
      return;
    }

    // 候选持续够久 → 上位
    if (now - this.pendingSince >= this.minDwellMs) {
      this.commitStatus(want, now);
      return;
    }

    // 否则：把 status 回退成已显示的那个，其余字段保持最新
    if (shown !== null) cur.status = shown;
  }

  /**
   * 这台游标实际使用的驻留时长（毫秒）。默认取类常量。
   *
   * 做成实例字段而不是直接读 static：测试需要把它设成 0 来**隔离**驻留控制，
   * 单独验证「状态判定逻辑」（见 test/activity.test.js）。判定与显示是两件
   * 事，混在一起测会让两边的失败原因互相掩盖。
   */
  get minDwellMs() {
    return this._minDwellMs !== undefined ? this._minDwellMs : ActivityCursor.MIN_DWELL_MS;
  }

  set minDwellMs(v) {
    this._minDwellMs = v;
  }

  /** 真正把某状态提交为「可见状态」。 */
  commitStatus(status, now) {
    this.current.status = status;
    this.shownStatus = status;
    // 提交后，真实意图与可见状态一致 —— 否则下一拍 applyEvent 会把
    // 过期的 desiredStatus 恢复回来，把刚提交的状态又推翻。
    this.desiredStatus = status;
    this.pendingStatus = null;
    this.pendingSince = null;
    this.statusShownAt = now;
  }

  applyEvent(ev, now) {
    const t = ev.type;
    const d = (ev.data && typeof ev.data === 'object') ? ev.data : {};
    const cur = this.current;

    // 驻留控制会把 cur.status 回退成「正在显示」的值，但事件判定依赖的是
    // **真实的当前状态**（例如 step/start 要判断「是不是正在执行工具」）。
    // 所以每条事件开始前先把真实意图恢复回来，让判定逻辑读到正确的状态；
    // 这批结束后的最终意图会在 handle() 里重新记进 desiredStatus。
    if (this.desiredStatus !== null && this.desiredStatus !== undefined) {
      cur.status = this.desiredStatus;
    }

    // 带 turn/step 的事件一律同步
    if (typeof d.turn === 'number') cur.turn = d.turn;
    if (typeof d.step === 'number') cur.step = d.step;

    // 登记 callId → 工具名（用于把投影的在飞 callId 翻成工具名）
    if (t === 'tool/call' && d.callId && d.name) {
      this.callNames.set(d.callId, d.name);
      if (this.callNames.size > 512) this.callNames.clear();
    }

    if (t === 'turn/start' || t === 'user/message') {
      this.toolCount = 0;
      this.sawTurnEnd = false;
      this.doneAt = null;
      // 时间戳在事件顶层（ev.time），不在 ev.data 里
      this.turnStart = (typeof ev.time === 'number' ? ev.time : now);
      cur.turnStartTime = this.turnStart;
      cur.status = STATUS.THINKING;
      cur.title = '正在分析与规划...';
      cur.detail = t === 'user/message' ? '收到指令，正在思考...' : '解析任务上下文中';
      cur.currentTool = null;
      cur.isWaitingApproval = false;
      cur.statusText = null;
      cur.approvalId = null;
      cur.step = null;
      return;
    }

    if (t === 'step/start') {
      if (cur.status !== STATUS.TOOL && cur.status !== STATUS.WAITING) {
        cur.status = STATUS.THINKING;
        if (cur.title !== '正在分析与规划...') cur.title = STATUS_META.thinking.title;
      }
      return;
    }

    if (t === 'assistant/message' || (typeof t === 'string' && t.startsWith('model/'))) {
      if (cur.status !== STATUS.TOOL) {
        cur.status = STATUS.THINKING;
        if (cur.title !== '正在分析与规划...') cur.title = STATUS_META.thinking.title;
      }
      const msgText = extractMessageText(d);
      if (msgText) {
        cur.detail = msgText.slice(-60);
      }
      return;
    }

    // ── 审批事件（approval/asked + approval/decided）────────────────────
    //
    // 这是「琥珀色等待态」的真正来源。旧版完全没有处理这两个事件，
    // 只靠 tool/call 里 `arg.startsWith('提问:')` 那个启发式 —— 而真实的
    // 审批请求根本不是那个形状，所以琥珀色永远不亮。实测 59 个会话里
    // approval/asked 出现 58 次、approval/decided 58 次，成对出现。
    //
    // 真实结构（从 ~/.dsh/sessions/**/session.v4.jsonl.zstd 实测）：
    //   approval/asked   { id, toolName, callId, reason }
    //   approval/decided { id, outcome }   outcome: allowed-once | denied | …
    //
    // 必须放在 tool/call 之前：审批是「等人」的最高优先级状态，
    // 若先被 tool/call 覆写成 TOOL，琥珀色会在同一拍内被冲掉。
    if (t === 'approval/asked') {
      const toolName = (typeof d.toolName === 'string' && d.toolName) ? d.toolName : '工具';
      cur.status = STATUS.WAITING;
      cur.isWaitingApproval = true;
      cur.approvalId = typeof d.id === 'string' ? d.id : null;
      cur.statusText = toolName;
      cur.title = '等待人工确认';
      // reason 是给人看的说明（为什么要审批），比工具参数更有信息量
      cur.detail = (typeof d.reason === 'string' && d.reason) ? d.reason.slice(0, 120) : ('需要确认 ' + toolName);
      return;
    }

    if (t === 'approval/decided') {
      cur.isWaitingApproval = false;
      cur.approvalId = null;
      cur.statusText = null;
      // 解除后回到「执行中」：审批通过意味着紧接着就要执行那个工具，
      // 停在 THINKING 会让人误以为在重新思考。
      if (cur.status === STATUS.WAITING) {
        cur.status = STATUS.TOOL;
        cur.title = '分析工具执行结果...';
        cur.detail = '';
      }
      return;
    }

    if (t === 'tool/call') {
      const name = d.name || '工具';
      this.toolCount += 1;
      cur.currentTool = name;
      const arg = displayText(d.arguments) || name;

      // ── 人在回路：需要用户作答/选择的工具 ──────────────────────────
      //
      // 先判这一类，再判普通工具 —— 否则会被下面的 `cur.status = TOOL`
      // 覆盖成青色，正是用户报告的「弹选择框时还是蓝色」。
      //
      // ask_user_question 的 arguments 是 JSON：
      //   {"questions":[{"id":"target","header":"…","question":"…","options":[…]}]}
      // 这里把**第一个问题的题干**当详情，比整段 JSON 有用得多。
      if (ActivityCursor.humanInLoopTools.includes(name)) {
        cur.status = STATUS.WAITING;
        cur.isWaitingApproval = true;
        cur.statusText = null;          // 不是「审批某个工具」，没有工具名可显示
        cur.title = '等待你的选择';
        cur.detail = extractQuestionText(d.arguments) || '等待你确认后继续';
        return;
      }

      cur.status = STATUS.TOOL;
      cur.title = '执行 ' + name;
      cur.detail = arg.slice(0, 100);
      // 带 question 的调用表示在等人工确认（保留旧启发式作为兜底：
      // 某些老版本会话流里没有 approval/* 事件，只有这种提问型调用）
      if (arg.startsWith('提问:')) {
        cur.status = STATUS.WAITING;
        cur.isWaitingApproval = true;
      }
      return;
    }

    if (t === 'tool/result') {
      cur.isWaitingApproval = false;
      cur.statusText = null;
      cur.approvalId = null;
      if (cur.status === STATUS.TOOL || cur.status === STATUS.WAITING) {
        cur.status = STATUS.THINKING;
        cur.title = '分析工具执行结果...';
      }
      return;
    }

    if (t === 'turn/end' || t === 'model/done') {
      cur.status = STATUS.DONE;
      cur.title = STATUS_META.done.title;
      cur.detail = '调用 ' + this.toolCount + ' 次工具';
      cur.currentTool = null;
      cur.isWaitingApproval = false;
      cur.statusText = null;
      cur.approvalId = null;
      this.sawTurnEnd = true;
      // 用**事件自己的时间**而非 now：App 启动重放历史时，几小时前结束的
      // 回合不该在这里获得一段新的 5 秒回执期
      this.doneAt = (typeof ev.time === 'number' ? ev.time : now);
      return;
    }

    if ((typeof t === 'string' && t.includes('error')) || d.isError === true) {
      cur.status = STATUS.DONE;
      cur.title = '执行遇到注意项';
      cur.detail = '工具返回警告';
      this.doneAt = (typeof ev.time === 'number' ? ev.time : now);
      return;
    }

    // 兜底：兜住「回合已结束但没有 turn/end」的异常序列
    if (cur.status === STATUS.IDLE && !this.sawTurnEnd && this.turnStart !== null) {
      cur.status = STATUS.THINKING;
    }
  }
}

/**
 * 停摆降级：事件流很久没推进 → 把「正在干活」改成待命。
 *
 * 只改快照、不动游标 —— 该会话真收到新事件时会自然恢复。
 * 三种情况不降级：本来就是待命 / `.done`（回执期由 doneAt 管）/ 不知道最后事件时间。
 */
function demoteIfStale(activity, lastEventTime, now) {
  if (!isActive(activity) || activity.status === STATUS.DONE) return activity;
  if (typeof lastEventTime !== 'number') return activity;
  if (now - lastEventTime <= STALE_MS) return activity;
  const a = { ...activity };
  a.status = STATUS.IDLE;
  a.title = STATUS_META.idle.title;
  a.detail = STATUS_META.idle.detail;
  a.currentTool = null;
  a.isWaitingApproval = false;
  a.statusText = null;
  a.approvalId = null;
  a.pendingAgents = 0;
  a.pendingTools = 0;
  return a;
}

module.exports = {
  STATUS,
  STATUS_META,
  STALE_MS,
  DONE_HOLD_MS,
  newActivity,
  isActive,
  formatDuration,
  displayText,
  extractQuestionText,
  pickFrom,
  ActivityCursor,
  demoteIfStale,
};
