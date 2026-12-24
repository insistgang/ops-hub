# 「日程与状态」工作区（原 VitaFlow / 维拓流）重构设计说明书

> **日期**：2026-12-24  
> **状态**：已确认并完成重构  
> **适用仓库**：`Desktop/个人工具/ops-hub`

---

## 1. 背景与目标（Intent & Why）

当前工作台中的「日程与精力」工作区（`#tab-vitaflow` 及 `vitaflow/` 目录）沿用了早期女性朋友开发的独立 HTML 工具，存在大量与本人真实工程/科研节奏冲突的元素：

- **冗余品牌与情绪化/女生向文案**：`VitaFlow 维拓流`、`OMG摆烂运营中`、`小小号写作中`、`接广告赚钱钱钱钱`、`我学学学`、`又在和DeepSeek聊什么`、`文学创作类中心`（`小说大纲构建器`、`电影鉴赏`）、`体能账户 / 体力`、`三明治批评法`、`情感再生活动（逛公园/博物馆/冥想）`、`临终前最想做的三件事`、`点燃蜡烛` 仪式感创建器、`自媒体运营日历`（抖音/网易/大号/小号/小小号）。
- **女性向马卡龙粉紫视觉**：独立样式（`vitaflow/src/styles.css`）及 HTML 内联样式大量硬编码粉紫渐变（`#ffe2f0`、`#f0e0ff`、`#c4679c`、`#8b5e9e`、`#f093fb`、`#f5576c`）。
- **伪造静态分布统计**：`tasksPage` 的分布统计写死了 `体能任务：12个 / 情绪任务：10个 / 思维任务：13个 / 意志任务：7个`，违背零 Mock 假数据铁律。

本设计依据 `~/Documents/knowledge`（`AGENTS.md`、`00-Inbox/TODO.md`、`01-Daily/2026-12/2026-12月计划.md`、`03-Growth/Reflection/清单-我的日常秩序.md`、`03-Growth/Leo个人档案.md`）中的真实工作模式——**WIP ≤ 3 主线并发 + 25 分钟启动块 + 图书馆/实验室/宿舍三场景契约 + 日记「精力 / 专注 / 情绪」状态追踪 + 想法缓冲区防发散机制**——将该模块彻底重构为克制、硬朗、工程化的**个人日程与状态工作台**。

### 1.1 目标（Goals）
1. **彻底清理杂乱文案与女性向模块**：前端界面、独立页面、工作台导航、说明文档及公开展示中，用户可见文案**零出现**「维拓流」「VitaFlow」（英文品牌名，内部代码/存储标识符除外）「OMG」「摆烂」「体力」「体能」「小小号」「接广告」「我学学学」「小说大纲」「电影鉴赏」「三明治批评」「点燃蜡烛」「临终三问」「逛公园」及粉紫马卡龙渐变。
2. **对齐知识库真实口径**：
   - 将四项状态维度重构为：**精力**（对应日记「精力」与作息恢复）、**专注**（对应日记「专注」与 25/90 分钟深度工作块）、**情绪**（对应日记「情绪」与客观波动诱因）、**推进**（对应主线 WIP 交付与日均推进度，替代“意志/意义玄学”）。
   - 将沉淀区重构为适配工程与学术主线的四大核心模块：**想法捕获箱**、**工程与论文备忘**、**技术复盘与笔记**、**每周交付复盘**。
   - 修复 `tasksPage` 分布统计硬编码假数据，改为基于真实已存待办记录统计。
3. **100% 兼容云端同步与宿主总台**：保留底层 `vitaflow_*` `localStorage` 键名、JSON 结构与 `OpsVitaFlowNative` 公共接口，确保阿里云 `ops-vita-sync` 已有历史数据不丢失、本机桥接无感知继续同步、`#today` 首页与 `ops-hub` 宿主脚本稳定联动。

