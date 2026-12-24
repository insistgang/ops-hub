#!/usr/bin/env python3
"""scripts/finance_publish.py: 把日记里的个人消费同步进财务账本并发布到服务器。

流程
----
读取线上账本 → 从知识库日记解析「当日个人实付支出合计」→ 合并进账本 →
同事与外部导师姓名代号化 → 上传到新的 release 目录 → 切换符号链接 → 线上核验。

口径
----
只加不改：日记里没写的日期不动账本；重复运行不产生重复记录。
应急借款按账本既有口径记入应收，不计消费。
账本文件不进仓库，只存在服务器上；本脚本不在本地留存账本副本。
"""

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE_DIR / "scripts"))

import finance_sync
import ops_common

LEDGER_URL = "https://finance.insistgang.top/data/financial_data.json"
SSH_HOST = os.environ.get("OPS_ALIYUN_HOST", "aliyun")
RELEASE_ROOT = "/var/www/.finance-releases"
LIVE_LINK = "/var/www/finance/data/financial_data.json"

REMOTE_SCRIPT = r"""#!/bin/bash
set -euo pipefail
SHA="$1"
DIR="$2"
LIVE="$3"
ROOT="$4"
if [ ! -e "$DIR" ]; then
  mkdir -p "$DIR/data"
  cp "/tmp/financial_data-$SHA.json" "$DIR/data/financial_data.json"
  chown -R root:root "$DIR"
fi
# 旧目标留档（只保留最近 5 份回滚备份）
if [ -e "$LIVE" ]; then
  cp -a "$LIVE" "/root/financial_data.json.before-$SHA.bak" 2>/dev/null || true
fi
ln -sfn "$DIR/data/financial_data.json" "$LIVE"
LIVE_TARGET=$(readlink -f "$LIVE")
echo "LINK $LIVE_TARGET"

ls -1t /root/financial_data.json.before-*.bak 2>/dev/null | tail -n +6 | xargs -r rm -f
if [ -d "$ROOT" ]; then
  LIVE_REL_DIR=$(dirname "$(dirname "$LIVE_TARGET")")
  SITE_ROOT=$(dirname "$(dirname "$LIVE")")
  SITE_REL_DIR=$(readlink -f "$SITE_ROOT" 2>/dev/null || true)
  ls -1dt "$ROOT"/release-* 2>/dev/null | tail -n +11 | while read -r old; do
    [ "$old" = "$LIVE_REL_DIR" ] && continue
    [ "$old" = "$SITE_REL_DIR" ] && continue
    [ "$old" = "$DIR" ] && continue
    rm -rf "$old"
    echo "PRUNED_FINANCE $(basename "$old")"
  done
fi
rm -f "/tmp/financial_data-$SHA.json"
"""


def scrub_deep(node, aliases):
    """把账本里出现的第三方姓名统一代号化。"""
    if isinstance(node, dict):
        return {key: scrub_deep(value, aliases) for key, value in node.items()}
    if isinstance(node, list):
        return [scrub_deep(item, aliases) for item in node]
    if isinstance(node, str):
        return finance_sync.scrub(node, aliases)
    return node


def fetch_ledger():
    try:
        return ops_common.fetch_json(LEDGER_URL, timeout=30)
    except urllib.error.HTTPError as error:
        if error.code in (401, 403):
            cmd = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", SSH_HOST, f"cat {LIVE_LINK}"]
            proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=30)
            if proc.returncode == 0:
                return json.loads(proc.stdout)
        raise
    except Exception:
        # 网络不可达（代理抖动、Fake-IP 未转发）时回退到阿里云上的账本实体文件，
        # 避免一次网络抖动让整轮账本同步白跑。
        cmd = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", SSH_HOST, f"cat {LIVE_LINK}"]
        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=30)
        if proc.returncode == 0 and proc.stdout.strip():
            return json.loads(proc.stdout)
        raise


