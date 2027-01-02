# 财务工作区访问

财务工作区沿用原财务站 `https://finance.insistgang.top` 的数据；Ops-Hub 只移植展示界面，不生成或托管账本。

## 当前状态（2026-12-31 实测）

**财务站当前受密码登录保护。** 2026-12-31 未带凭据实测：首页 `/`、`/data/financial_data.json` 与 `/api/data` 均返回 `401`。Nginx 服务端 `auth_request` 调用本机 `portal-auth` 服务（监听 `127.0.0.1:18796`，systemd 状态 `active`）验证会话 Cookie 或 Basic 凭据，登录接口有限流；GitHub Pages 未启用。2026-11-17 曾开启的匿名只读已不再生效。Ops-Hub 代码仓库为公开仓，财务看板仓库为私有仓。

财务看板的源码、构建与发布流程在独立私有项目 `~/Desktop/个人工具/finance/app`（私有远端 `insistgang/financial-dashboard`），财务材料在 `~/Desktop/个人工具/finance`（月度复盘、理财执行计划、订阅盘点），二者均于 2026-11-22 由知识库 `03-Growth/Finance/` 迁入；2026-12-31 实测知识库原路径软链接已不存在。`knowledge_source.py` 直接读财务项目真源（`OPS_FINANCE_DIR` 可覆盖），知识库与旧目录仅作回退。Ops-Hub 只消费发布产物，不回写财务材料。注意外层月度复盘会被 `finance/app/scripts/sync_from_kb.sh` 单向镜像进 `app/sources/reviews/` 并随私有仓进入 GitHub 私有仓库。

- 数据地址：`https://finance.insistgang.top/data/financial_data.json`
- 账本不进入 Ops-Hub 仓库、公开产物或浏览器持久化存储；不得写入银行卡号、身份证号、密码等凭据。
- 总台未经登录读取遇到 401/403 时应如实显示需要授权，不索取或保存密码。
- 鉴权开关由财务看板项目与站主决定，Ops-Hub 不擅自改动服务器配置；任何对外发布另设确认点。

## 账本写入与自动读取

- **登录后自动读取**：浏览器在已登录 `portal-auth` 会话下打开即自动读取账本；未登录收到 401/403 时提示需要授权、不索取密码。账本仍只在页面内存中保留。
- **单一自动发布来源（2026-12-31 起）**：线上账本由私有仓 `finance/app` 的 GitHub Actions（`Build & Deploy Financial Dashboard`）在 push `main` 且改动 `sources/**`、`config/**`、`src/**`、`scripts/**` 或 workflow 时自动构建发布（Pages 保持关闭）。该流水线以 `--keep-names` 口径生成数据（保留真实人名、遮蔽账户号码，缺少隐私配置 Secret 时中止），经 `site_release.py` 原子切换阿里云 release。2026-12-31 实测 push `4123d2c` 对应 Actions 运行 `success`，当前线上 JSON 为该 release 内普通文件。
- **Ops-Hub 定时流水线只做只读核验**：`scripts/sync_all.py` 第 3 步自 2026-12-31 起运行 `finance_publish.py --verify`，仅确认线上账本可读并记录结果，不同步日记入账、不做姓名代号化、不写服务器，也不把账本写入本地文件；核验失败只告警并记入运行记录，不阻断后续聊天同步。这样可避免 Mac 定时任务把 Actions 刚发布的 `--keep-names` 版本重新代号化覆盖。
- **旧的显式发布入口仍有代号化口径（勿随手运行）**：`finance_publish.py` 默认无参数路径（含显式执行 `ops finance`）仍会在 `_sync_and_publish` 中调用 `scrub_deep` 做第三方姓名代号化，并在有差异时直接发布覆盖线上。2026-12-31 实测对当时线上 `--keep-names` JSON 应用该代号化会产生 35 个字段差异，因此未经本人明确确认不要运行无参数 `finance_publish.py` 或 `ops finance`。`finance_publish.py --review` 仅输出候选预览（含金额，只能留在本机、不得上传）。

## 服务器边界

匿名 401 表示当前保护生效，但不能据此推断登录后 CORS 或各端凭据状态。Nginx 与 CORS 应以服务器实际配置和经过授权的验证为准；不要为了让总台读取而关闭认证或开放通配来源。

## 历史恢复方法（归档，不要直接执行）

以下仅保留 2026-11-07 恢复登录保护时使用的历史命令，不代表当前鉴权状态。未经站主确认，不得重跑或改动服务器。

```bash
ssh aliyun
sudo cp /etc/nginx/sites-available/finance.insistgang.top /root/finance.nginx.bak.$(date +%s)
# 注意：匹配前缀必须与服务器实际注释一致（当前为 `# public access:`）。
# 同一个模式同时覆盖两行，因为 `_user_file` 后缀会被原样保留。
# 该命令在服务器（GNU sed 4.8）实测通过，补丁后 `nginx -t` 通过。
# 提醒：`sed -i` 的两种写法不通用——服务器是 GNU sed 可用 `sed -i 's|...|...|'`，本机 macOS 是 BSD sed 需写成 `sed -i '' 's|...|...|'`。
sudo sed -i 's|^    # public access: auth_basic|    auth_basic|' \
  /etc/nginx/sites-available/finance.insistgang.top
sudo nginx -t && sudo systemctl reload nginx
curl -s -o /dev/null -w '%{http_code}\n' https://finance.insistgang.top/data/financial_data.json   # 期望 401
```

2026-11-17 曾授权匿名只读；截至 2026-12-31 实测已恢复密码保护，上述恢复命令仅为历史归档。如需调整权限，须先经主人独立确认并核对实际配置。

总台财务工作区默认尝试读取该接口；未经授权时会收到 401/403，页面应如实提示。不要在公开仓库或浏览器持久化存储中放置凭据。

## 维护与回滚

修改配置前在服务器仅 root 可读目录保留原文件并记录账本完整性校验；不输出密码或哈希内容。执行 `nginx -t` 成功后才重载，失败恢复备份，其他域名配置不变。