### 1.2 非目标（Non-Goals）
- 不修改阿里云服务端 `vitaflow/local-sync-server.mjs`、nginx 路由、`scripts/deploy_vita_sync.py` 及 `scripts/vitaflow-local-bridge.mjs`。
- 不修改、不删除、不迁移云端 `/var/lib/ops-vita-sync/` 既有用户数据。
- 不修改知识库 `~/Documents/knowledge`（保持严格单向只读）。
- 不调整本次重构范围之外的其他工作区（体重、财务、算力、求职、AI 助手等）业务逻辑（仅同步更新这些文件里引用该 Tab 名称/维度名称的文案）。

### 1.3 反目标（Anti-Goals）
- 禁止引入任何新的捏造数据、假数字或鸡汤式人格画像文案（如“你的结构化审美”“福建小城走到上海”等）。
- 禁止删除或重命名现有 `vitaflow_*` 存储键导致云同步冲突或旧记录无法读取。
- 禁止破坏 `index.html` 的 `?v=` 静态资源版本门禁与 `node build.mjs --check` 构建一致性门禁。

---

## 2. 备选方案对比与选定结论（Approaches）

| 方案 | 核心思路 | 优点 | 缺点 | 结论 |
| :--- | :--- | :--- | :--- | :--- |
| **方案 A：极简工程节律工作区（已选定）** | 保留 `vitaflow_*` 存储键与 `OpsVitaFlowNative` 同步契约；彻底清除女性向/自媒体/玄学模块与粉紫配色，按知识库重组为「四状态基线 + 日程专注执行 + 工程沉淀四模块」。 | 云端历史记录和首页联动零破坏；页面架构高度贴合真实科研/实习/求职工作流；彻底消除视觉与文案违和感。 | 需要同步重构模板、模块 JS、样式及对应测试断言与 `ui-handlers.json`。 | **采用** |
| **方案 B：最小换皮净化版** | 保留原全部模块骨架，仅删改“OMG摆烂/接广告/小说”文案并微调颜色。 | 改动面最小。 | 信息架构仍冗杂、偏生活方式大杂烩，无法贴合 WIP≤3 与工程复盘。 | 放弃 |
| **方案 C：仅保留日程与想法捕获** | 移除所有长文笔记与复盘编辑器，仅留日历待办与想法箱。 | 体积最轻。 | 云端已有的笔记与复盘记录将失去界面查看与编辑入口。 | 放弃 |

---

## 3. 架构与兼容性设计（Architecture & Compatibility）

### 3.1 命名与导航统一
- **宿主 Tab 名称（`index.html`、`js/workbench.js`、`js/hub-day.js`、`js/hub-overview.js`、`js/vitaflow.js`、`js/diary-todos.js`、`scripts/assistant_workbench.py`）**：
  - 将用户可见标签「日程与精力」统一改为 **「日程与状态」**。
  - 彻底清除宿主页面中残留的用户可见 `"VitaFlow"`、`"体力"`、`"意志"` 文案：
    - `index.html` 今日快捷入口（`打开 VitaFlow →` → `打开日程与状态 →`）；
    - `js/diary-todos.js` 导入提示与按钮文案（`导入日程`、`在日程清单单独勾选完成`、`已导入日程`、`日程工作区尚未就绪`）；
    - `scripts/assistant_workbench.py` 页面地图与系统提示词（统一为「日程与状态」「精力/情绪/专注/推进」）；
    - `docs/PRD.md`、`docs/workbench.md`、`docs/aliyun-vita-sync.md`、`vitaflow/README.md`、`vitaflow/package.json`（保留内部目录/包名/服务标识符如 `vitaflow`、`vitaflow_*`、`OpsVitaFlow*`、`ops-vita-sync` 不变，仅替换用户可见品牌/维度描述）。
  - 原生页头去掉 `VitaFlow 维拓流` 标题，改为：
    - Kicker：`EXECUTION & ENERGY CONSOLE`
    - 主标题：`日程与状态`（副标题：`围绕主线推进与日常节律记录，评分与趋势只基于真实记录。`）
  - 保留所有 DOM ID（`#tab-vitaflow`、`#vitaflow-native` 等）及 URL hash `#vitaflow` 不变，保证已有深链、快捷键与测试稳定。

