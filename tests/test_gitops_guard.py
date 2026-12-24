import io
import os
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import collector


class GitOpsDirtyWorktreeGuardTests(unittest.TestCase):
    """脏工作区保护只拦暂存区：未暂存的他人改动不应阻断托管产物的提交。"""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.repo = Path(self.temp.name)
        self.git('init', '-b', 'main')
        self.git('config', 'user.name', 'tester')
        self.git('config', 'user.email', 'tester@example.com')
        for rel in collector.GITOPS_FILES:
            path = self.repo / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('{}\n', encoding='utf-8')
        self.git('add', *collector.GITOPS_FILES)
        self.git('commit', '-m', 'init')
        patcher = patch.object(collector, 'BASE_DIR', self.repo)
        patcher.start()
        self.addCleanup(patcher.stop)

    def git(self, *args):
        return subprocess.run(
            ['git', '-C', str(self.repo), *args],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, check=True,
        )

    def touch_managed(self, content='{"ok": false}\n'):
        path = self.repo / 'data' / 'public' / 'status.json'
        path.write_text(content, encoding='utf-8')

    def committed_paths(self):
        return self.git('show', '--name-only', '--format=', 'HEAD').stdout.split()

    def test_unstaged_foreign_change_does_not_block_commit(self):
        self.touch_managed()
        (self.repo / 'ROADMAP.md').write_text('draft\n', encoding='utf-8')
        self.assertTrue(collector.gitops_push())
        self.assertIn('data/public/status.json', self.committed_paths())
        self.assertNotIn('ROADMAP.md', self.committed_paths())

    def test_staged_foreign_change_blocks_commit(self):
        self.touch_managed()
        foreign = self.repo / 'ROADMAP.md'
        foreign.write_text('draft\n', encoding='utf-8')
        self.git('add', 'ROADMAP.md')
        self.assertFalse(collector.gitops_push())

    def test_managed_change_only_is_committed(self):
        self.touch_managed()
        self.assertTrue(collector.gitops_push())
        self.assertIn('{"ok": false}', (self.repo / 'data' / 'public' / 'status.json').read_text(encoding='utf-8'))

    def test_no_managed_change_is_not_a_failure(self):
        """托管产物无变化时应跳过提交并视为成功（不依赖 git 的英文文案）。"""
        self.assertTrue(collector.gitops_push())


