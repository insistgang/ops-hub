#!/usr/bin/env python3
"""scripts/sync_all.py: 统一同步入口（定时任务与 ops sync 都走这里）。

顺序
----
1. 采集：探针 + 知识库投影 + 公开脱敏产物
2. GitOps：提交并推送 GitHub（GitHub Pages 由此刷新）
3. 阿里云：发布到独立 release 目录并切换 nginx（GitHub 推送不会自动更新它）
4. 财务：只读核验线上账本是否可读（不自动发布，避免覆盖 financial-dashboard Actions 发布版本）
5. 助手聊天记录：本机与阿里云 SQLite 聊天记录双向合并并保留原始时间戳
6. 同步服务：只读核对阿里云 ops-vita-sync 与仓库代码是否一致（不自动部署）

失败策略
--------
每一步独立执行。后一步失败只记 Warning，不回滚前面已完成的结果——
网络故障时本地文件照常更新，下次网络恢复自动同步，与 Git push 失败的处理一致。
"""

import subprocess
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
SCRIPTS = BASE_DIR / "scripts"
sys.path.insert(0, str(SCRIPTS))


def step(title, command):
    print(f"\n=== {title} ===")
    try:
        result = subprocess.run(command, cwd=str(BASE_DIR))
    except Exception as error:
        print(f"⚠️ {title} 执行异常: {error}")
        return False
    if result.returncode != 0:
        print(f"⚠️ {title} 未完全成功（退出码 {result.returncode}），后续步骤继续。")
        return False
    return True


def pull_remote_assistant_overrides():
    """在全量同步前，先拉取阿里云线上助手已确认应用的变更合并回本地，防止定时发布冲掉线上修改。"""
    import json
    import os
    host = os.environ.get("OPS_ALIYUN_HOST", "aliyun")
    local_file = BASE_DIR / "data" / "private" / "assistant_overrides.json"
    try:
        res = subprocess.run(
            ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=6", host,
             "cat /var/lib/ops-assistant/overrides.json 2>/dev/null || true"],
            capture_output=True, text=True, timeout=12,
        )
        if res.returncode != 0 or not res.stdout.strip():
            return
        remote = json.loads(res.stdout)
        if not isinstance(remote, dict) or not remote:
            return
        local_file.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        existing = json.loads(local_file.read_text(encoding="utf-8")) if local_file.is_file() else {}
        if not isinstance(existing, dict):
            existing = {}
        # 远端确认过的条目合并覆盖同键
        merged = dict(existing)
        for key in ("projects", "careers", "weights", "wips", "wip_removals", "project_status", "hard_nodes"):
            if remote.get(key):
                merged[key] = remote[key]
        for map_key in ("checks", "focus"):
            if isinstance(remote.get(map_key), dict):
                cur = dict(merged.get(map_key) or {})
                cur.update(remote[map_key])
                merged[map_key] = cur
        merged["updated_day"] = remote.get("updated_day") or existing.get("updated_day", "")
        local_file.write_text(json.dumps(merged, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.chmod(local_file, 0o600)
        print("📥 已合并阿里云线上助手变更至本机真源缓冲。")
    except Exception as exc:
        print(f"ℹ️ 跳过拉取线上助手变更（不影响同步）: {exc}")


def main():
    import collector
    from hub_server import record_result

    pull_remote_assistant_overrides()
    ok = True
    collected = step("1/6 采集 + GitOps 推送", [sys.executable, str(SCRIPTS / "collector.py"), "--push"])
    ok &= collected
    ok &= step("2/6 发布阿里云", [sys.executable, str(SCRIPTS / "publish_aliyun.py")])
    # 线上账本发布统一走私有仓 financial-dashboard 的 GitHub Actions；此处只读核验，不自动覆盖。
    finance_ok = step("3/6 账本线上只读核验（不自动发布）", [sys.executable, str(SCRIPTS / "finance_publish.py"), "--verify"])
    if not finance_ok:
        print("ℹ️ 账本线上只读核验未通过，仅记录告警并继续后续步骤；定时流水线不会自动改写线上账本。")
    print("ℹ️ 账本发布由私有仓 financial-dashboard 的 GitHub Actions 负责；此处不执行日记入账或姓名代号化发布。")
    chat_ok = step("4/6 助手聊天记录双向同步", [sys.executable, str(SCRIPTS / "sync_assistant_chats.py")])
    ok &= chat_ok
    try:
        record_result("ops", collected)
        record_result("finance", finance_ok)
    except OSError:
        print("运行记录未能保存在本机，继续核验。")
    step("5/6 线上核验", [sys.executable, str(SCRIPTS / "publish_aliyun.py"), "--verify"])
    # 只读核对：服务代码若与仓库分叉只告警，部署必须显式触发。
    step("6/6 同步服务一致性核对", [sys.executable, str(SCRIPTS / "deploy_vita_sync.py"), "--check"])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
