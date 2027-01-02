# Ops-Hub 演进与维护记录

## 近期里程碑

- **2026-12-31 23:33 · 定时流水线账本改为只读核验，消除与 GitHub Actions 的双写覆盖冲突**：
  - **根因**：`finance/app` 私有仓 GitHub Actions 已负责将账本自动发布到阿里云（`--keep-names` 保留真实人名、遮蔽账户号码，Nginx `portal-auth` 保护，未登录返回 401），而本仓 `sync_all.py` 第 3 步仍在定时调用无参数 `finance_publish.py`（内部 `scrub_deep` 做姓名代号化）。实测当前线上 JSON 经旧代号化函数后有 35 个字段不同，下一次 09:00/21:00 定时触发即会把线上 `--keep-names` 版本覆盖回代号化版本。
  - **改动**：`scripts/sync_all.py` 第 3 步改为执行 `finance_publish.py --verify`（只读核验线上账本，不触发日记入账、不做代号化、不写服务器或本地账本文件）；核验结果仍写入运行记录，但失败只告警、不阻断后续聊天同步。同步更新 `AGENTS.md`（保留原有未提交改动）、`docs/PRD.md`、`docs/finance-access.md`（修正匿名只读旧描述为当前密码保护状态，并注明发布分工）。新增 `tests/test_sync_all.py` 两项边界回归。
  - **边界与回滚**：两个 Git 仓按主人决定保持独立不合并（外层本地无远端复盘仓 + 内层 GitHub 私有仓）；未 commit、未 push、未改服务器配置或当前线上版本。旧显式入口 `ops finance` 与无参数 `finance_publish.py` 仍保留旧代号化发布逻辑，已在文档标明未经本人确认勿用。原文件备份在 `.tmp/finance-publish-guard/20261231-233137/`。
  - **验证**：全量 Python 测试 `Ran 335 tests ... OK`（含新增 2 项）；真实执行 `finance_publish.py --verify` 退出码 0，执行前后服务器线上 JSON SHA-256、`/var/www/finance` 指向及 JSON 目标路径完全一致；真实仓库 HEAD 仍为 `a128cdf2`。未直接运行完整 `sync_all.py`（避免触发未授权的 Git push、阿里云发布与聊天合并）。

- 2026-12-26 10:10，新增行动工作台只读投影：`scripts/workbench_source.py`（规则移植自 guihua v2.2 的 `parsers.js`、`daily-context-core.js`、`decision-engine.js`）只读 `日记.md`、`微信.md`、`01-Daily/` 与项目状态文件，产出 25 分钟行动建议、项目真实状态、今日时间线与微信摘要；`knowledge_source.collect()` 将其写入 `workbench` 字段，`js/workbench-today.js` 在今日页渲染「下一步与项目状态」卡片（`index.html` 新增 `#workbench-card` 与脚本）。项目状态文件经本机私有映射 `data/private/workbench_paths.json` 指向论文总库 `/Users/insistgang/Documents/论文/01-大论文-违建识别/项目状态.md`。公开边界：`sanitize_public.build_public_knowledge` 白名单不变，`tests/test_workbench_source.py` 断言 `workbench` 不进入公开产物。新增 13 项 Python 回归与 2 项渲染器测试。

- 2026-12-23 10:03，修复首页启动前闪现旧版外壳与静态占位：脚本就绪前只显示中性启动画面，版本徽标更新为 v3.4，关键脚本缺失时显示刷新提示。`knowledge_source.py` 支持 `YYYY-MM-DD-HHMM.md` 今日计划文件，公开脱敏别名补登 12 月新增姓名。阿里云 OPS 站点新增 `Cache-Control: no-cache, must-revalidate`。OPS 提交 `03ff945` 已推送并发布，线上核验 60/60，当日计划识别为 `2026-12-23-0955.md`；财务看板 `0094215` 已部署至 12-22（90 笔、4,316.51 元），OPS 财务工作区实测可读取。

- 2026-12-15 11:53，工具目录与首页快捷入口选项新增「模型探测」，链接到独立 Model Probe 服务。OPS 提交 `a2d67d1` 已推送并发布到阿里云，线上三个入口资源版本与内容均已核对；Model Probe 页面、静态资源和健康接口返回正常。OPS 253 项 Node 测试及原生构建一致性检查通过。真实供应商 Key 与浏览器交互验证范围见 Model Probe 项目记录。

