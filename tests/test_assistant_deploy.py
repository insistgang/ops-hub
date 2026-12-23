"""Verify only public assets make it into the site and the existing nginx vhost is preserved."""
import importlib.util
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import publish_aliyun


class AssistantShipTests(unittest.TestCase):
    def test_static_allowlist(self):
        installer_source = (ROOT / 'assistant-service/install.py').read_text()
        self.assertIn('assistant_models.py', installer_source)
        self.assertTrue((ROOT / 'scripts/assistant_models.py').is_file())
        files = publish_aliyun.PUBLIC_PATHS
        self.assertIn('login.html', files)
        for name in ('scripts', 'data', 'data/private', 'assistant-service'):
            self.assertNotIn(name, files)
        for name in ('login.html', 'css/assistant-login.css', 'js/assistant-login.js'):
            self.assertTrue((ROOT / name).is_file())

    def test_config_change_is_narrow_and_rejects_unexpected_baselines(self):
        spec = importlib.util.spec_from_file_location('installer', ROOT / 'assistant-service/install.py')
        installer = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(installer)
        prefix = 'server { listen 80; }\nserver {\n    listen 443 ssl;\n    server_name ops.insistgang.top;\n'
        old_root = '    root /var/www/ops-hub-releases/1234567;\n'
        suffix = '    include /etc/nginx/snippets/model-probe.conf;  # model-probe managed\n}\n'
        old = prefix + old_root + suffix
        new = installer.vhost(old, 'abc1234')
        self.assertEqual(new, prefix + old_root.replace('1234567', 'abc1234') +
                         '    include /etc/nginx/snippets/ops-assistant.conf;\n' + suffix)
        for bad in (old + old, suffix, old.replace('listen 443 ssl;', 'listen 80;'), new):
            with self.assertRaises(ValueError):
                installer.vhost(bad, 'abc1234')
        with self.assertRaises(ValueError):
            installer.vhost(old, '../invalid')

    def test_setup_stops_before_secret_entry_on_network_failure(self):
        from unittest.mock import patch
        spec = importlib.util.spec_from_file_location('setup_assistant', ROOT / 'assistant-service/setup.py')
        setup = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(setup)
        with patch.object(setup, 'reachable', return_value=False), \
                patch.object(setup.getpass, 'getpass') as password, \
                patch.object(setup, 'write_private') as write:
            with self.assertRaises(SystemExit):
                setup.connect()
            password.assert_not_called()
            write.assert_not_called()
        self.assertEqual(setup.release('    root /var/www/ops-hub-releases/1234567;'),
                         Path('/var/www/ops-hub-releases/1234567/data/public'))
        with self.assertRaises(ValueError):
            setup.release('    root /var/www/unrelated;')
        with patch.object(setup, 'reachable', return_value=True), \
                patch.object(setup.getpass, 'getpass', return_value='line\nOTHER=one'), \
                patch.object(setup, 'write_private') as write:
            with self.assertRaises(SystemExit):
                setup.connect()
            write.assert_not_called()

    def test_setup_reads_proxy_and_preserves_it_when_saving_key(self):
        import tempfile
        from unittest.mock import patch
        spec = importlib.util.spec_from_file_location('setup_assistant', ROOT / 'assistant-service/setup.py')
        setup = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(setup)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'env'
            path.write_text('HTTPS_PROXY=http://127.0.0.1:18799\nHTTP_PROXY=http://127.0.0.1:18799\nNO_PROXY=127.0.0.1,localhost\nOPENAI_BASE_URL=https://api.openai.com/v1\nOPENAI_API_KEY=old\n')
            with patch.object(setup, 'ENV', path):
                self.assertEqual(setup.proxy_url(), 'http://127.0.0.1:18799')
                self.assertEqual(setup.api_base(), 'https://api.openai.com/v1')
                saved = setup.env_with_key(path.read_text(), 'new-key')
                self.assertIn('HTTPS_PROXY=http://127.0.0.1:18799', saved)
                self.assertIn('OPENAI_BASE_URL=https://api.openai.com/v1', saved)
                self.assertIn('NO_PROXY=127.0.0.1,localhost', saved)
                self.assertIn('OPENAI_API_KEY=new-key', saved)
                self.assertNotIn('OPENAI_API_KEY=old', saved)
            path.write_text('HTTPS_PROXY=socks5://example.com:1080\n')
            with patch.object(setup, 'ENV', path):
                self.assertIsNone(setup.proxy_url())
        class Response:
            status = 401
            def close(self): pass
        opener = __import__('unittest.mock').mock.Mock()
        opener.open.return_value = Response()
        with patch.object(setup, 'read_env', return_value={'HTTPS_PROXY': 'http://127.0.0.1:18799'}), \
                patch.object(setup.urllib.request, 'build_opener', return_value=opener) as build:
            self.assertTrue(setup.reachable())
            self.assertEqual(build.call_args.args[0].proxies['https'], 'http://127.0.0.1:18799')

    def test_proxy_and_unit_guardrails(self):
        service = ROOT / 'assistant-service'
        unit = (service / 'ops-assistant.service').read_text()
        proxy = (service / 'ops-assistant.nginx').read_text()
        for token in ('User=ops-assistant', 'NoNewPrivileges=true', 'ProtectSystem=strict',
                      'ReadWritePaths=/var/lib/ops-assistant',
                      'EnvironmentFile=-/etc/ops-assistant/env', 'ProtectHome=true'):
            self.assertIn(token, unit)
        for token in ('location ^~ /api/assistant/', 'http://127.0.0.1:18788',
                      'X-Real-IP $remote_addr', 'proxy_buffering off', 'access_log off', 'client_max_body_size 256k'):
            self.assertIn(token, proxy)
        for forbidden in ('Access-Control-Allow-Origin', 'auth_basic off', '/api/data', 'finance.insistgang'):
            self.assertNotIn(forbidden, proxy)