### 3.2 四维状态模型重构（界面去“体力/玄学”，底层保键值兼容）
底层 `vitaflow_accounts` 仍保持 `{ physical, emotional, focus, meaning }` 四个键（每个结构为 `{ score: number | null, history: Array<{date, score}> }`），但在界面与模块功能上彻底重写：

| 底层 Key | 原展示名 | 新展示名（统一） | 知识库依据 | 详情页改造（保留 理论/趋势/记录/引导/历史 五Tab骨架，消除杂乱工具） |
| :--- | :--- | :--- | :--- | :--- |
| `physical` | 体能账户 | **精力** (`精力状态`) | 日记 `## 状态`「精力」与睡眠节律 | 理论：精力恢复与作息节律（睡够 7–8h + 00:30 停机线）；**移除**呼吸训练动画、间歇训练计时器、饮水 ml 与健康/不健康饮食分类卡；引导区改为「节律与恢复自检清单」（睡眠时长、是否运动启动、宿舍关机边界；**设计决策：设为纯静态秩序自检清单，不新增 `localStorage` 存储键，每日数值仍在记录页写入 `vitaflow_accounts`**），历史Tab保留评分历史列表。 |
| `focus` | 思维账户 | **专注** (`专注状态`) | 日记「专注」与 25/90 分钟推进块 | 保留 **90 分钟切场景计时器**（修正“从脑力转体力活动”为“切场景 / 离座起身休息 5 分钟”）与 **专注锁定开关**；每日反思保留「核心问题 / 今日产出 / 阻塞与缺口 / 明日首件事」（移除“上班途中思考”），保留历史反思看板。 |
| `emotional` | 情感账户 | **情绪** (`情绪状态`) | 日记「情绪」与客观波动记录 | 保留 **情绪状态月历**（`emotionBoard`，改为清晰中文状态徽章与分值色块，移除幼稚表情）与 **客观波动诱因记录**（`emotionNotes`，placeholder 改为工程/科研/作息相关客观诱因示例）；**移除**「三明治批评法」「社会支持图谱」「逛公园/博物馆/听音乐/冥想」及对应历史看板。 |
| `meaning` | 意志账户 | **推进** (`主线推进`) | TODO WIP≤3 闭环感与交付标准 | 保留 0–100 评分与趋势；把“人生意义三问”重构为简洁的 **「当日主线推进自评（1–10 分）」**（① 今日主线启动阻力、② 单块推进聚焦度、③ 交付闭环感，兼容 `vitaflow_meaning_quiz` 数据结构 `{q1, q2, q3, total, date}`，评语分级改写为「推进流畅 / 推进稳定 / 存在阻滞 / 需拆小起步」）；**移除**「临终前最想做的三件事」「点燃蜡烛仪式感创建器」及对应弹窗/表单（历史存储键留在备份白名单中不主动清空）。 |

**同步宿主联动文件**：
- `js/vitaflow-public.js`：`accountTypes` 改为 `[['physical', '精力'], ['emotional', '情绪'], ['focus', '专注'], ['meaning', '推进']]`；**设计决策**：`noteTypes` 仅展示清洗后的工程/学术类型——`vitaflow_writing`（`工程与论文备忘`）、`vitaflow_ideas`（`想法探索`）、`vitaflow_deepseek_docs`（`技术对话沉淀`）、`vitaflow_learning_notes`（`学习笔记`）、`vitaflow_reading_notes`（`阅读笔记`），从公开列表移除 `vitaflow_lazyy`、`vitaflow_film_notes`、`vitaflow_novel_outlines`、`vitaflow_literature_docs`，确保公网零出现被清除模块标签。
- `js/knowledge-energy.js`：继续在 `physicalScore` / `emotionalScore` / `focusScore` 下方挂载「日记整体精力 / 日记情绪 / 日记专注」只读参考；同步更新 `tests/knowledge_renderers.cjs`、`tests/test_vitaflow_public.cjs`、`tests/test_vitaflow_today.cjs`、`tests/test_diary_todos.cjs`。
- `scripts/assistant_workbench.py`：更新工作区说明、系统提示词与 action 描述中的 `#vitaflow`、`日程待办` 与「精力/情绪/专注/推进」口径（内部 action `type` 名称如 `vitaflow_todo_add` 保持不变）。

