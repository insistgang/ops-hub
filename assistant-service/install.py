"""First installation from the OPS service archive and publish_aliyun's checked public tar.

On the target host: python3 assistant-service/install.py <short git revision>.
No SSH credentials, secrets or local data are included in either archive.
"""
import http.client
import json
import os
from pathlib import Path
import pwd
import re
import shutil
import socket
import ssl
import subprocess
import sys
import time

SOURCE = Path(__file__).resolve().parent
HOST = 'ops.insistgang.top'
SITE = Path('/etc/nginx/sites-available') / HOST
APP = Path('/opt/ops-assistant')
CONFIG = Path('/etc/ops-assistant')
DATA = Path('/var/lib/ops-assistant')
UNIT = Path('/etc/systemd/system/ops-assistant.service')
ROUTES = Path('/etc/nginx/snippets/ops-assistant.conf')
LIMIT = Path('/etc/nginx/conf.d/ops-assistant-limit.conf')
USER = 'ops-assistant'


def vhost(old, sha):
    if not re.fullmatch('[a-f0-9]{7,40}', sha) or 'ops-assistant' in old or '/api/assistant/' in old:
        raise ValueError('Unexpected revision or existing assistant route')
    roots = re.findall(r'root /var/www/ops-hub-releases/[a-f0-9]{7,40};', old)
    anchor = '    include /etc/nginx/snippets/model-probe.conf;'
    if len(roots) != 1 or old.count(anchor) != 1:
        raise ValueError('Unexpected OPS vhost')
    block = old.split(anchor)[0].rsplit('server {', 1)[-1]
    if not all(s in block for s in ('listen 443 ssl;', 'server_name ' + HOST + ';', roots[0])):
        raise ValueError('Cannot identify unique OPS TLS server')
    return old.replace(roots[0], f'root /var/www/ops-hub-releases/{sha};').replace(
        anchor, f'    include {ROUTES};\n' + anchor)


def run(*cmd, **options):
    subprocess.run(cmd, check=True, timeout=50, **options)


def local_api_ready():
    for _ in range(30):
        conn = http.client.HTTPConnection('127.0.0.1', 18788, timeout=2)
        try:
            conn.request('GET', '/api/assistant/health')
            response = conn.getresponse()
            if response.status == 200 and json.loads(response.read()) == {
                    'ok': True, 'configured': False, 'indexReady': False}:
                return
        except (OSError, http.client.HTTPException):
            pass
        finally:
            conn.close()
        time.sleep(0.2)
    raise RuntimeError('Assistant did not start locked')


def check_live(release):
    # Use the local TLS listener with normal certificate verification and the real SNI.
    for path, expected in (('/login.html', 200), ('/', 200), ('/api/assistant/session', 200),
                           ('/api/assistant/chat', 401), ('/api/assistant/rag', 401)):
        conn = http.client.HTTPSConnection(HOST, timeout=6)
        try:
            raw = socket.create_connection(('127.0.0.1', 443), timeout=5)
            conn.sock = ssl.create_default_context().wrap_socket(raw, server_hostname=HOST)
            body = '{}' if expected == 401 else None
            conn.request('POST' if body else 'GET', path, body, {'X-Ops-Workbench': '1',
                         'Origin': 'https://' + HOST, 'Content-Type': 'application/json'})
            res = conn.getresponse()
            payload = res.read()
            if res.status != expected:
                raise RuntimeError(f'Unexpected status for {path}: {res.status}')
            if path.endswith('/session'):
                data = json.loads(payload)
                if data.get('authenticated') is not False or data.get('configured') is not False:
                    raise RuntimeError('Unexpected authenticated state')
            elif expected == 200 and payload != (release / (path[1:] or 'index.html')).read_bytes():
                raise RuntimeError('Unexpected static release')
            print(path, res.status)
        finally:
            conn.close()


