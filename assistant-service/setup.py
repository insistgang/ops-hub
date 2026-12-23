#!/usr/bin/python3 -B
"""Owner-only provisioning from an interactive SSH terminal, never an HTTP endpoint."""
import argparse
import getpass
import os
from pathlib import Path
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
import warnings

from assistant_server import write_private

ENV = Path('/etc/ops-assistant/env')
VHOST = Path('/etc/nginx/sites-available/ops.insistgang.top')
UNIT = 'ops-assistant'
DEFAULT_BASE_URL = 'https://api.openai.com/v1'
ENV_KEYS = ('OPENAI_API_KEY', 'OPENAI_BASE_URL', 'KIMI_API_KEY', 'KIMI_BASE_URL',
            'MINIMAX_API_KEY', 'MINIMAX_BASE_URL', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY',
            'https_proxy', 'http_proxy', 'no_proxy')


def release(config):
    matches = re.findall(r'^\s*root\s+(/var/www/ops-hub-releases/[a-f0-9]{7,40});\s*$', config, re.M)
    if len(matches) != 1:
        raise ValueError('无法确认已发布的 OPS 版本')
    return Path(matches[0]) / 'data/public'


def read_env():
    """Read the small service env file; never log values."""
    values = {}
    try:
        for line in ENV.read_text(encoding='utf-8').splitlines():
            line = line.strip()
            if not line or line.startswith('#') or '=' not in line:
                continue
            key, value = line.split('=', 1)
            key = key.strip()
            if key in ENV_KEYS:
                values[key] = value.strip()
    except OSError:
        pass
    return values


def env_with_key(existing, key):
    """Keep proxy and other unrelated lines when saving a new API key."""
    kept = [line for line in existing.splitlines()
            if line.strip() and not line.startswith('OPENAI_API_KEY=')]
    return '\n'.join(kept + ['OPENAI_API_KEY=' + key]) + '\n'


def proxy_url():
    values = read_env()
    raw = values.get('HTTPS_PROXY') or values.get('https_proxy') or ''
    if not raw:
        return None
    parts = urllib.parse.urlsplit(raw)
    if parts.scheme != 'http' or parts.hostname not in ('127.0.0.1', 'localhost', '::1') or not parts.port:
        return None
    return raw


def api_base(values=None):
    data = values if values is not None else read_env()
    raw = (data.get('OPENAI_BASE_URL') or '').strip().rstrip('/')
    if not raw:
        return DEFAULT_BASE_URL
    parts = urllib.parse.urlsplit(raw)
    if parts.scheme != 'https' or not parts.hostname:
        return None
    return raw


def reachable():
    values = read_env()
    explicit_proxy = values.get('HTTPS_PROXY') or values.get('https_proxy')
    proxy = proxy_url()
    if explicit_proxy and not proxy:
        return False
    base = api_base(values)
    if not base:
        return False
    handlers = [urllib.request.ProxyHandler({'http': proxy, 'https': proxy})] if proxy else []
    try:
        opener = urllib.request.build_opener(*handlers)
        response = opener.open(base + '/models', timeout=10)
        try:
            return response.status in (200, 401)
        finally:
            response.close()
    except urllib.error.HTTPError as error:
        code = error.code
        error.close()
        return code in (200, 401)
    except (OSError, ValueError, urllib.error.URLError):
        return False


def run_as_owner(action, **env):
    # No secrets in argv, shell configuration or command history.
    current = read_env()
    passthrough = {k: current[k] for k in ENV_KEYS
                   if ('PROXY' in k.upper() or k == 'OPENAI_BASE_URL') and k in current}
    rc = subprocess.run(['/usr/bin/python3', '-B', '/opt/ops-assistant/assistant_server.py', action],
                        user=UNIT, group=UNIT, extra_groups=[],
                        env={'LANG': 'C.UTF-8', 'PATH': '/usr/bin:/bin', **passthrough, **env}).returncode
    if rc:
        raise SystemExit(rc)


def connect(refresh=False):
    if not reachable():
        raise SystemExit('无法连接 OpenAI（直连或本地代理）。未更改密钥或索引，请检查节点后运行 setup --connect。')
    current = read_env()
    if refresh:
        key = current.get('OPENAI_API_KEY', '')
    else:
        key = getpass.getpass('输入 OpenAI API Key（不回显，会将已公开的工作台片段发送给 OpenAI 建索引）：').strip()
    if not re.fullmatch(r'[A-Za-z0-9_.-]{20,512}', key):
        raise SystemExit('密钥缺失或格式错误，未写入。')
    directory = release(VHOST.read_text(encoding='utf-8'))
    run_as_owner('--build-index', OPENAI_API_KEY=key, OPS_ASSISTANT_PUBLIC_DATA=str(directory))
    if not refresh:
        existing = ENV.read_text(encoding='utf-8') if ENV.exists() else ''
        write_private(ENV, env_with_key(existing, key))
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
