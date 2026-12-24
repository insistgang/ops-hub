# 「日程与状态」工作区（原 VitaFlow / 维拓流）重构实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 彻底清除 `#tab-vitaflow` 及 `vitaflow/` 中女性向/自媒体/玄学模块与粉紫配色，重构为贴合知识库「WIP ≤ 3 + 25/90 分钟执行块 + 三场景契约 + 精力/情绪/专注/推进四维状态 + 工程沉淀四模块」的个人日程与状态工作区，并全量通过构建与回归门禁。

**Architecture:** 保留底层全部 `vitaflow_*` `localStorage` 存储键（含 `physical / emotional / focus / meaning` 四账户 JSON 结构与历史记录密钥）以及 `OpsVitaFlowNative` 单实例嵌入式宿主 API，在不改动阿里云服务端 `vitaflow/local-sync-server.mjs` 和既有云端数据的前提下，分层重构 UI 模板、CSS 变量与 Chart.js 配色、状态细节页、工程沉淀四模块及宿主总台展示文案，最后经 `node build.mjs` 重新生成产物并同步提升 `index.html` 的 `?v=` 版本。

**Tech Stack:** Vanilla HTML5 / CSS3 / ES5-ES2022 JS (`vitaflow/src/*`, `js/*.js`), Node.js ESM/CJS (`build.mjs`, `vitaflow/build-*.mjs`, `node --test`), Python 3 (`scripts/assistant_workbench.py`, `unittest`), Vendored Chart.js 4.4.0 & Font Awesome 6 WOFF2。