def install(sha):
    old = SITE.read_text(encoding='utf-8')
    new = vhost(old, sha)
    release = Path('/var/www/ops-hub-releases') / sha
    for item in (APP, CONFIG, DATA, UNIT, ROUTES, LIMIT, release):
        if os.path.lexists(item):
            raise RuntimeError(f'Refusing to replace {item}')
    if os.geteuid() or SITE.is_symlink() or not SITE.samefile('/etc/nginx/sites-enabled/' + HOST):
        raise RuntimeError('Check account and canonical site file')
    try:
        pwd.getpwnam(USER)
    except KeyError:
        pass
    else:
        raise RuntimeError('Refusing to reuse an existing account')
    run('nginx', '-t')
    run('systemd-analyze', 'verify', SOURCE / UNIT.name)
    with socket.socket() as s:
        s.bind(('127.0.0.1', 18788))
    stage = SOURCE.parent
    public = stage / 'public'
    public.mkdir()
    run('tar', '-xf', stage / f'ops-hub-{sha}-public.tar', '-C', public)
    run('md5sum', '--quiet', '-c', stage / f'ops-checksums-{sha}.txt', cwd=public)
    if (not (public / 'login.html').is_file() or not (public / 'index.html').is_file()
            or any(p.is_symlink() for p in public.rglob('*'))
            or {p.name for p in (public / 'data').iterdir()} != {'public'}
            or any((public / name).exists() for name in ('scripts', 'assistant-service', '.git'))):
        raise RuntimeError('Refusing unexpected public archive')
    backup = Path('/root') / f'ops-assistant-before-{sha}-{time.time_ns()}.conf'
    shutil.copy2(SITE, backup)
    created = []
    account = switched = False
    try:
        shutil.copytree(public, release)
        created.append(release)
        run('useradd', '--system', '--user-group', '--home-dir', str(DATA), '--no-create-home',
            '--shell', '/usr/sbin/nologin', USER)
        account = True
        for folder, mode in ((APP, 0o755), (CONFIG, 0o700), (DATA, 0o700)):
            folder.mkdir(mode=mode)
            created.append(folder)
        shutil.chown(DATA, USER, USER)
        for filename in ('assistant_server.py', 'assistant_models.py', 'assistant_history.py',
                         'assistant_index.py', 'assistant_workbench.py'):
            run('install', '-m', '0644', stage / 'scripts' / filename, APP / filename)
        run('install', '-m', '0755', SOURCE / 'setup.py', APP / 'setup')
        for name, path in ((UNIT.name, UNIT), ('ops-assistant.nginx', ROUTES), (LIMIT.name, LIMIT)):
            run('install', '-m', '0644', SOURCE / name, path)
            created.append(path)
        run('systemctl', 'daemon-reload')
        run('systemctl', 'enable', '--now', UNIT.name)
        local_api_ready()
        if SITE.read_text(encoding='utf-8') != old:
            raise RuntimeError('Concurrent nginx edit')
        switched = True
        SITE.write_text(new, encoding='utf-8')
        run('nginx', '-t')
        run('systemctl', 'reload', 'nginx')
        time.sleep(1)
        check_live(release)
        print('OPS active:', sha, 'backup:', backup)
    except BaseException:
        if switched:
            shutil.copy2(backup, SITE)
        if UNIT in created:
            subprocess.run(['systemctl', 'disable', '--now', UNIT.name], check=False)
        for path in reversed(created):
            if path.is_dir():
                if path in (DATA, CONFIG):
                    path.rmdir()  # Never remove credentials or nonempty state on rollback.
                else:
                    shutil.rmtree(path)
            else:
                path.unlink(missing_ok=True)
        if account:
            run('userdel', USER)
        run('systemctl', 'daemon-reload')
        run('nginx', '-t')
        if switched:
            run('systemctl', 'reload', 'nginx')
        raise


if __name__ == '__main__':
    install(sys.argv[1])