def sync_from_diary(ledger, knowledge_dir=None):
    """保留已授权的旧格式新日期自动同步；新公式与后补逐笔只提示人工核对。"""
    _, year, month = finance_sync.ledger_period(ledger)
    finance_sync._ledger_rows(ledger)
    records = finance_sync.diary_records(ledger, knowledge_dir)
    aliases = None
    applied = []
    changed = False
    for stamp, parsed in records:
        difference = finance_sync.day_difference(ledger, parsed, year, month)
        if parsed.get("error"):
            print(f"⚠️ {stamp}：{parsed['error']}")
            continue
        existing = any(row["day"] == parsed["day"] for row in ledger["transactions"]["daily"])
        if existing or parsed.get("requiresReview"):
            if difference["candidates"]:
                print(f"ℹ️ {stamp}：{difference['reason']}，{len(difference['candidates'])} 笔须人工确认，未写入")
            elif difference["pending"]:
                print(f"⚠️ {stamp}：{difference['reason']}，未写入")
            continue
        if not difference["candidates"]:
            print(f"⚠️ {stamp}：需人工核对，未写入")
            continue
        if aliases is None:
            aliases = finance_sync.load_aliases()
        did_change, message = finance_sync.apply_day(ledger, parsed, aliases, year, month)
        if did_change:
            changed = True
            applied.append(message)
            print(f"✅ {message}")
        else:
            print(f"ℹ️  {message}")
    return applied, changed


def dashboard_review(ledger, knowledge_dir=None):
    """纯只读的首页投影：仅日期、笔数与固定原因；不取线上账本或读取姓名映射。"""
    plan = finance_sync.review_from_diary(ledger, knowledge_dir)
    return {"asOf": plan["asOf"], "missingCount": len(plan["candidates"]), "days": plan["days"],
            "pendingDates": plan["pendingDates"]}


def publish(ledger, dry_run=False):
    content = json.dumps(ledger, ensure_ascii=False, indent=2) + "\n"
    digest = hashlib.sha256(content.encode("utf-8")).hexdigest()[:32]
    sha = digest[:12]
    if dry_run:
        print(f"（dry-run）将发布 release-{digest}，asOf={ledger.get('asOf')} "
              f"total={ledger.get('transactions', {}).get('total')}")
        return True

    local = Path("/tmp") / f"financial_data-{sha}.json"
    local.write_text(content, encoding="utf-8")
    upload = subprocess.run(["scp", "-q", str(local), f"{SSH_HOST}:/tmp/"],
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=300)
    if upload.returncode != 0:
        print(f"⚠️ 账本上传失败（服务器仍用旧快照）: {upload.stderr.strip()}")
        return False
    result = subprocess.run(
        ["ssh", "-o", "BatchMode=yes", SSH_HOST, "bash", "-s", "--", sha,
         f"{RELEASE_ROOT}/release-{digest}", LIVE_LINK, RELEASE_ROOT],
        input=REMOTE_SCRIPT, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, timeout=300)
    if result.returncode != 0:
        print(f"⚠️ 账本发布失败: {result.stderr.strip()[:400]}")
        return False
    print(result.stdout.strip())
    print(f"✅ 账本已发布 release-{digest}")
    local.unlink(missing_ok=True)
    return True


def verify():
    ledger = fetch_ledger()
    transactions = ledger.get("transactions", {})
    print(f"  asOf={ledger.get('asOf')}  total={transactions.get('total')}  "
          f"count={transactions.get('count')}  maxDay={transactions.get('maxDay')}")
    receivables = ledger.get("receivables") or []
    print(f"  应收条数={len(receivables)}  应收合计="
          f"{ledger.get('summary', {}).get('receivablesTotal')}")
    return True