**Spec:** [2026-12-24-vitaflow-refactor-design.md](file:///Users/insistgang/Desktop/个人工具/ops-hub/docs/superpowers/specs/2026-12-24-vitaflow-refactor-design.md)

## Global Constraints

- 保留全部 `vitaflow_*` 存储键名、`vitaflow_accounts` 中 `{ physical, emotional, focus, meaning }` 内部键名及 `OpsVitaFlowNative` 公共方法签名不变。
- `vitaflow/src/modules/sync-and-backup.js` 的 `structuredBackupDataKeys` 必须完整保留全部既有 `vitaflow_*` 键（含被界面移除模块对应的键），防止多端同步或备份恢复误删云端数据。
- 严禁修改 `vitaflow/local-sync-server.mjs`、`scripts/deploy_vita_sync.py`、`scripts/vitaflow-local-bridge.mjs`、服务端 `/var/lib/ops-vita-sync/` 或 `~/Documents/knowledge`（只读）。
- 用户可见前端界面、独立 HTML、`vitaflow/README.md`、`vitaflow/package.json` 描述、`docs/*.md` 及宿主文案中**零出现**：`维拓流`、`VitaFlow`（内部文件名/包名/类名/存储键除外）、`OMG`、`摆烂`、`体力`、`体能`、`小小号`、`接广告`、`我学学学`、`小说大纲`、`电影鉴赏`、`三明治批评`、`点燃蜡烛`、`临终前最想`、`福建小城` 及粉紫马卡龙渐变（`#ffe2f0`、`#f0e0ff`、`#c4679c`、`#8b5e9e`、`#f093fb`、`#f5576c`）。
- 保留 `#energyOverview` 在 `.data-tools` 之前、`#saveStatus`、`exportHtmlBtn`、`saveFileBtn`、`exportJsonBtn`、`saveJsonBtn`、`autoSaveToggle`、导出/导入 `onclick` 函数及 `js/hub-native.js` 锚点（`#dailyPlan`、`#energyOverview`、`.accounts-grid`、`.stats-grid`、`.responsive-grid`、`#energyTrends`、`.emotion-layout`、`.goal-section`、`#creativeSpace`、`#pomodoroGrid`、`#reviewList`）。
- 修改 `vitaflow/src/*` 后必须运行 `node build.mjs` 生成 `vitaflow/schedule-system-2.0.html`、`vitaflow/native-workspace.js` 和 `vitaflow/native-workspace.css`，并同步更新 `index.html` 中所有被改动 JS/CSS 的 `?v=` 版本号以通过 `tests/test_asset_versions.cjs`。

## Review Focus

1. **缺失/老旧字段兼容（`happy: null`、`vitaflow_todos` 部分缺字段、`vitaflow_accounts` 值为 `0` 或 `null`）**：待办不再录入 `happySelect` 后，新旧混合的 `vitaflow_todos` 调用 `renderTodoList()`、`renderTodoKanban()`、`renderTasksDistribution()` 不得输出 `undefined` 或误判 `0` 分为未记录。
2. **历史云端旧模块键与公开边界隔离**：`vitaflow_lazyy`、`vitaflow_ads`、`vitaflow_film_notes`、`vitaflow_novel_outlines`、`vitaflow_literature_docs`、`vitaflow_reading_notes`、`vitaflow_skills`、`vitaflow_idea_vault` 在私有同步中必须原样往返不丢失；同时公开视图 `js/vitaflow-public.js` 不得渲染已淘汰模块（`lazyy` / `film_notes` / `novel_outlines` / `literature_docs`）。
3. **`ui-handlers.json` 与 `build-native.mjs` 精确对齐**：删减旧详情页/小工具函数后，`vitaflow/src/native/ui-handlers.json`、模板 `onclick/oninput/onchange`、`vitaflow/build-native.mjs` 与 `vitaflow/tests/test-native-workspace.mjs` 的计数与函数定义校验必须完全一致，否则 `OpsVitaFlowNative` 构建直接失败。
4. **宿主总台嵌入锚点与二次切换回归**：移除自媒体日历/我学学学/文学创作中心等次级 `.media-section` 后，`js/hub-native.js` 重新编排 `#vitaflow-native`、折叠 `#energyTrends` / `#reviewList`、响应 `#reviewCount` 点击跳转（`openReviewSection()` 自动展开 `<details id="hub-native-vita-review">`）以及重复触发 `ops:vitaflow-ready` 时不得报错或漏掉图表容器。
5. **四套宿主风格 × 明暗主题下的对比度与图表色板一致性**：更换独立版基础色后，Ops-Hub `classic / paper / forest / ocean` 在亮/暗模式下通过 `createVitaFlowChart` 仍保持四条序列颜色互异、0 分数据与语义红绿点色不丢失，且 `#vitaflow-native` 无残留紫粉高亮。

---

### Task 1: 视觉色板重构与 Chart.js 宿主主题适配

**Files:**
- Modify: `vitaflow/src/styles.css`
- Modify: `vitaflow/src/app.js` (`vitaFlowChartColor` 及顶部图表默认色调用)
- Modify: `css/site-styles.css` (核查 `#vitaflow-native` 覆盖层配色)
- Test: `tests/test_vitaflow_chart_theme.cjs`

**Interfaces:**
- Consumes: `docs/superpowers/specs/2026-12-24-vitaflow-refactor-design.md` §3.5 配色规范
- Produces:
  - `vitaflow/src/styles.css`: 中性冷灰 + 靛蓝变量表 (`--page-bg: #f4f6f9`, `--surface: #ffffff`, `--surface-muted: #f0f3f7`, `--text: #18202c`, `--muted: #5c6878`, `--accent: #4338ca`, `--border: #dce2ea`, 嵌入暗色 `--accent: #818cf8`)，零粉紫硬编码色值，圆角收敛至 `10px–14px`。
  - `vitaFlowChartColor(value, theme)`: 角色色映射表从新基础色 `#2563eb / #0ea5e9 / #10b981 / #6366f1 / #d97706` 及各自 `rgba(...)` 映射至宿主 `series[0..4]`。

- [x] **Step 1: 更新并扩展 `tests/test_vitaflow_chart_theme.cjs`（先写出失败断言）**
  - 将测试固件 `config()` 中的旧基础色数组 `['#e88a4c', '#c4679c', '#8b5e9e', '#a78bfa']` 替换为新工程基础色 `['#2563eb', '#0ea5e9', '#10b981', '#6366f1']`，并将 `backgroundColor` 测试样本更新为 `'rgba(37, 99, 235, 0.2)'`。
  - 断言无宿主风格时保留该新工程基础色；切换宿主风格（如 `'ocean'` / `'forest'`）时 4 条序列色互不相等、保留语义点色 `['#ef4444', '#22c55e']` 且保留原透明度；同时增加一条断言验证 `styles.css` 不包含旧粉紫色值（`#ffe2f0`, `#f0e0ff`, `#c4679c`, `#8b5e9e`, `#f093fb`, `#f5576c`, `#bca4d0`）。

- [x] **Step 2: 运行测试确认失败**
  - Run: `node --test tests/test_vitaflow_chart_theme.cjs`
  - Expected: FAIL（`vitaFlowChartColor` 尚未映射新基础色，且 `styles.css` 仍含 `#c4679c` / `#bca4d0` 等旧色值）。

- [x] **Step 3: 重构 `vitaflow/src/styles.css`、`vitaflow/src/app.js` 与 `css/site-styles.css`**
  - `vitaflow/src/styles.css`: 更新 `:root` 及 `body.ops-hub-embed[data-ops-theme="dark"]` CSS 变量（`--accent: #4338ca` / dark `--accent: #818cf8`），移除 `.user-name` / `.physical-theme` / `.emotional-theme` / `.focus-theme` / `.meaning-theme` / `.streak-theme` / `.tasks-theme` / `.avg-theme` / `.tag` / `.tab-btn.active` 中的所有粉紫渐变、紫色边框和 `#aa9a9a`；状态颜色改用工程色（`physical: #2563eb`、`emotional: #0ea5e9`、`focus: #10b981`、`meaning: #6366f1`、`streak: #d97706`），并将按钮/卡片/日历圆角收拢到 `10px–14px`。新增 `.cal-status-dot` 简洁色点样式供 `renderCalendar()` 使用。
  - `vitaflow/src/app.js`: 更新 `vitaFlowChartColor(value, theme)` 颜色映射表，把 `#2563eb` / `#0ea5e9` / `#10b981` / `#6366f1` / `#d97706` 及对应 RGB 前缀（`37,99,235`、`14,165,233`、`16,185,129`、`99,102,241`、`217,119,6`）按角色索引映射到 `theme.series[0..4]`，同步替换中性辅助字/网格色（`#5c6878`、`#18202c`、`rgba(148,163,184,0.2)`）。
  - `css/site-styles.css`: 核对并更新嵌入态回退色值（确保 `#vitaflow-native` 继承 `--ops-page / --ops-surface / --ops-accent`，无残余紫粉声明）。

- [x] **Step 4: 运行测试验证通过**
  - Run: `node --test tests/test_vitaflow_chart_theme.cjs`
  - Expected: PASS

---

### Task 2: 四维状态重构、日历待办简化与真实统计/目标拆解

**Files:**
- Modify: `vitaflow/src/schedule-template.html` (Header、Profile、`#energyOverview`、`#dailyPlan`、`#physicalPage`、`#emotionalPage`、`#focusPage`、`#meaningPage`、`#streakPage`、`#tasksPage`、`#avgPage`、`.goal-section`、`.data-tools`)
- Modify: `vitaflow/src/app.js` (四维度 `accountNames` / `accountColors` / `initMainChart` / `renderAccountChart` / `renderAllTrendCharts` / `renderCompareChart` / `renderTasksDistribution` / `openDetail` / `switchTab` / `generateGoalSuggestions` / `updateMeaningScore` / `saveMeaningQuiz` / `renderEmotionBoard` / `showEmojiSelector` / `saveEmotionNotes` / 移除三明治/支持图谱/活动/价值观/仪式感引用)
- Modify: `vitaflow/src/modules/calendar-todos.js` (`renderCalendar`、`renderTodoList`、`addTodo`、`renderTodoKanban`)
- Modify: `vitaflow/src/modules/wellness-tools.js` (移除 `startBreathing`、`startIntervalTraining`、`stopIntervalTraining`、`saveWaterIntake`、`addFood`、`renderFood*`、`editWaterRecord`、`editFoodRecord`、`showFoodDetail`、`renderPhysicalBoards`、`renderEmotionalBoards`、`saveSandwich`、`saveSupport`、`recordActivity` 及各自历史/编辑函数；保留并重写 `startPomodoro`/`stopPomodoro`/`completePomodoro`、`startSwitchTimer`/`stopSwitchTimer`/`toggleFocusLock`、`saveReflection`/`renderReflectionHistory`/`showReflectionDetail`/`renderFocusReflectionBoard`)
- Test: `vitaflow/tests/test-honest-empty-data.mjs`
- Test: `vitaflow/tests/test-date-and-initial-data.mjs`
- Test: `vitaflow/tests/test-dashboard-stats.mjs`

**Interfaces:**
- Preserves: `vitaflow_accounts` (`physical`, `emotional`, `focus`, `meaning`), `vitaflow_todos`, `vitaflow_happiness`, `vitaflow_meaning_quiz`, `vitaflow_emotion_notes`, `vitaflow_reflection`, `vitaflow_pomodoro`, `vitaflow_streak`, `vitaflow_streak_records`, `vitaflow_completed`, `vitaflow_goal`
- Produces:
  - `renderTasksDistribution()`: 读取 `vitaflow_todos` 统计 `physical / emotional / focus / meaning / other` 真实总数与已完成数，空数据时渲染空状态提示并渲染到 `#tasksDistributionList`。
  - `renderCalendar()`: 日历单元格如当天存在 `vitaflow_happiness[dateStr]` 分值，则附加 `<div class="cal-status-dot" ...></div>` 与可读 `title`，不输出表情符号。
  - `renderEmotionBoard()` & `showEmojiSelector()`: 月历与弹窗改为工程化中文状态分级（`低落 1`、`偏低 3`、`平稳 5`、`良好 7`、`积极 9`、`极佳 10`）与分值色阶块，空日期仍输出 `>—</div>`（不含 `😐`）。
  - `accountNames`: `{ physical: '精力', emotional: '情绪', focus: '专注', meaning: '推进' }`。
  - `accountColors`: `{ physical: '#2563eb', emotional: '#0ea5e9', focus: '#10b981', meaning: '#6366f1' }`。

- [x] **Step 1: 更新 `vitaflow/tests/test-honest-empty-data.mjs` 与 `vitaflow/tests/test-date-and-initial-data.mjs` 并补充分布统计测试**
  - `vitaflow/tests/test-honest-empty-data.mjs`:
    - 更新 `renderCompareChart` 期望标签 `['体能', '思维']` → `['精力', '专注']`、`accountNames`/`accountColors` 测试桩更新为 `{ physical: '精力' }` / `'#2563eb'`；
    - 更新 `updateMeaningScore` 测试期望评语 `'⚡ 目标感一般'` → `'存在阻滞'`（或 `total >= 27` `'推进流畅'`、`>= 21` `'推进稳定'`、`>= 15` `'存在阻滞'`、`else` `'需拆小起步'`）；
    - 新增 `renderTasksDistribution()` 单元测试：验证空 `vitaflow_todos` 时渲染 `"暂无待办记录"` 且不包含 `12个 / 10个 / 13个 / 7个`，有真实待办时精确汇总各状态维度数量与已完成数。
    - 保留零值记录不被吞、未记录账户显示 `—`、未勾选评估不可保存等全部既有回归断言。
  - `vitaflow/tests/test-date-and-initial-data.mjs`:
    - 第 206 行 `calendarChildren` 断言更新：验证已记录分值日在日历渲染出 `cal-status-dot` 标记，且无 `undefined` 与 `😐`，同时验证 `happiness` 存在 `0` 分时也能正确标记而不被 falsy 判断跳过。

- [x] **Step 2: 运行单测确认失败**
  - Run: `node --test vitaflow/tests/test-honest-empty-data.mjs vitaflow/tests/test-date-and-initial-data.mjs`
  - Expected: FAIL（`renderTasksDistribution` 未定义、`accountNames` 仍为旧名、`renderCalendar` 仍输出 `😐`）。

- [x] **Step 3: 重构 `schedule-template.html`、`app.js`、`calendar-todos.js` 与 `wellness-tools.js` 对应部分**
  - `schedule-template.html`:
    - Header 改为 `EXECUTION & ENERGY CONSOLE` / `日程与状态`，导航改为「状态概览 / 日程待办 / 状态趋势 / 工程沉淀」，`.user-profile` 改为「四维状态记录（精力 / 情绪 / 专注 / 推进）」。
    - `.accounts-grid` 按钮改为 `精力状态 / 情绪状态 / 专注状态 / 主线推进`（保留 ID `physicalScore` / `emotionalScore` / `focusScore` / `meaningScore` 及 `openDetail(...)`）。
    - `#dailyPlan`：分类按钮改为 `精力 / 情绪 / 专注 / 推进`；删除 `<select id="happySelect">...</select>`；清除待办/看板内联粉紫色。
    - `.data-tools` 保留全部导出/导入按钮 ID 与函数绑定，仅改写 `.backup-help` 末尾「VitaFlow 数据」为「日程与状态数据」及内联渐变样式。
    - `#physicalPage`（精力状态）：更新 `理论` 为睡眠恢复/停机线原则，`引导` 改为纯静态「节律与恢复自检清单」（睡够 7–8h、当日运动/步行启动、宿舍 23:00 关机边界），移除呼吸/间歇/饮水/饮食全部 DOM，`历史` Tab 改为 `<div class="history-list" id="physicalHistoryList"></div>`。
    - `#emotionalPage`（情绪状态）：保留理论/趋势/记录/历史并添加简洁`<div class="history-list" id="emotionalHistoryList"></div>`；移除「三明治批评法」「社会支持图谱」「情绪再生活动」Tab 与内容（`引导` Tab 改为「客观复盘四步：触发事件 → 生理/精力前提 → 可控拆解 → 下一步动作」）。
    - `#focusPage`（专注状态）：保留 90 分钟切场景计时器（文案改为「切场景 / 离座起身休息 5 分钟」）与专注锁定开关；每日反思卡片标签改为「核心问题 / 今日产出 / 阻塞与缺口 / 明日首件事」（移除“上班途中思考”），保留 `#reflectionHistoryList` 与 `#focusHistoryList`。
    - `#meaningPage`（主线推进）：保留 0–100 记录、趋势、`当日主线推进自评 (1–10 分)`（使用 `meaningQ1 / meaningQ2 / meaningQ3`：`① 主线启动流畅度`、`② 单块聚焦度`、`③ 交付闭环感`，兼容 `vitaflow_meaning_quiz` 与 `#meaningQuizHistoryList`）与 `#meaningHistoryList`；移除「临终前最想做的三件事」「点燃蜡烛仪式感创建器」全部 DOM 与弹窗。
    - `#tasksPage`：`<ul class="guide-list">` 硬编码 12/10/13/7 替换为 `<ul class="guide-list" id="tasksDistributionList"></ul>`；去掉 `#streakPage` / `#avgPage` 内联粉紫样式。
    - `#goal-section`：更新输入 placeholder 与按钮文案为 `生成启动清单`。
  - `vitaflow/src/modules/calendar-todos.js`:
    - `renderCalendar()` 在 `Object.prototype.hasOwnProperty.call(happiness, dateStr)` 时渲染 `<div class="cal-status-dot" title="状态分: ${happiness[dateStr]}"></div>`；
    - `addTodo()` 兼容无 `happySelect`（`const happyEl = document.getElementById('happySelect'); const happy = happyEl ? parseInt(happyEl.value, 10) : null;`）；
    - `renderTodoList()` / `renderTodoKanban()` 当 `happy` 有效且存在对应标签时可选显示简短状态值，新待办 `happy: null` 不渲染多余图标，列表与看板样式统一采用 CSS 变量与中性边框色（`var(--surface)` / `var(--border)` / `var(--accent)`）。
  - `vitaflow/src/app.js` & `vitaflow/src/modules/wellness-tools.js`:
    - 统一 `accountNames = { physical: '精力', emotional: '情绪', focus: '专注', meaning: '推进' }` 与新 `accountColors`，更新 `renderAllTrendCharts()`、`renderCompareChart()`（同步更新 labels 为 `['physical', '精力'], ['emotional', '情绪'], ['focus', '专注'], ['meaning', '推进']` 与 4 个新 hex 颜色）、`initMainChart()` 颜色参数、`renderAllTasks()`（`todo.account` 空值回退 `'未分类'`，`todo.happy` 无有效值时不输出空图标），以及 `renderHistory()` 空容器保护。
    - 更新 `switchTab()`：`emotional`/`physical` 的 `history` 标签改为调用 `renderHistory(account)`；`meaning` 的 `history` 标签仅调用 `renderMeaningQuizBoard()`（或清理后的 `renderMeaningBoards()`）+ `renderMeaningQuizHistoryChart()`，移除对 `renderEmotionalBoards` / `renderPhysicalBoards` / `renderMeaningValuesBoard` / `renderMeaningRitualBoard` 的调用。
    - 实现 `renderTasksDistribution()` 并在 `openDetail('tasks')`、`switchTab('tasks', 'distribution')`、`refreshVisibleData()` 中调用。
    - 重写 `generateGoalSuggestions()` 输出真实工程 4 步启动清单；重写 `emotionBoard` / `showEmojiSelector()` 为中文分级色块且未记录保持 `—`（零分按有记录显示）；更新 `updateMeaningScore()`、`renderMeaningQuizBoard()`、`showMeaningQuizFullDetail()`、`showMeaningQuizDetail()`、`editMeaningQuizRecord()` 的四档客观评语与三维度名称（「主线启动流畅度 / 单块聚焦度 / 交付闭环感」）；清理不再使用的价值观/仪式感/三明治/支持图谱/食物饮水呼吸训练函数与调用。

- [x] **Step 4: 运行相关测试验证通过**
  - Run: `node --test vitaflow/tests/test-honest-empty-data.mjs vitaflow/tests/test-date-and-initial-data.mjs vitaflow/tests/test-dashboard-stats.mjs`
  - Expected: PASS

---

### Task 3: 沉淀模块重构（工程四模块）、死代码剔除与原生构建器对齐

**Files:**
- Modify: `vitaflow/src/schedule-template.html` (`#creativeSpace`、`#ideasPage`、`#writingPage`、`#deepseekPage`、`#pomodoroPage`、`#reviewDetailPage`，移除 `#lazyyPage`、`#adsPage`、`#literaturePage`、`#novelOutlinePage`、`#readingNotePage`、`#filmPage`、`#learningPage`、自媒体日历与我学学学区)
- Modify: `vitaflow/src/app.js` (移除已删除页面函数，新增 `openReviewSection()`，精简 `openMediaDetail` / `switchMediaTab` / `openIdeasTab` / `initMediaStorage` / `updateMediaCounts` / `openReviewDetail` / `renderReviewList` / `#deepseekPage` 工程化文案)
- Modify: `vitaflow/src/modules/media-docs.js` (仅留 `writing` 与 `ideas` 模块及包装函数；改写空文本与标题提示为工程/论文/想法口径，去掉 `#aa9a9a`)
- Modify: `vitaflow/src/modules/idea-vault.js` (更新默认母题为 `['毕业论文与实验', '工程与架构', 'AI 工具链', '求职与面试', '待验证问题']`；收紧 `css` / 卡片非粉紫配色)
- Modify: `vitaflow/src/modules/media-planning.js` (移除 `Analysis` 与 `IP` 全部函数，重构 `addSkillItem`、`renderSkillsList`、`openSkillDetail` 为「技术笔记与实验方法」，移除「优质博主/创作者」及粉紫内联样式)
- Modify: `vitaflow/src/modules/boot.js` (`bootVitaFlow` 移除对已删模块的初始化/计数调用，加上 `renderTasksDistribution` 如需要)
- Preserve / Verify: `vitaflow/src/modules/sync-and-backup.js` (`structuredBackupDataKeys` 原封不动保留全部 41+ `vitaflow_*` 键，`refreshVisibleData` 移除对已删页面渲染函数调用并加上 `renderTasksDistribution`)
- Modify: `vitaflow/src/native/ui-handlers.json`, `vitaflow/build-native.mjs`
- Modify / Add Tests: `vitaflow/tests/test-media-doc-modules.mjs`, `vitaflow/tests/test-category-delete.mjs`, `vitaflow/tests/test-native-workspace.mjs`, `vitaflow/tests/test-idea-vault-module.mjs`, `vitaflow/tests/test-refactor-cleanup.mjs` (新建隔离检查脚本或在现有测试中加入禁用词与旧键保留检查)

**Interfaces:**
- Consumes: `vitaflow_idea_vault`, `vitaflow_ideas`, `vitaflow_skills`, `vitaflow_writing`, `vitaflow_deepseek_docs`, `vitaflow_deepseek_categories`, `vitaflow_reviews`, `structuredBackupDataKeys`
- Produces:
  - `#creativeSpace` 4 张核心卡片：`openIdeasTab('vault')`（#ideasCount）、`openMediaDetail('writing')`（#writingCount）、`openDeepSeekDetail()`（#deepseekCount）、`openReviewSection()`（#reviewCount）。
  - `openReviewSection()`: 若存在 `#reviewList`，先展开 `closest('details')`（兼容嵌入式 `#hub-native-vita-review`），再平滑/即时滚动定位到 `#reviewList`；并确保 `addWeeklyReview` / `openReviewDetail` 标签展示为「本周状态与节律 / 本周核心交付 / 阻塞点与待核实 / 下周 WIP 排序」。
  - `vitaflow/src/native/ui-handlers.json`: 精确枚举所有仍在 HTML 模板或动态渲染字符串 `onclick/oninput/onchange` 中使用的全局函数名（无多余失效名称、无遗漏名称），并在 `vitaflow/build-native.mjs` 与 `vitaflow/tests/test-native-workspace.mjs` 更新精确数量断言。

- [x] **Step 1: 更新并扩展 VitaFlow 模块与契约测试（先写出失败断言）**
  - `vitaflow/tests/test-media-doc-modules.mjs`: 移除已淘汰的 `lazyy` / `ads` 包装器断言，保留 `writing` 与 `ideas` 的 `mediaDocModules` 共享辅助与包装器断言，并断言生成后的 HTML 不包含 `createLazyy` / `createAds` / `lazyyPage` / `adsPage`。
  - `vitaflow/tests/test-category-delete.mjs`: 改为测试保留的 `deleteDeepseekCategory`（覆盖 `vitaflow_deepseek_categories` 与 `vitaflow_deepseek_docs` 联动清理，不再测试已移除的 learning/reading/film 分类函数）。
  - `vitaflow/tests/test-native-workspace.mjs`: 更新期望 handler 列表检查与 exact `names.length` 校验（对齐新的 `ui-handlers.json`），移除对已删除 `openNovelOutlineEditor` / `openLazyyDoc` / `openAdsDoc` / `saveLearningNote` 的断言，增加断言确认 `OpsVitaFlowNative` 依然暴露完整 10 个 API 方法（`isReady`, `activate`, `setTheme`, `getSummary`, `importDiaryTodo`, `addWorkspaceTask`, `toggleTodo`, `connect`, `useBrowser`, `refresh`）以及禁用旧词检查。
  - `vitaflow/tests/test-public-html.mjs` 或新增检查逻辑：断言构建生成的 `vitaflow/schedule-system-2.0.html`、`vitaflow/native-workspace.js` 与 `vitaflow/native-workspace.css` 用户可见文本与 CSS 中零包含 `维拓流`, `VitaFlow <span>`, `OMG摆烂`, `接广告赚钱`, `小小号`, `我学学学`, `小说大纲`, `电影鉴赏`, `三明治批评`, `点燃蜡烛`, `临终前最想`, `体力活动`, `体能账户`, `福建小城`, `#ffe2f0`, `#f0e0ff`, `#c4679c`, `#8b5e9e`；同时断言 `structuredBackupDataKeys` 仍包含历史保留键 `vitaflow_lazyy`, `vitaflow_ads`, `vitaflow_novel_outlines`, `vitaflow_film_notes`, `vitaflow_reading_notes`, `vitaflow_learning_notes`, `vitaflow_skills`, `vitaflow_idea_vault`。

- [x] **Step 2: 运行测试确认失败**
  - Run: `(cd vitaflow && npm test)`
  - Expected: FAIL（旧页面/旧函数/旧颜色仍存在，`ui-handlers.json` 仍含已移除项）。

- [x] **Step 3: 实施模块重构、函数清理、构建对齐**
  - 重构 `vitaflow/src/schedule-template.html`、`vitaflow/src/app.js`、`vitaflow/src/modules/media-docs.js`、`vitaflow/src/modules/idea-vault.js`、`vitaflow/src/modules/media-planning.js`、`vitaflow/src/modules/boot.js`、`vitaflow/src/modules/sync-and-backup.js` (`refreshVisibleData`)。
  - 重写 `#creativeSpace` 4 卡及 `#ideasPage`（3 个 Tab：`ideas-vault` 默认激活、`ideas-list`、`ideas-skills`）、`#writingPage`（「工程与论文备忘」）、`#deepseekPage`（「技术对话与排障沉淀」）、`#reviewDetailPage` 与 `#reviewList`（4 字段新标签，JSON 键名不变）。
  - 在 `vitaflow/src/app.js` 中补全 `openReviewSection()` 并在 `updateMediaCounts()` 同步更新 `#reviewCount` / `#deepseekCount`。
  - 扫描 `vitaflow/src/schedule-template.html`、`vitaflow/src/app.js`、`vitaflow/src/modules/*.js` 中所有内联事件属性 `on(?:click|change|input)="([^"(]+)`，精确同步 `vitaflow/src/native/ui-handlers.json`（按字母序去重），再同步 `vitaflow/build-native.mjs` 的 `assert.equal(names.length, <N>)` 与 `vitaflow/tests/test-native-workspace.mjs`。
  - 运行 `(cd vitaflow && npm run build:html)`，生成最新 `vitaflow/schedule-system-2.0.html`、`vitaflow/native-workspace.js` 与 `vitaflow/native-workspace.css`。

- [x] **Step 4: 运行 VitaFlow 全套测试确认通过**
  - Run: `(cd vitaflow && npm test)`
  - Expected: Exit 0（`build:html --check`、`build-native.mjs --check` 与全部 `vitaflow/tests/*.mjs` 全通过）。

---

### Task 4: 宿主工作台文案清洗、统一构建、静态资源 `?v=` 升级与全量门禁回归

**Files:**
- Modify: `index.html` (Tab 名称、今日卡、#tab-vitaflow 导航标题/文案、所有被改 JS/CSS 的 `?v=` 版本号升级)
- Modify: `js/workbench.js`, `js/hub-day.js`, `js/hub-overview.js`, `js/vitaflow.js`, `js/vitaflow-today.js`, `js/vitaflow-public.js`, `js/diary-todos.js`, `js/hub-native.js`
- Modify: `scripts/assistant_workbench.py`
- Modify: `vitaflow/README.md`, `vitaflow/package.json`, `docs/PRD.md`, `docs/workbench.md`, `docs/aliyun-vita-sync.md`
- Modify Tests: `tests/test_vitaflow_public.cjs`, `tests/test_vitaflow_today.cjs`, `tests/test_diary_todos.cjs`, `tests/test_hub_native.cjs`, `tests/knowledge_renderers.cjs`, `tests/test_vitaflow_integration.cjs`, `tests/test_assistant_workbench.py` (如有相关文案断言)

**Interfaces:**
- Consumes: Task 1–3 生成的 `vitaflow/native-workspace.{js,css}` 与 `schedule-system-2.0.html`
- Produces:
  - 宿主所有用户可见文案：`日程与精力` → `日程与状态`，`体能/思维/意志/意义` → `精力/专注/推进`，`打开 VitaFlow →` → `打开日程与状态 →`，`导入 VitaFlow` → `导入日程` / `已导入日程` / `日程工作区尚未就绪`。
  - `js/vitaflow-public.js`: `accountTypes = [['physical', '精力'], ['emotional', '情绪'], ['focus', '专注'], ['meaning', '推进']]`；`noteTypes` 仅包含 `vitaflow_writing`（`工程与论文备忘`）、`vitaflow_ideas`（`想法探索`）、`vitaflow_deepseek_docs`（`技术对话沉淀`）、`vitaflow_learning_notes`（`学习笔记`）、`vitaflow_reading_notes`（`阅读笔记`），剔除 `vitaflow_lazyy` / `vitaflow_novel_outlines` / `vitaflow_film_notes` / `vitaflow_literature_docs`。
  - `index.html`: 对应修改的本地资源 URL 提升 patch/minor `?v=` 版本。

- [x] **Step 1: 更新宿主与助手相关单元测试（先写出失败断言）**
  - `tests/test_vitaflow_public.cjs`: 更新账户正则 `/体能.*0/`、`/思维.*—/` 为 `/精力.*0/`、`/专注.*—/`；增加测试用例验证传入 `vitaflow_lazyy` / `vitaflow_film_notes` / `vitaflow_novel_outlines` 时公开快照不渲染已淘汰类别标题（如不出现 `小说大纲` / `电影鉴赏` / `OMG摆烂`）。
  - `tests/test_vitaflow_today.cjs`: 更新 `summary.accounts` 测试桩标签为 `'精力'`、`'专注'`。
  - `tests/test_diary_todos.cjs`: 更新期望文案从 `VitaFlow` 改为 `日程`（`导入日程`、`在日程清单单独勾选完成`、`已导入日程`、`没有重复添加`）。
  - `tests/test_hub_native.cjs`: 校验更新后的分组标题（如 `情绪状态与波动记录`、`工程与想法沉淀` 等；若次级 `.media-section` 已移除，同步核实 `hub-native.js` 处理与对应测试夹具断言）。
  - `tests/knowledge_renderers.cjs`: 更新第 160 行 `意志账户` 描述文本为 `推进账户`；`tests/test_vitaflow_integration.cjs`: 检查第 23 行断言文案描述；核查 `tests/test_assistant_workbench.py` 无旧文案冲突并在 `test_context_covers_all_workspaces_client_state_and_overrides` / 系统提示词测试中验证「日程与状态」「精力 / 专注 / 情绪 / 推进」。

- [x] **Step 2: 运行相关 CJS 与 Python 测试确认失败**
  - Run: `node --test tests/test_vitaflow_public.cjs tests/test_vitaflow_today.cjs tests/test_diary_todos.cjs tests/test_hub_native.cjs`
  - Expected: FAIL（宿主 JS 与集成代码尚未替换文案）。

- [x] **Step 3: 更新宿主 HTML/JS/Python/Docs 文案、执行统一构建并升级 `?v=`**
  - 更新 `index.html`（#ops-tabs、#today 卡片、#tab-vitaflow 导航标题：第 4 导航按钮由「创作与学习」改为「工程沉淀」，公开面板标题改为「公开日程与状态」）。
  - 更新 `js/workbench.js`、`js/hub-day.js`、`js/hub-overview.js`、`js/vitaflow.js`、`js/vitaflow-today.js`、`js/vitaflow-public.js`、`js/diary-todos.js`、`js/hub-native.js`（将 `#hub-native-vita-emotions` 折叠标题「情感标记与回顾」改为「情绪状态与波动记录」）。
  - 更新 `scripts/assistant_workbench.py` 全部用户可见提示词与工作区地图说明（保持 action `type` 名不变）。
  - 更新 `vitaflow/README.md`、`vitaflow/package.json` (`description`)、`docs/PRD.md`、`docs/workbench.md`、`docs/aliyun-vita-sync.md` 用户可见描述。
  - 在仓库根目录运行 `node build.mjs` 生成全量构建产物。
  - 核查 `git status --short` / `git diff --name-only`，在 `index.html` 中为所有被修改到的 CSS/JS 资源（预期包含：`css/site-styles.css`、`vitaflow/native-workspace.css`、`vitaflow/native-workspace.js`、`js/workbench.js`、`js/hub-day.js`、`js/hub-overview.js`、`js/hub-native.js`、`js/vitaflow.js`、`js/vitaflow-public.js`、`js/vitaflow-today.js`、`js/diary-todos.js` 等）升级 `?v=`。

- [x] **Step 4: 全量门禁验证（提交前必跑 6 项 + 残余词清查）**
  - Run `node build.mjs --check`
  - Run `python3 -m unittest discover -s tests -p 'test_*.py'`
  - Run `node --test tests/*.cjs weight-tracker/tests/*.cjs`
  - Run `for f in js/*.js; do node --check "$f"; done`
  - Run `node finance/test-native-workspace.mjs && node --test finance/tests/*.mjs tests/test_vitaflow_local_bridge.mjs`
  - Run `(cd vitaflow && npm test)`
  - Run 禁用词清查（排除 `docs/superpowers/`、测试断言本身及历史归档）：`rg -n "维拓流|OMG摆烂|接广告赚钱|小小号|我学学学|小说大纲|电影鉴赏|三明治批评|点燃蜡烛|临终前最想|体力活动|体能账户|福建小城" index.html js/ css/ scripts/ vitaflow/src/ vitaflow/README.md vitaflow/package.json vitaflow/schedule-system-2.0.html vitaflow/native-workspace.js vitaflow/native-workspace.css` -> Expected: 0 matches。