class BuildGitPushEnvTests(unittest.TestCase):
    def test_inherits_system_proxies_without_mutating_base_env(self):
        base_env = {
            'PATH': '/usr/bin',
            'NO_PROXY': 'yahboom-sub2api.tail7f80df.ts.net, localhost',
            'no_proxy': '127.0.0.1,localhost',
        }
        original = dict(base_env)
        proxies = {
            'http': 'http://127.0.0.1:7890',
            'https': 'http://127.0.0.1:7890',
            'no': 'localhost, .local, yahboom-sub2api.tail7f80df.ts.net',
        }
        with patch.dict(os.environ, {'PATH': '/unchanged'}, clear=True):
            env = collector.build_git_push_env(base_env=base_env, system_proxies=proxies)
            self.assertEqual(os.environ['PATH'], '/unchanged')
            self.assertNotIn('HTTPS_PROXY', os.environ)

        self.assertEqual(base_env, original)
        self.assertIsNot(env, base_env)
        self.assertEqual(env['PATH'], '/usr/bin')
        self.assertEqual(env['HTTPS_PROXY'], 'http://127.0.0.1:7890')
        self.assertEqual(env['HTTP_PROXY'], 'http://127.0.0.1:7890')
        self.assertEqual(
            env['NO_PROXY'],
            'yahboom-sub2api.tail7f80df.ts.net,localhost,127.0.0.1,.local',
        )
        self.assertEqual(env['no_proxy'], env['NO_PROXY'])

    def test_preserves_explicit_https_proxy_settings(self):
        for key in ('HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'all_proxy'):
            with self.subTest(key=key):
                base_env = {key: 'socks5h://127.0.0.1:1080', 'HTTP_PROXY': 'http://existing:8080'}
                proxies = {'https': 'http://127.0.0.1:7890', 'http': 'http://127.0.0.1:7890'}
                env = collector.build_git_push_env(base_env=base_env, system_proxies=proxies)
                self.assertEqual(env[key], 'socks5h://127.0.0.1:1080')
                if 'HTTPS_PROXY' not in base_env:
                    self.assertNotIn('HTTPS_PROXY', env)
                self.assertEqual(env['HTTP_PROXY'], 'http://existing:8080')

    def test_preserves_explicit_http_proxy_settings(self):
        for key in ('HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy'):
            with self.subTest(key=key):
                base_env = {key: 'http://explicit:8080'}
                proxies = {'https': 'https://proxy.example:8443', 'http': 'http://127.0.0.1:7890'}
                env = collector.build_git_push_env(base_env=base_env, system_proxies=proxies)
                self.assertEqual(env[key], 'http://explicit:8080')
                self.assertEqual(env.get('HTTP_PROXY'), base_env.get('HTTP_PROXY'))
                if key in ('ALL_PROXY', 'all_proxy'):
                    self.assertNotIn('HTTPS_PROXY', env)
                else:
                    self.assertEqual(env['HTTPS_PROXY'], 'https://proxy.example:8443')

    def test_merges_no_proxy_case_insensitively_and_deduplicates(self):
        base_env = {'no_proxy': 'a.internal, b.internal'}
        proxies = {'no': 'b.internal,c.internal,, a.internal'}
        env = collector.build_git_push_env(base_env=base_env, system_proxies=proxies)
        self.assertEqual(env['NO_PROXY'], 'a.internal,b.internal,c.internal')
        self.assertEqual(env['no_proxy'], 'a.internal,b.internal,c.internal')
        self.assertNotIn('HTTPS_PROXY', env)
        self.assertNotIn('HTTP_PROXY', env)

    def test_rejects_invalid_or_empty_proxy_values(self):
        proxies = {
            'https': 'javascript:alert(1)',
            'http': '',
            'no': '  ,  ',
        }
        base_env = {'PATH': '/usr/bin'}
        env = collector.build_git_push_env(base_env=base_env, system_proxies=proxies)
        self.assertEqual(env, base_env)

    def test_empty_system_proxies_leaves_environment_unchanged(self):
        base_env = {'PATH': '/usr/bin', 'NO_PROXY': 'localhost'}
        env = collector.build_git_push_env(base_env=base_env, system_proxies={})
        self.assertEqual(env, base_env)
        self.assertIsNot(env, base_env)

    def test_defaults_to_os_environ_and_getproxies_without_mutating_environ(self):
        proxies = {'https': 'socks5://127.0.0.1:1080', 'http': 'http://127.0.0.1:8080'}
        with patch.dict(os.environ, {'PATH': '/usr/bin'}, clear=True), \
                patch('urllib.request.getproxies', return_value=proxies) as getproxies:
            env = collector.build_git_push_env()
            self.assertEqual(getproxies.call_count, 1)
            self.assertEqual(os.environ, {'PATH': '/usr/bin'})

        self.assertEqual(env['HTTPS_PROXY'], 'socks5://127.0.0.1:1080')
        self.assertEqual(env['HTTP_PROXY'], 'http://127.0.0.1:8080')

    def test_getproxies_failure_degrades_safely(self):
        with patch('urllib.request.getproxies', side_effect=RuntimeError('scutil failed')):
            env = collector.build_git_push_env(base_env={'PATH': '/usr/bin'})
        self.assertEqual(env, {'PATH': '/usr/bin'})

    def test_supported_schemes_are_accepted(self):
        proxies = {
            'https': 'HTTPS://proxy.example:443',
            'http': 'socks5h://127.0.0.1:1080',
        }
        env = collector.build_git_push_env(base_env={}, system_proxies=proxies)
        self.assertEqual(env['HTTPS_PROXY'], 'HTTPS://proxy.example:443')
        self.assertEqual(env['HTTP_PROXY'], 'socks5h://127.0.0.1:1080')


class GitOpsPushNetworkCallTests(unittest.TestCase):
    def run_with_push_side_effect(self, push_side_effect=None, base_environ=None):
        calls = []

        def fake_run(cmd, **kwargs):
            calls.append((cmd, kwargs))
            if 'remote' in cmd:
                return subprocess.CompletedProcess(cmd, 0, stdout='origin\tgit@github.com:example/repo.git (push)\n', stderr='')
            if cmd[3:] == ['push', 'origin', 'main']:
                if isinstance(push_side_effect, Exception):
                    raise push_side_effect
                return push_side_effect or subprocess.CompletedProcess(cmd, 0, stdout='', stderr='')
            return subprocess.CompletedProcess(cmd, 0, stdout='', stderr='')

        stdout = io.StringIO()
        environ = {} if base_environ is None else base_environ
        with patch.object(collector, 'BASE_DIR', Path('/tmp/fake-ops-hub')), \
                patch.dict(os.environ, environ, clear=True), \
                patch('urllib.request.getproxies', return_value={'https': 'http://127.0.0.1:7890'}), \
                patch.object(collector.subprocess, 'run', side_effect=fake_run), \
                redirect_stdout(stdout):
            result = collector.gitops_push()
        return result, calls, stdout.getvalue()

    def test_push_passes_proxy_env_and_timeout_constant(self):
        result, calls, _ = self.run_with_push_side_effect(base_environ={'PATH': '/usr/bin'})
        self.assertTrue(result)
        push_calls = [(cmd, kw) for cmd, kw in calls if cmd[3:] == ['push', 'origin', 'main']]
        self.assertEqual(len(push_calls), 1)
        cmd, kwargs = push_calls[0]
        self.assertEqual(cmd[:1], ['git'])
        self.assertIn('env', kwargs)
        self.assertEqual(kwargs['env']['HTTPS_PROXY'], 'http://127.0.0.1:7890')
        self.assertEqual(kwargs['env']['PATH'], '/usr/bin')
        self.assertEqual(kwargs['timeout'], collector.GIT_PUSH_TIMEOUT)
        self.assertEqual(collector.GIT_PUSH_TIMEOUT, 45)
        self.assertIsNot(kwargs['env'], os.environ)

    def test_push_timeout_message_reports_configured_seconds(self):
        exc = subprocess.TimeoutExpired(cmd=['git', 'push'], timeout=collector.GIT_PUSH_TIMEOUT)
        result, _, output = self.run_with_push_side_effect(push_side_effect=exc)
        self.assertFalse(result)
        self.assertIn(f'{collector.GIT_PUSH_TIMEOUT}s', output)


if __name__ == '__main__':
    unittest.main()
