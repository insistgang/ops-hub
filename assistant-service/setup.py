#!/usr/bin/python3 -B
"""Owner-only provisioning from an interactive SSH terminal, never an HTTP endpoint."""
import argparse
import getpass
import http.client
import os
from pathlib import Path
import re
import subprocess
import sys
import warnings

from assistant_server import write_private

ENV = Path('/etc/ops-assistant/env')
VHOST = Path('/etc/nginx/sites-available/ops.insistgang.top')
UNIT = 'ops-assistant'


def release(config):
    matches = re.findall(r'^\s*root\s+(/var/www/ops-hub-releases/[a-f0-9]{7,40});\s*$', config, re.M)
    if len(matches) != 1:
        raise ValueError('无法确认已发布的 OPS 版本')
    return Path(matches[0]) / 'data/public'


def reachable():
    connection = http.client.HTTPSConnection('api.openai.com', timeout=8)
    try:
        connection.request('GET', '/v1/models')
        return connection.getresponse().status in (200, 401)
    except (OSError, http.client.HTTPException):
        return False
    finally:
        connection.close()


def run_as_owner(action, **env):
    # No secrets in argv, shell configuration or command history.
    rc = subprocess.run(['/usr/bin/python3', '-B', '/opt/ops-assistant/assistant_server.py', action],
                        user=UNIT, group=UNIT, extra_groups=[],
                        env={'LANG': 'C.UTF-8', 'PATH': '/usr/bin:/bin', **env}).returncode
    if rc:
        raise SystemExit(rc)


def connect(refresh=False):
    if not reachable():
        raise SystemExit('服务器暂时无法直连 OpenAI。未更改密钥或索引，网络恢复后请运行 setup --connect。')
    if refresh:
        line = ENV.read_text(encoding='utf-8').strip() if ENV.exists() else ''
        key = line.removeprefix('OPENAI_API_KEY=') if line.startswith('OPENAI_API_KEY=') else ''
    else:
        key = getpass.getpass('输入 OpenAI API Key（不回显，会将已公开的工作台片段发送给 OpenAI 建索引）：').strip()
    if not re.fullmatch(r'[A-Za-z0-9_.-]{20,512}', key):
        raise SystemExit('密钥缺失或格式错误，未写入。')
    directory = release(VHOST.read_text(encoding='utf-8'))
    run_as_owner('--build-index', OPENAI_API_KEY=key, OPS_ASSISTANT_PUBLIC_DATA=str(directory))
    if not refresh:
        write_private(ENV, 'OPENAI_API_KEY=' + key + '\n')
        subprocess.run(['systemctl', 'restart', UNIT], check=True)
        print('模型配置已更新，请重新登录。')


def main():
    parser = argparse.ArgumentParser(description='设置 OPS 助手。默认先设置密码，再配置模型。')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--password', action='store_true', help='仅设置或更换密码，旧会话立即失效')
    mode.add_argument('--connect', action='store_true', help='仅连接 OpenAI、配置密钥和构建公开索引')
    mode.add_argument('--refresh', action='store_true', help='用现有密钥手动更新公开索引')
    args = parser.parse_args()
    if os.geteuid() or not sys.stdin.isatty():
        parser.error('请通过 ssh -t 登录服务器后操作')
    warnings.simplefilter('error', getpass.GetPassWarning)
    if not args.connect and not args.refresh:
        run_as_owner('--set-password')
        subprocess.run(['systemctl', 'restart', UNIT], check=True)
        print('登录密码已更新，旧会话已失效。')
    if not args.password:
        connect(args.refresh)


if __name__ == '__main__':
    main()