### 3.3 日程执行与统计修复（`#dailyPlan`、`stats-grid`、`tasksPage`）
1. **待办录入区简化**：
   - 账号归属选择按钮更新为：`精力` / `专注` / `情绪` / `推进`（保留 `data-account` 值不变）。
   - **移除**输入框旁强制选择的 `😣😕😐😊😄🤩` 幸福感下拉框（`happySelect`），让输入流更干脆；新创建待办的 `happy` 默认存 `null`（与从日记/首页导入保持一致），旧数据里的 `happy` 字段保留不删且不强制展示多余表情。
   - **日历格展示**（`renderCalendar`）：如果当天有状态记录，用简洁小色点标记（代替表情）。
2. **修复 `tasksPage` 硬编码假数据**：
   - 将 `#tasks-distribution` 的静态 HTML（`体能任务：12个` 等）替换为动态容器 `<ul class="guide-list" id="tasksDistributionList"></ul>`，由 `renderTasksDistribution()` 实时统计 `vitaflow_todos` 中各维度（`精力 / 专注 / 情绪 / 推进 / 未分类`）的真实待办数与已完成数；无记录时显示「暂无待办记录」。
3. **目标拆解（`goal-section`）重写**：
   - 去掉假大空的“结构化审美 / 出题人身份转换 / 体能维度”模板；
   - 点击「生成启动清单」后，基于用户输入的 `goal` 生成结构化的 **4 步 WIP 启动清单**（① 唯一目标对象、② 最小 25 分钟交付单元、③ 场景选择：图书馆/实验室、④ 停机与验收边界）。

### 3.4 沉淀与输出区重构（取代自媒体运营 / 文学创作 / 我学学学）
彻底从 `schedule-template.html` 移除以下女性向/自媒体向页面与入口：
- **移除卡片与详情页**：
  - `OMG摆烂运营中`（`#lazyyPage`）
  - `接广告赚钱钱钱钱`（`#adsPage`）
  - `自媒体运营日历`（抖音 / 网易 / 大号 / 小号 / 小小号整块移除）
  - `文学创作类中心` 及其全部子页面：`创作灵感库`（`#literaturePage`）、`小说大纲构建器`（`#novelOutlinePage`）、`读书笔记`（`#readingNotePage`）、`电影鉴赏`（`#filmPage`）
  - 去掉 `我学学学` 标题与 `创作者对标 / IP商业分析` 卡片，及已无入口的独立 `#learningPage` DOM（**设计决策：所有被移除模块对应的 `vitaflow_lazyy`、`vitaflow_ads`、`vitaflow_analysis`、`vitaflow_ip`、`vitaflow_literature_docs`、`vitaflow_novel_outlines`、`vitaflow_film_notes`、`vitaflow_reading_notes`、`vitaflow_learning_notes` 等存储键仍全部保留在 `vitaflow/src/modules/sync-and-backup.js` 的 `structuredBackupDataKeys` 中，确保多端同步、JSON 导入导出与云端历史记录永不被覆盖删除；私有工作区不展示已淘汰模块的编辑界面**）。

重构后的 `#creativeSpace`（标题改为 **「工程与想法沉淀」**）仅保留 **4 张核心卡片**，结构清晰、每张都直指真实场景：