- 2026-12-13 01:46，OPS 3.4 将 UI Atlas 的运动圆环和极光折射用于首页。圆环复用清单、当前词表和四项打卡进度，保留原运行日历入口。工作区过渡、翻词、完成反馈支持系统减少动态效果与手动关闭。见[使用说明](docs/workbench.md#首页圆环与动效)。
- 在独立浏览器会话中核对 320 至 1920 像素的 19 种宽度、四套风格的明暗模式、进度变化和撤销，未写入实际用户记录。226 项 Python、252 项 Node、7 项财务与桥接回归及原生构建和 VitaFlow 套件通过。

- 2026-12-13 01:17，OPS 3.3 把原有每日重点和 VitaFlow 日程合到首页清单。学习、阅读、财务可显式加入日程，课程任务按日期回到原词表，财务任务打开流水页。金额默认隐藏，账本明细不进入日程和浏览器存储。
- 六级支持历期词表、词义查找、记忆提示和原站 JSON 已学标记导入。财务支持跨月收入比较和期间跳转。本机日报可按日期切换，技术知识库可跨期检索。UI 图鉴沿用现有独立站。见[操作说明](docs/workbench.md)。
- 隔离验证通过 226 项 Python、249 项 Node、7 项财务与桥接测试，以及原生构建、VitaFlow 与财务派生套件。浏览器检查 8 个页面的 5 种视口，验证课程选期、刷新续学、日程去重与跳转、财务选期和只读备份预览，测试期间拦截日程服务写入。

- 2026-12-13 00:44，3.2 本机验证通过。224 项 Python 测试、236 项 Node 测试、4 项财务与桥接测试以及原生构建、财务派生和 VitaFlow 套件通过。浏览器核对 5 种宽度下的首页、目录和项目动态，覆盖入口换位、跨刷新保留、取消、恢复默认及搜索跳转。公开版隔离预览未请求本机数据。

- 2026-12-12　OPS 3.1 改造今日概览、手机底栏、直接分区链接、可筛选的项目目录与额度视图。阅读三个分区分别显示，运行日历按来源列出执行情况与异常原因。财务先显示当前期间收支，历史复盘折叠到后面。求职可搜索、分页，日程、习惯、体重、项目和算力页保留原控制器。见[操作说明](docs/workbench.md)。

- 2026-12-12　新增「今天」「阅读与学习」「运行日历」。原有日程、重点、体重、财务、求职、项目与算力入口保留。公开版从已公开站点读取内容，本机版通过只读接口核对项目目录、新闻、技术知识库、六级词表、额度缓存和财务日期。详见 [工作台使用说明](docs/workbench.md)。
- 财务核对区分已识别差额和未能完整核对的记录。修复跨月日期、行内代码和合计格式识别，已有日期的后补支出与新格式候选需要另行确认。网页不提供写账操作。

- **2026-11-26 20:20 · 定时同步链路 DNS 失败修复（代理不可用时的自愈）**：
  - **症状**：09:00/21:00 定时任务连续失败，`launchctl list` 显示 `com.insistgang.opshub` 上次退出码 1；日志中 1/5--4/5 各步均报 `nodename nor servname provided, or not known`（`socket.gaierror` → `urllib.error.URLError`），线上核验 37 项全部失败，财务账本快照长期停在 `as_of 2026-11-24`。
  - **根因**：本机 Clash Verge 以 **TUN 模式**接管流量（`utun5` 持有 `198.18.0.0/15`，`verge-mihomo` 以 root 运行），`finance.insistgang.top` / `ops.insistgang.top` 解析出的均为 **Fake-IP**（`198.18.0.134` / `198.18.0.133`），必须经 mihomo 转发才能真正到达。定时任务触发时若 mihomo 处于短暂不可用状态，直连 Fake-IP 即全部失败。已核实 DNS 解析本身在 shell 与 launchd 两种环境下均正常，故非解析配置问题，而是**代理瞬时不可用未被容错**。
  - **修复**：`scripts/ops_common.py` 新增统一出站入口 `fetch_bytes` / `fetch_text` / `fetch_json` / `fetch_with_status`——先按有界预算直连重试（`HTTP_RETRY_DELAYS = (0, 2, 5, 10)`，总等待 ≤ 17 秒），仍失败再逐个回退本地代理候选（`http://127.0.0.1:7897` 等，仅接受 http/https scheme），全部失败才抛最后一个异常以保留原始错误语义。`finance_publish.py`、`publish_aliyun.py`、`deploy_vita_sync.py` 三处 `urlopen` 统一改用该入口；账本取数额外增加**回退阿里云实体文件**（`ssh aliyun cat $LIVE_LINK`），避免一次网络抖动让整轮账本同步白跑。
  - **验证**：新增 `tests/test_http_resilience.py` 7 项回归（直连重试后成功、直连耗尽回退代理、全失败抛最后异常、`fetch_with_status` 保留状态码、JSON 解析、代理 scheme 过滤、重试预算有界）；165 项 Python 测试 + 173 项前端测试 + 4 项财务/桥接测试全部通过。故障注入实测：屏蔽直连后经代理兜底仍取到 `period=2026-11 / expenseTotal=3170.5`，直连可用时同样正常。实跑 `sync_all.py` 全链路成功，**线上核验 37/37 通过、服务一致性核对全部一致**，财务快照同步至 `as_of 2026-11-26`（已记录支出 3,170.50 元、确认收入 7,805.00 元、本月结余 4,634.50 元），与 Finance 看板一致。
  - **边界**：本次只增强客户端容错，**未改发布配置、鉴权、nginx 路由或脱敏映射**；`knowledge_source.py` 与 `tests/test_knowledge_projects.py` 的工作区改动非本次所为，未纳入提交。

- 2026-11-22 19:57，财务目录合并后更新 `docs/finance-access.md` 的看板源码位置为 `finance/app/`；知识库软链接与总台只读接入路径未变，本次未修改或发布总台程序。

- **2026-11-22 09:22 · 知识库目录重构后的知识库投影断链修复**：
  - **症状**：知识库于 11-22 凌晨重构（项目台账 `03-Projects` → `04-Resources/Archive/项目管理`，财务复盘 `06-Growth/Finance` → `03-Growth/Finance`）后，`scripts/knowledge_source.py` 仍指向旧路径，`data/knowledge.json` 的 `projects`/`finance` 变为 `null`；加上 `fcbe76c` 将 `warnings` 从公开产物剔除，公开站「知识库项目台账」与「月度财务复盘」静默消失。
  - **修复**：`knowledge_source.py` 新增归档结构解析（`项目索引/*.md` 条目 + `03-Projects.md` 的「当前主线」表格），旧结构 `03-Projects/` 与 `06-Growth/Finance/` 保留回退；归档结构无条目时自动回退旧结构；索引条目摘要改取首条要点；财务目录按 `03-Growth` → `06-Growth` 顺序探测。
  - **验证**：`projects` 恢复 12 条（8 条当前主线 + 4 条项目索引）、`finance` 恢复 2026-11 月度复盘，`warnings` 为空，公开产物无本地绝对路径泄露；新增 10 项回归测试（归档结构解析、结构优先级、旧结构回退、缺失总览告警、财务目录迁移）。
  - **发布**：修复提交 `cfb7e0b` 已推送 `origin/main`；`ops sync --all` 全链路成功，阿里云 `9074115` 已发布并通过线上核验 37/37，GitHub Pages 镜像与阿里云主站 `data/public/knowledge.json` 均恢复 `projects: 12 / finance: 2026-11`；账本 asOf 2026-11-21，无新数据无需发布。

## 最新线上验证

- 2026-11-22 09:52 · 阿里云主站 `https://ops.insistgang.top/data/public/knowledge.json`：`generated_at=2026-11-22T09:51:21+08:00`，`projects=12`（`04-Resources/Archive/项目管理`）、`finance=2026-11`、`warnings=[]`，线上核验 37/37 通过。
- 2026-11-22 09:52 · GitHub Pages 镜像 `https://insistgang.top/ops-hub/data/public/knowledge.json`：`generated_at=2026-11-22T09:51:21+08:00`，`projects=12`、`finance=2026-11`，与阿里云主站一致。
- 2026-11-22 09:52 · 财务账本 `https://finance.insistgang.top/data/financial_data.json`：`asOf=2026-11-21`，11 月流水已逐日去重，无需发布。

- **2026-11-18 · v2.0 全栈瘦身与模块化重构**：
  - **清理冗余与体积暴降**：清理 `.tmp/`（17 MB 历史调试残留）、`docs/superpowers/` 一次性计划、`PRD_REVIEW.md`、退役的 `weight_challenge` 死代码及 VitaFlow 12 个旧独立启动/迁移脚本与冗余 `.ttf` 字体；`vitaflow/build-html.mjs` 剥离 FA4/FA5 重复兼容段与 TTF 内联，`vitaflow/native-workspace.css` 从 **3.2 MB 降至 484 KB（-85%）**，`schedule-system-2.0.html` 从 **3.8 MB 降至 1.1 MB（-71%）**；VitaFlow 18 项测试统一收拢至 `vitaflow/tests/`。
  - **前后端同源模块化重构**：新增前端公共底座 `js/core.js` 与算力模块 `js/compute.js`，`js/app.js` 瘦身约 30% 并移除 `index.html` 内联事件；新增后端公共底座 `scripts/ops_common.py` 与 `scripts/cli_commands.py`，`ops` 入口收敛为纯声明式路由，前后端任务分流关键词由单测强制同源对齐。
  - **缺陷修复与运维自洁**：修复 `sanitize_public.py` 循环缩进误删 `collab_mode` 导致公开站协同流转表缺列的问题；为公开站知识库投影补齐 `fetch('data/public/knowledge.json?t=...', {cache:'no-store'})` 实时刷新；补齐求职看板六档筛选与活跃阶段自动置顶；修正页面过时文案；为 `publish_aliyun.py` 与 `finance_publish.py` 增加服务器 `/root` 备份与 `.finance-releases` 自动滚动淘汰。
- **2026-11-17 · Career-Copilot 单向数据流对齐**：明确 `collector.py::load_career_records()` 单向读取 `../Career-Copilot/data/applications.json` 的真源边界与本机托管策略，详见 [接入说明](docs/career-copilot-integration.md)。
- **2026-11-15 · 双语 README 与真实公开站截图**：重写中英双语入口 `README.md` / `README_EN.md`，补充今日工作台、三端算力与项目雷达三张公开站实测截图。
- **2026-11-10 · 公开脱敏投影扩展与阿里云双站同步**：按本人授权新增个人体重、知识库（今日计划/WIP/硬节点/项目台账/月度财务摘要）公开脱敏投影；接入 `publish_aliyun.py`、`finance_publish.py` 与 `sync_all.py` 四步定时发布管线，财务页支持页面内存态自动读取。
- **2026-11-08 · VitaFlow 云同步定型与日记待办投影**：退役旧本地 `my-schedule.json`，确立阿里云 `ops-vita-sync` + 本机回环桥接架构（见 [云同步说明](docs/aliyun-vita-sync.md)）；新增日记待办公开投影与按需单向导入。
- **2026-11-07 · 三大生活模块原生整合与四套视觉风格**：VitaFlow、体重、财务全部改为同文档单实例原生工作区（移除 iframe），统一接入 `build.mjs` 与 `?v=` 缓存版本守卫；新增经典/纸感/森林/海蓝四套风格与今日首页「重点 + 昨日未完成带入」。

## 最新全量验证基线

- 2026-11-22 09:22 · `node build.mjs --check`：VitaFlow 独立版、VitaFlow 原生、体重原生、财务原生四步构建与源码 100% 一致。
- 2026-11-22 09:22 · Python 测试套件：`122` 项单测全部通过（新增 10 项覆盖知识库归档结构解析与财务目录迁移）。
- 2026-11-22 09:22 · Node 与原生工作区测试：`173` 项前端/体重单测（含静态缓存版本守卫与前后端分流关键词同源校验）+ 财务原生套件 + 本机桥接安全套件 + VitaFlow `npm test` 全套通过。
- 2026-11-21 21:00 · `node build.mjs --check`：VitaFlow 独立版、VitaFlow 原生、体重原生、财务原生四步构建与源码 100% 一致。
- 2026-11-21 21:00 · Python 测试套件：`112` 项单测全部通过（覆盖探针、知识库解析、日记待办/精力/体重/状态脱敏阻断、财务同步与公共分流底座）。
- 2026-11-21 21:00 · Node 与原生工作区测试：`173` 项前端/体重单测（含静态缓存版本守卫与前后端分流关键词同源校验）+ 财务原生套件 + 本机桥接安全套件 + VitaFlow `npm test` 全套通过。
