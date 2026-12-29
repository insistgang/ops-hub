<!-- README_SYNC: source=working-tree; updated=2026-12-15 -->

<p align="center">
  简体中文 · <a href="./README_EN.md">English</a>
</p>

# OPS Hub 个人工作台

**[打开 OPS 总台](https://ops.insistgang.top/#today)**　[工具目录](https://ops.insistgang.top/#directory)　[运行日历](https://ops.insistgang.top/#runtime)　[GitHub Pages](https://insistgang.top/ops-hub/)　[本机使用说明](docs/workbench.md)

点「添加重点」即可在首页写下今天最重要的三件事，按回车保存。常用工具位于进度环下方。点「需留意」可集中核对来源，暂时不处理的事项可以放进「稍后」。这两组提醒与个人清单分开统计。

首页的[日记进度](docs/workbench.md#日记进度)每天按北京时间 10:00、15:00、20:00 和 24:00 更新。访客可以查看任务主题、进度和下一步。点「查看昨日记录」可回看前一天的情况。

在 [AI 额度](https://ops.insistgang.top/#quota)里可以直接查看每日消耗和订阅账单，按 `⌘ K` 或 `Ctrl K` 也能搜到这两个入口。技术知识库中的 GitHub 项目可打开对应分析或原始仓库。

首页显示今天的重点、日程、六级学习进度和所选财务期间。从词表或[财务流水](https://ops.insistgang.top/#finance/spend)加入日程，回到今天即可继续。点击[使用说明](docs/workbench.md)查看进度导入、提醒与隐私设置。点开提醒，可以核对来源和数据日期，再进入对应工具。按 `⌘ K` 或 `Ctrl K` 搜索，方向键选择，回车打开。

在[工具目录](https://ops.insistgang.top/#directory)选择「公开源码」可直接浏览 GitHub 仓库。输入关键词后，各分类会同步显示匹配数量。「仅本机」列出需要本地运行的工具和使用说明。

首页三圈进度分别对应今日清单、本期单词和习惯打卡。点击相应的数字直达该工作区。顶部「界面设置」可以[关闭动效](docs/workbench.md#首页圆环与动效)。

| 用途 | 直接进入 |
| --- | --- |
| 阅读与练习 | [六级英语](https://ops.insistgang.top/#reader/english)　[AI 资讯](https://ops.insistgang.top/#reader/news)　[技术知识库](https://ops.insistgang.top/#reader/knowledge) |
| 日常工具 | [AI 额度](https://ops.insistgang.top/#quota)　[个人财务](https://ops.insistgang.top/#finance)　[我的安排](https://ops.insistgang.top/#plans) |
| 模型探测 | [输入 Base URL 与 API Key，查询可用模型](https://ops.insistgang.top/model-probe/) |
| 项目与工作 | [项目动态](https://ops.insistgang.top/#projects)　[求职投递](https://ops.insistgang.top/#career)　[设备与算力](https://ops.insistgang.top/#compute) |
| 生活记录 | [日程与精力](https://ops.insistgang.top/#vitaflow)　[体重记录](https://ops.insistgang.top/#weight)　[习惯与秩序](https://ops.insistgang.top/#memory) |

![新版工作台公开模式，桌面视图](docs/screenshots/workbench.png)

## 这是什么

现有工作区继续使用各自的数据与操作入口。

- **🖥️ 三端算力拓扑**：MacBook Air（移动生产力）、Windows 4070S（常驻 CUDA 算力）、Jetson（端侧感知）的网络延迟与服务状态，由真实探针采集，离线自动降级。
- **🎯 求职投递管道**：公司、岗位、投递日期、状态与跟进备注，面试/笔试自动置顶。
- **项目动态**默认显示个人工具。本机版可按提交日期查看变更，论文、合作项目和考期单独查看。
- **📅 日程与精力（VitaFlow）**：日历待办、四账户精力、番茄钟、复盘，原生挂载在同一页面，支持私有云同步。
- **⚖️ 体重与 💰 财务**：体重趋势与多使用者记录；财务总览、资产、收支、复盘，账本只读、仅存页面内存。
- **🧠 今日与秩序**：每天最多 3 件重点、昨日未完成带入、每日四勾打卡，按北京时间分日。

![三端算力总台与任务分流](docs/screenshots/compute.png)

*三端算力总台：任务智能分流决策器，以及 Mac / Windows / Jetson 的专属分工矩阵。*

![多线项目雷达](docs/screenshots/projects.png)

*旧版项目视图。现有课题、合作与考试记录在「项目动态」的「课题与合作」中查看。*

## 为什么值得一看

| 差异 | 说明 |
| --- | --- |
| 🚫 零 Mock 铁律 | 所有展示数据都有真实来源；探针失败、快照缺失就如实提示，不编造数字。 |
| ⚡ 零构建单页 | 根目录 `index.html` + Tailwind CDN + Lucide，克隆即用、双击即看，GitHub Pages 秒级上线。 |
| 🛠️ CLI + 自动化 | `ops` 用纯 Python 3 标准库实现，配合 macOS `launchd` 早晚自动采集、脱敏、提交、发布。 |
| 🔐 隐私分级公开 | 私有真源不进 Git；公开站只展示本人明确选择公开的脱敏投影，解析失败宁可留白。 |

## 快速开始

```bash
git clone https://github.com/insistgang/ops-hub.git
cd ops-hub

# 使用 Python 3.10 或更新版本。服务仅监听 127.0.0.1。
./ops serve --port 3000
```

可直接打开 `index.html` 使用静态模式。个人数据源需要在本机用 `./ops serve` 启动，保留终端窗口。加 `--no-open` 可关闭自动打开浏览器。网页无需打包。

## CLI 命令行套件（`ops`）

```bash
ops status                      # Terminal summary: compute, career, projects, daily checks
ops dispatch "run YOLOv11"      # Task routing: which machine should take this job
ops sync --push                 # Full collection + sanitized snapshots + GitOps commit & push
ops career list                 # View current projection; add/update only if upstream is absent
ops check 动了                   # Daily check-in: 起了/动了/写了/关了
ops weight 99.5                 # Log weight; omit the value to view history
ops memory                      # Personal memory & order baseline
ops quota                       # AI quota snapshot and early-stop advice
ops publish                     # Publish public artifacts to Aliyun (GitOps pushes GitHub only)
ops finance                     # Sync diary expenses into the finance ledger and publish
ops sync-service status         # Check the Aliyun VitaFlow sync service against this repo
ops schedule install            # Install launchd auto-sync (09:00 / 21:00)
```

完整参数用 `ops <命令> --help` 查看。

## 目录与文档

```text
index.html          # 单页总台（Tab 切换，暗色默认 + 四套风格）
js/  css/           # 前端逻辑与样式（所有 innerHTML 注入过 esc() 转义）
ops                 # Python 3 标准库 CLI 入口
scripts/            # 探针、采集、脱敏、阿里云与账本发布、本机同步桥接
data/               # 本地真源 + public/ 脱敏产物（私有真源已 git-ignore）
vitaflow/           # 日程与精力工作区源码与同步服务
weight-tracker/     # 体重模块源码
finance/            # 财务原生界面与只读适配
tests/              # Python + Node 回归测试
docs/               # PRD、财务访问说明、云同步说明等
```

- 协作契约与模块边界：[AGENTS.md](./AGENTS.md)
- 产品与架构规格：[docs/PRD.md](./docs/PRD.md)
- Career-Copilot 项目概况、单向求职数据流与本机托管边界：[docs/career-copilot-integration.md](./docs/career-copilot-integration.md)
- 财务访问边界：[docs/finance-access.md](./docs/finance-access.md)
- VitaFlow 云同步：[docs/aliyun-vita-sync.md](./docs/aliyun-vita-sync.md)
- 当前进度与验证记录：[ROADMAP.md](./ROADMAP.md)

## 数据与隐私边界

- **公开即本人授权**：公开站展示的求职、项目、体重、日记精力等待办与摘要，均为本人明确选择公开的脱敏投影；同事与外部人物一律代号化，本机小组与他人数据不进入公开产物。
- **私有真源不出本机**：`data/private/`、私人日程与口令已 git-ignore；公开构建不嵌入私人快照。
- **知识库单向只读**：`~/Documents/knowledge` 是唯一写入口，本仓库只读投影，可用 `OPS_KNOWLEDGE_DIR` 覆盖路径。
- **财务不保存凭据**：账本只存页面内存，接口要求认证时如实提示，不索取密码；直接打开文件时可能受浏览器跨域限制，使用 `./ops serve` 可在本机读取同一份脱敏账本。

## 本地开发与验证

```bash
node build.mjs           # Rebuild native artifacts after editing VitaFlow/weight/finance sources
node build.mjs --check   # Verify artifacts match sources; required before committing

python3 -m unittest discover -s tests -p 'test_*.py'
node --test tests/*.cjs weight-tracker/tests/*.cjs
```

改动任何 js/css 后需同步提升 `index.html` 里的 `?v=` 版本号，`tests/test_asset_versions.cjs` 会拦截漏改。更多验证入口见 [AGENTS.md](./AGENTS.md)。

---

如果这个项目的思路对你有启发，可以点一个 [Star](https://github.com/insistgang/ops-hub/stargazers) 方便以后回来；问题和改进建议请直接提 [Issue](https://github.com/insistgang/ops-hub/issues)，也欢迎 [Watch](https://github.com/insistgang/ops-hub/watchers) 关注后续更新。

## 📄 License

[MIT](./LICENSE) © 2026 [Leo (insistgang)](https://github.com/insistgang)
