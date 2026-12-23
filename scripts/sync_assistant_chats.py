#!/usr/bin/env python3
"""Bidirectionally merge local and Aliyun assistant SQLite chat databases over SSH."""
from __future__ import annotations

import argparse
import json
import os
import shlex
import subprocess
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
SCRIPTS = BASE_DIR / 'scripts'
sys.path.insert(0, str(SCRIPTS))

from assistant_history import ChatStore

DEFAULT_LOCAL_DB = BASE_DIR / 'data' / 'private' / 'assistant' / 'chats.db'
DEFAULT_REMOTE_DB = '/var/lib/ops-assistant/chat_history.db'

REMOTE_CODE = r'''
import json, sys
sys.path.insert(0, '/opt/ops-assistant')
from assistant_history import ChatStore

store = ChatStore(sys.argv[1])
snapshot = json.load(sys.stdin)
store.backup()
stats = store.merge_snapshot(snapshot)
print(json.dumps({'stats': stats, 'snapshot': store.export_all()}, ensure_ascii=False))
'''


def ssh_remote_runner(host, remote_db):
    def run(snapshot):
        command = shlex.join([
            'runuser', '-u', 'ops-assistant', '--', 'python3', '-B', '-c', REMOTE_CODE, remote_db,
        ])
        result = subprocess.run(
            ['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', host, command],
            input=json.dumps(snapshot, ensure_ascii=False), capture_output=True, text=True, timeout=120,
        )
        if result.returncode != 0:
            detail = result.stderr.strip().splitlines()[-1:] or result.stdout.strip().splitlines()[-1:]
            raise RuntimeError('服务器聊天记录数据库不可达：' + (detail[0][:200] if detail else 'SSH 失败'))
        try:
            data = json.loads(result.stdout)
            if not isinstance(data.get('snapshot'), dict) or not isinstance(data.get('stats'), dict):
                raise ValueError
            return data
        except (ValueError, TypeError):
            raise RuntimeError('服务器返回了无效的同步结果') from None
    return run


def sync_chat_databases(local_db=DEFAULT_LOCAL_DB, host=None, remote_db=DEFAULT_REMOTE_DB, runner=None):
    host = host or os.environ.get('OPS_ALIYUN_HOST', 'aliyun')
    local = ChatStore(local_db)
    local.backup()
    remote_run = runner or ssh_remote_runner(host, remote_db)
    response = remote_run(local.export_all())
    local_stats = local.merge_snapshot(response['snapshot'])
    snapshot = local.export_all()
    return {
        'ok': True,
        'local_stats': local_stats,
        'remote_stats': response['stats'],
        'conversations': sum(1 for c in snapshot['conversations'] if not c['deleted']),
        'messages': len(snapshot['messages']),
        'local_db': str(local_db),
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description='本机与阿里云助手 SQLite 聊天记录双向同步（保留原始时间戳）')
    parser.add_argument('--host', default=None, help='SSH 主机别名（默认 OPS_ALIYUN_HOST 或 aliyun）')
    parser.add_argument('--local-db', default=str(DEFAULT_LOCAL_DB), help='本机 SQLite 路径')
    parser.add_argument('--remote-db', default=DEFAULT_REMOTE_DB, help='服务器 SQLite 路径')
    args = parser.parse_args(argv)
    try:
        result = sync_chat_databases(args.local_db, args.host, args.remote_db)
    except Exception as exc:
        print(json.dumps({'ok': False, 'error': str(exc)}, ensure_ascii=False))
        return 1
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    sys.exit(main())