def main(argv=None):
    parser = argparse.ArgumentParser(description="把日记消费同步进财务账本并发布")
    parser.add_argument("--dry-run", action="store_true", help="只本地同步不发布")
    parser.add_argument("--verify", action="store_true", help="只做线上核验")
    parser.add_argument("--knowledge-dir", help="知识库根目录，默认 ~/Documents/knowledge")
    parser.add_argument("--ledger", help="隔离预演使用的本地账本；提供时默认不联网或发布")
    parser.add_argument("--review", action="store_true", help="只输出候选预览，不改账本或发布")
    parser.add_argument("--review-out", help="把只读候选预览写至指定文件")
    parser.add_argument("--apply-review", help="人工确认书 JSON：version=1、ledgerDigest、approved 指纹列表")
    parser.add_argument("--out", help="人工确认或本地同步后的账本输出路径")
    parser.add_argument("--publish-reviewed", action="store_true", help="显式发布本次人工确认部分；发布前核对线上账本")
    args = parser.parse_args(argv)

    if args.verify and any((args.ledger, args.review, args.review_out, args.apply_review, args.out, args.publish_reviewed)):
        parser.error("--verify 不能与隔离预览、应用或本地文件参数混用")
    if args.publish_reviewed and not args.apply_review:
        parser.error("--publish-reviewed 必须与 --apply-review 同时使用")
    if args.review and args.apply_review:
        parser.error("预览与应用确认书须分两次执行")
    if args.review_out and not args.review:
        parser.error("--review-out 须与 --review 同时使用")
    if args.apply_review and (not args.ledger or (not args.out and not args.dry_run and not args.publish_reviewed)):
        parser.error("应用确认书须提供 --ledger 和 --out（或 --dry-run / --publish-reviewed）")
    if args.ledger and not args.review and not args.apply_review and not args.out and not args.dry_run:
        parser.error("本地同步须提供 --out 或 --dry-run")
    if args.verify:
        return 0 if verify() else 1

    try:
        ledger = json.loads(Path(args.ledger).read_text(encoding="utf-8")) if args.ledger else fetch_ledger()
        if args.review:
            plan = finance_sync.review_from_diary(ledger, args.knowledge_dir)
            content = json.dumps(plan, ensure_ascii=False, indent=2) + "\n"
            if args.review_out:
                Path(args.review_out).write_text(content, encoding="utf-8")
                print("✅ 已写出隔离预览；尚未确认、应用或发布任何候选。")
            else:
                print(content, end="")
            return 0
        if args.apply_review:
            approval = json.loads(Path(args.apply_review).read_text(encoding="utf-8"))
            updated, applied = finance_sync.apply_review(ledger, approval, args.knowledge_dir)
            if args.publish_reviewed and not args.dry_run:
                current = fetch_ledger()
                if finance_sync.ledger_digest(current) != finance_sync.ledger_digest(ledger):
                    raise ValueError("线上账本已变化，拒绝覆盖；请重新预览并人工核对")
                if not publish(updated):
                    return 1
            if args.out and not args.dry_run:
                Path(args.out).write_text(json.dumps(updated, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            print(f"✅ 已核对 {len(approval['approved'])} 笔、{len(applied)} 天" + ("（dry-run，未写入或发布）" if args.dry_run else ""))
            return 0
        return _sync_and_publish(ledger, args)
    except (ValueError, OSError) as error:
        # 不输出 JSONDecodeError 文本、原始路径或来源片段。
        message = str(error) if type(error) is ValueError else "账本或确认文件读取失败，尚未完成核对"
        print(f"⚠️ {message}")
        return 1


def _sync_and_publish(ledger, args):
    finance_sync.ledger_period(ledger)
    finance_sync._ledger_rows(ledger)
    print(f"📖 已读取线上账本：asOf={ledger.get('asOf')} "
          f"total={ledger.get('transactions', {}).get('total')}")
    before = json.dumps(ledger, ensure_ascii=False, sort_keys=True)
    applied, changed = sync_from_diary(ledger, args.knowledge_dir)

    # 姓名代号化本身也是内容变更：即使没有新日记，脱敏结果不同也要发布
    aliases = finance_sync.load_aliases()
    ledger = scrub_deep(ledger, aliases)
    after = json.dumps(ledger, ensure_ascii=False, sort_keys=True)
    changed = changed or before != after

    review = dashboard_review(ledger, args.knowledge_dir)
    if review["missingCount"] or review["pendingDates"]:
        print(f"ℹ️  仍有 {review['missingCount']} 笔候选、{len(review['pendingDates'])} 天待人工核对；未自动写入这些记录。")

    if not changed:
        if not review["missingCount"] and not review["pendingDates"]:
            print("ℹ️  已识别的明确支出均有对应记录，无需发布。")
        return 0

    if args.ledger:
        if args.out and not args.dry_run:
            Path(args.out).write_text(json.dumps(ledger, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print("ℹ️ 本地隔离同步完成，未发布。")
        return 0
    return 0 if publish(ledger, args.dry_run) else 1


if __name__ == "__main__":
    sys.exit(main())