1. **想法捕获箱**（主入口直接打开 `#ideasPage` 默认落在 `vault` Tab）
   - 复用 [idea-vault.js](file:///Users/insistgang/Desktop/个人工具/ops-hub/vitaflow/src/modules/idea-vault.js) 的三段式工作流：「1. 收集箱（先存原话 + 触发源 + 母题 + 未明点 + 下一步） → 2. 想法母题 → 3. 可推进条目」；
   - 默认母题更新为：`['毕业论文与实验', '工程与架构', 'AI 工具链', '求职与面试', '待验证问题']`；
   - `#ideasPage` 内部精简为 3 个 Tab：**想法仓库**（默认激活，使用 `vitaflow_idea_vault`）、**灵感列表**（使用 `vitaflow_ideas`）、**技术笔记**（**设计决策：继续使用 `vitaflow_skills` 与 `media-planning.js` 结构化卡片 `{name, category, progress, resources, notes, images}`，将其与 `vitaflow_idea_vault` 一并保持为仅经 `/api/data` 同步的认证私有存储，不改动 `local-sync-server.mjs` 的 `PUBLIC_DATA_KEYS` 白名单**）。移除 `对标分析` 与 `IP商业分析` Tab（`media-planning.js` 中无关的自媒体日历和 IP/创作者分析逻辑一并清理）。
2. **工程与论文备忘**（打开 `#writingPage`，底层复用 `vitaflow_writing`）
   - 标题从「小小号写作中」改为 **「工程与论文备忘」**；列表与编辑器提示改为实验记录、导师沟通要点、实习模块设计。
3. **技术对话与排障沉淀**（打开 `#deepseekPage`，底层复用 `vitaflow_deepseek_docs`）
   - 标题从「又在和DeepSeek聊什么」改为 **「技术对话与排障沉淀」**；用于记录关键 Prompt、报错排查、模型对比与脚本结论。
4. **每周交付复盘**（**设计决策**：保持主页底部 `#reviewList` + `#reviewDetailPage`，不额外复制 `#reviewsPage`；卡片显示 `vitaflow_reviews` 数量 `#reviewCount`，点击调用 `openReviewSection()` 平滑定位到 `#reviewList`，并在嵌入模式下自动展开 `<details id="hub-native-vita-review">`）
   - 保留 `emotion / achievements / questions / nextDirection` 字段名兼容云端数据；
   - 界面标签重构为：
     - `emotion` → **本周状态与节律**（作息、专注度、耗时分布客观记录）
     - `achievements` → **本周核心交付**（论文/实习/工程实际产出）
     - `questions` → **阻塞点与待核实**
     - `nextDirection` → **下周 WIP 排序**

### 3.5 视觉配色体系重构（铲除粉紫马卡龙，统一工程风）
1. **独立模式（`vitaflow/src/styles.css` + `schedule-template.html` 内联样式）**：
   - 将所有硬编码的 `#ffe2f0`、`#f0e0ff`、`#fff5f8`、`#fffbfe`、`#c4679c`、`#8b5e9e`、`#6a4a7a`、`#f093fb`、`#f5576c`、`#aa9a9a` 替换为基于 CSS 变量的**中性冷灰 + 靛蓝/青石工程色板**：
     - `--page-bg: #f4f6f9`
     - `--surface: #ffffff`
     - `--surface-muted: #f0f3f7`
     - `--text: #18202c`
     - `--muted: #5c6878`
     - `--accent: #4338ca`（主色调靛蓝，取代紫粉渐变）
     - `--border: #dce2ea`
     - 四维状态角色色：`精力 #2563eb`（蓝）、`情绪 #0ea5e9`（天青）、`专注 #10b981`（青绿）、`推进 #6366f1`（靛紫）、`打卡 #d97706`（琥珀）。
   - 按钮、卡片圆角收敛为克制的 `10px`–`14px`（告别夸张的 `28px` / `50px` 气泡风格与渐变字）。
2. **Chart.js 主题适配器（`vitaflow/src/app.js` + `tests/test_vitaflow_chart_theme.cjs`）**：
   - 更新 `vitaFlowChartColor()` 的角色色映射表，使其从新的基础色 `#2563eb / #0ea5e9 / #10b981 / #6366f1 / #d97706` 映射到 Ops-Hub 宿主 4 套主题（`classic / paper / forest / ocean`）的 `series[0..4]`，同步更新 `tests/test_vitaflow_chart_theme.cjs` 的测试输入。
3. **宿主集成样式（`css/site-styles.css` & `js/hub-native.js`）**：
   - 保持 `js/hub-native.js` 对 `#vitaflow-native` 的折叠增强兼容：主页面保留 `#dailyPlan`、`#energyOverview`、`.stats-grid`、`.responsive-grid`（`#todoKanbanPending`）、`#energyTrends`、`.emotion-layout`（`#emotionBoard`）、`.goal-section`、`#creativeSpace`、`#pomodoroGrid`、`#reviewList` 这些结构锚点，`js/hub-native.js` 更新折叠标题文案（如把「情感标记与回顾」改为「情绪状态与波动记录」、「创作与学习」改为「工程与想法沉淀」）。
   - 检查 `css/site-styles.css` 中对旧版 `#vitaflow-native` 遗留装饰色的覆盖规则，确保深色/浅色与四套风格下无低对比度文字或残余粉紫色。

---

## 4. 对构建、契约与测试的影响清单

1. **Inline UI Handler 白名单同步**：
   - `vitaflow/src/native/ui-handlers.json`、`vitaflow/build-native.mjs`（第 111 行的 `names.length` 校验）、`vitaflow/tests/test-native-workspace.mjs`（第 25 行的 `names.length` 校验）必须随移除的 handler（如 `openLazyyDoc`, `openAdsDoc`, `openNovelOutlineEditor`, `openFilmDetail`, `startBreathing`, `startIntervalTraining`, `saveWaterIntake`, `addFood`, `saveSandwich`, `saveSupport`, `recordActivity`, `saveRitual`, `saveValues`, `saveMediaCalendarItem` 等）同步精简并保持精确一致。
2. **HTML/Native 构建与静态资源版本**：
   - 修改 `vitaflow/src/*` 后必须运行 `node build.mjs` 重新生成 `vitaflow/schedule-system-2.0.html`、`vitaflow/native-workspace.js` 和 `vitaflow/native-workspace.css`，并用 `node build.mjs --check` 校验一致。
   - 同步提升 `index.html` 中所有被修改 JS/CSS 文件（包括 `vitaflow/native-workspace.{js,css}`、`js/vitaflow*.js`、`js/diary-todos.js`、`js/workbench.js`、`js/hub-*.js`、`css/site-styles.css` 等）的 `?v=` 版本号，确保通过 `tests/test_asset_versions.cjs`。
3. **测试更新与新增覆盖**：
   - 更新受文案/精简影响的单测断言：`vitaflow/tests/test-media-doc-modules.mjs`、`vitaflow/tests/test-honest-empty-data.mjs`、`vitaflow/tests/test-native-workspace.mjs`、`vitaflow/tests/test-category-delete.mjs`、`tests/test_vitaflow_chart_theme.cjs`、`tests/test_vitaflow_public.cjs`、`tests/test_vitaflow_today.cjs`、`tests/test_diary_todos.cjs`、`tests/test_hub_native.cjs`、`tests/knowledge_renderers.cjs`、`tests/test_assistant_workbench.py` 等。
   - 新增/强化验证断言：
     - 断言生成后的 `vitaflow/schedule-system-2.0.html` 与 `vitaflow/native-workspace.js` 不包含被清除的关键词（`维拓流`、`OMG摆烂`、`接广告赚钱`、`小小号`、`小说大纲`、`电影鉴赏`、`三明治批评`、`点燃蜡烛`、`临终前最想`、`体力活动`、`体能账户`、`福建小城`）；
     - 断言 `renderTasksDistribution()` 真实按 `vitaflow_todos` 统计，空数据时诚实展示空提示而非硬编码 `12/10/13/7`；
     - 断言保留全部核心云同步键兼容与 `OpsVitaFlowNative` 接口。

---

## 5. 实施与验收策略

- **执行委派**：设计批准并完成实施计划（`writing-plans`）后，按 `quota-aware-dispatch` 与 `agent-bridge` 规则刷新额度并租约占用 Kimi 路线，由 **Kimi** 在本仓库工作区执行代码与单测重构；
- **协调者验收**：由主会话逐文件审查 `git diff`，独立运行全套验证（`node build.mjs --check`、Python 全部测试、Node CJS 全部测试、JS 语法检查、Finance/Bridge 测试、VitaFlow 全套测试），确认无误后释放租约并交付。
