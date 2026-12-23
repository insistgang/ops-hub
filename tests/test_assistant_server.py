"""Isolated tests: temporary credentials and HTTP on loopback, never real OpenAI."""
import http.client
import io
import json
import os
import secrets
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import assistant_server as app


class AccessTests(unittest.TestCase):
    def test_password_entry_refuses_echo_fallback(self):
        import warnings
        def echo_risk(prompt):
            warnings.warn('echo fallback', app.getpass.GetPassWarning)
            return 'never-accept-echo'
        with patch.object(sys, 'argv', ['assistant_server.py', '--set-password']), \
                patch.object(sys.stdin, 'isatty', return_value=True), \
                patch.object(sys, 'stderr', io.StringIO()), \
                patch.object(app.getpass, 'getpass', side_effect=echo_risk), \
                patch.object(app, 'set_password') as write:
            with self.assertRaises(SystemExit):
                app.main()
            write.assert_not_called()

    def test_password_file_and_invalid_records(self):
        with tempfile.TemporaryDirectory() as td:
            file = Path(td) / 'state' / 'auth.json'
            password = secrets.token_urlsafe(24)
            with self.assertRaises(ValueError):
                app.set_password(file, '1234567')
            app.set_password(file, '12345678')
            self.assertTrue(app.verify(app.read_auth(file), '12345678'))
            app.set_password(file, password)
            self.assertEqual(file.stat().st_mode & 0o777, 0o600)
            self.assertNotIn(password, file.read_text())
            record = app.read_auth(file)
            self.assertGreaterEqual(record['iterations'], 600000)
            self.assertTrue(app.verify(record, password))
            self.assertFalse(app.verify(record, 'wrong'))
            for bad in ('{', 'null', '[]', '{}', json.dumps(dict(record, hash='')),
                        json.dumps(dict(record, iterations=1))):
                file.write_text(bad)
                self.assertIsNone(app.read_auth(file))

    def test_session_expiry_revocation_and_password_rotation(self):
        access = app.Access()
        first = access.issue('revision-1', 100)
        self.assertTrue(access.valid(first, 'revision-1', 101))
        self.assertFalse(access.valid('invalid', 'revision-1', 101))
        self.assertFalse(access.valid(first, 'revision-2', 102))
        self.assertFalse(access.valid(first, 'revision-1', 100 + 604800))
        second = access.issue('revision-1', 800000)
        access.revoke(second)
        self.assertFalse(access.valid(second, 'revision-1', 800001))

    def test_single_account_limits_persist_across_sessions(self):
        access = app.Access()
        for minute in range(10):
            for _ in range(5):
                self.assertEqual(access.charge(minute * 60), 0)
            if not minute:
                access.issue('same-user', 5)
                self.assertEqual(access.charge(5), 55)
        self.assertEqual(access.charge(600), 86400 - 600)
        self.assertEqual(access.charge(86400), 0)

    def test_failed_logins_are_throttled_per_client(self):
        access = app.Access()
        for _ in range(5):
            self.assertEqual(access.attempt('client', 20), 0)
        self.assertEqual(access.attempt('client', 21), 899)
        self.assertEqual(access.attempt('other', 21), 0)
        self.assertEqual(access.attempt('client', 920), 0)


class ApiTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.auth = root / 'auth.json'
        self.index = root / 'embeddings.jsonl'
        self.overrides = root / 'overrides.json'
        self.public_dir = root / 'public'
        self.public_dir.mkdir()
        (self.public_dir / 'status.json').write_text(json.dumps({
            'meta': {'sanitized': True, 'last_synced': '2026-12-21 20:30:00'},
            'projects_and_exams': [
                {'id': 'e-cet6', 'name': '大学英语六级 (CET-6)', 'category': '等级考试',
                 'type': 'exam', 'target_date': '2026-12-12', 'status': '旧备考状态', 'next_action': '刷题', 'priority': 'Medium'}
            ],
        }, ensure_ascii=False))
        self.password = secrets.token_urlsafe(18)
        app.set_password(self.auth, self.password)
        server = app.server(0, self.auth, self.index, key='', overrides_file=self.overrides, public_dir=self.public_dir,
                            chat_db=root / 'chats.db')
        self.srv = server
        thread = threading.Thread(target=server.serve_forever, args=(0.01,), daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.cookie = ''

    def req(self, path, body=None, **headers):
        conn = http.client.HTTPConnection('127.0.0.1', self.srv.server_port, timeout=4)
        try:
            params = {'Host': app.DOMAIN, 'Origin': 'https://' + app.DOMAIN, 'Content-Type': 'application/json',
                      'X-Ops-Workbench': '1', 'Cookie': self.cookie, **headers}
            conn.request('GET' if body is None else 'POST', app.API + path,
                         None if body is None else json.dumps(body).encode(), params)
            res = conn.getresponse()
            self.assertIn('no-store', res.getheader('Cache-Control', ''))
            self.assertIsNone(res.getheader('Access-Control-Allow-Origin'))
            self.headers = res.headers
            raw = res.read()
            return res.status, json.loads(raw) if res.headers.get_content_type() == 'application/json' else raw
        finally:
            conn.close()

    def login(self):
        self.assertEqual(self.req('login', {'password': self.password})[0], 200)
        value = self.headers['Set-Cookie']
        for flag in ('HttpOnly', 'Secure', 'SameSite=Strict', 'Max-Age=604800', 'Path=/'):
            self.assertIn(flag, value)
        self.cookie = value.split(';')[0]

    def test_lifecycle_and_locked_start(self):
        self.assertFalse(self.req('session')[1]['authenticated'])
        for endpoint in ('chat', 'rag'):
            self.assertEqual(self.req(endpoint, {})[0], 401)
        self.assertEqual(self.req('login', {'password': 'incorrect'})[0], 401)
        self.login()
        self.assertTrue(self.req('session')[1]['authenticated'])
        self.assertEqual(self.req('logout', {})[0], 200)
        self.assertIn('Max-Age=0', self.headers['Set-Cookie'])
        self.assertFalse(self.req('session')[1]['authenticated'])
        self.assertEqual(self.req('rag', {})[0], 401)
        self.auth.unlink()
        self.assertFalse(self.req('health', **{'X-Ops-Workbench': ''})[1]['configured'])
        self.assertEqual(self.req('login', {'password': self.password})[0], 503)

    def test_checks_origin_header_media_type_size_and_route(self):
        for override in ({'Host': 'foreign.example'}, {'Origin': 'https://other.insistgang.top'},
                         {'X-Ops-Workbench': '0'}, {'Sec-Fetch-Site': 'cross-site'}, {'Origin': 'null'}):
            self.assertEqual(self.req('login', {}, **override)[0], 403)
        self.assertEqual(self.req('login', {}, **{'Content-Type': 'text/plain'})[0], 415)
        self.assertEqual(self.req('login', {'password': 'x' * 5000})[0], 413)
        self.assertEqual(self.req('login', [1])[0], 400)
        self.assertEqual(self.req('unknown')[0], 404)
        self.assertEqual(self.req('session', **{'X-Ops-Workbench': ''})[0], 403)

    def test_lockout_ignores_forwarded_for(self):
        for _ in range(5):
            self.assertEqual(self.req('login', {'password': 'incorrect'})[0], 401)
        self.assertEqual(self.req('login', {'password': self.password}, **{'X-Forwarded-For': 'other'})[0], 429)
        self.assertGreater(int(self.headers['Retry-After']), 0)

    def test_chat_input_limits_and_missing_config(self):
        self.login()
        valid = {'role': 'user', 'content': 'hello'}
        for messages in ([], [valid] * 25, [dict(valid, role='tool')], [dict(valid, content={})],
                         [dict(valid, content='x' * 20001)], [dict(valid, content='x' * 16001)] * 4):
            self.assertEqual(self.req('chat', {'stream': True, 'messages': messages})[0], 400)
        self.assertEqual(self.req('chat', {'messages': [valid]})[0], 400)
        self.assertEqual(self.req('chat', {'stream': True, 'messages': [valid]})[0], 503)
        self.assertEqual(self.req('rag', {'query': ' '})[0], 400)
        self.assertEqual(self.req('rag', {'query': 'x' * 20001})[0], 400)
        self.srv.key = 'not-a-real-token'
        with patch.object(app.index, 'embed_query', side_effect=AssertionError) as embed:
            self.assertEqual(self.req('rag', {'query': 'test'}), (503, {'error': '公开索引尚未构建'}))
            embed.assert_not_called()

    def test_stream_allowed_models_upstream_failure_and_budget(self):
        self.login()
        self.srv.key = 'test-only'
        question = {'model': 'other', 'stream': True, 'messages': [{'role': 'user', 'content': 'hello'}]}
        event = b'data: {"choices":[{"delta":{"content":"answer"}}]}\n\ndata: [DONE]\n\n'
        with patch.object(app, 'urlopen', return_value=io.BytesIO(event)) as send:
            status, raw = self.req('chat', question)
            self.assertEqual(status, 200)
            self.assertIn(b'answer', raw)
            self.assertIn(b'data: [DONE]', raw)
            self.assertEqual(self.headers.get_content_type(), 'text/event-stream')
            payload = json.loads(send.call_args.args[0].data)
            self.assertEqual(payload['model'], 'gpt-6.3-astra')
            self.assertEqual(payload['max_completion_tokens'], 16384)
            self.assertEqual(payload['reasoning_effort'], 'low')
        for allowed in ('gpt-6.1-sol', 'gpt-6.1-terra'):
            with patch.object(app, 'urlopen', return_value=io.BytesIO(event)) as send:
                status, _ = self.req('chat', dict(question, model=allowed))
                self.assertEqual(status, 200)
                self.assertEqual(json.loads(send.call_args.args[0].data)['model'], allowed)
        with patch.object(app, 'urlopen', side_effect=OSError('provider private text')):
            for i in range(2):
                status, body = self.req('chat', question)
                self.assertEqual(status, 502)
                self.assertNotIn('private', str(body))
            self.login()
            self.assertEqual(self.req('chat', question)[0], 429)

    def test_rag_sends_only_public_context(self):
        self.login()
        self.srv.key = 'test-only'
        record = {'source': 'projects', 'text': 'approved project', 'embedding': [1, 0], 'scope': 'public'}
        self.index.write_text(json.dumps(record) + '\n')
        response = b'{"choices":[{"message":{"content":"reply"}}]}'
        with patch.object(app.index, 'embed_query', return_value=[1, 0]), \
                patch.object(app, 'urlopen', return_value=io.BytesIO(response)) as send:
            status, data = self.req('rag', {'query': 'which?', 'top_k': 100})
            self.assertEqual(status, 200)
            self.assertEqual(data['answer'], 'reply')
            self.assertEqual(data['sources'][0]['text'], 'approved project')
            self.assertNotIn('embedding', data['sources'][0])
            self.assertIn('approved project', send.call_args.args[0].data.decode())
            self.index.write_text(json.dumps(dict(record, scope='local')))
            self.assertEqual(self.req('rag', {'query': 'which?'})[0], 503)
            self.assertEqual(send.call_count, 1)

    def test_rag_streaming_includes_full_workbench_context_and_sources(self):
        self.login()
        self.srv.key = 'test-only'
        record = {'source': 'projects', 'text': 'approved project', 'embedding': [1, 0], 'scope': 'public'}
        self.index.write_text(json.dumps(record) + '\n')
        event = b'data: {"choices":[{"delta":{"content":"summary"}}]}\n\ndata: [DONE]\n\n'
        with patch.object(app.index, 'embed_query', return_value=[1, 0]), \
                patch.object(app, 'urlopen', return_value=io.BytesIO(event)) as send:
            status, raw = self.req('rag', {
                'query': '整个工作台最近做了什么',
                'stream': True,
                'clientState': {'day': '2026-12-21', 'focus': [{'text': '写论文', 'done': False}]},
            })
            self.assertEqual(status, 200)
            self.assertEqual(self.headers.get_content_type(), 'text/event-stream')
            text = raw.decode()
            self.assertIn('"sources"', text)
            self.assertIn('summary', text)
            self.assertIn('data: [DONE]', text)
            sent_prompt = send.call_args.args[0].data.decode()
            self.assertIn('大学英语六级', sent_prompt)
            self.assertIn('写论文', sent_prompt)
            system_text = json.loads(send.call_args.args[0].data)['messages'][0]['content']
            self.assertIn('【七、输出风格】', system_text)
            self.assertNotIn('{{', system_text)

    def test_plan_apply_and_authenticated_overrides_lifecycle(self):
        self.assertEqual(self.req('overrides')[0], 401)
        self.assertEqual(self.req('plan', {'messages': [{'role': 'user', 'content': 'hi'}]})[0], 401)
        self.assertEqual(self.req('apply', {'actions': []})[0], 401)
        self.login()
        self.srv.key = 'test-only'
        plan_json = json.dumps({
            'choices': [{'message': {'content': json.dumps({
                'reply': '已准备好更新六级状态',
                'actions': [{
                    'type': 'project_upsert',
                    'id': 'e-cet6',
                    'name': '大学英语六级 (CET-6)',
                    'status': '12/12 已完成笔试，成绩待公布',
                    'next_action': '等待成绩公布',
                    'phase': 'awaiting_result',
                }],
            }, ensure_ascii=False)}}]
        }, ensure_ascii=False).encode()
        with patch.object(app, 'urlopen', return_value=io.BytesIO(plan_json)) as send:
            st, data = self.req('plan', {
                'model': 'gpt-6.1-sol',
                'messages': [{'role': 'user', 'content': '把六级改成考完等成绩'}],
                'clientState': {'day': '2026-12-21'},
            })
            self.assertEqual(st, 200)
            self.assertEqual(data['reply'], '已准备好更新六级状态')
            self.assertEqual(len(data['actions']), 1)
            payload = json.loads(send.call_args.args[0].data)
            self.assertEqual(payload['model'], 'gpt-6.1-sol')
            self.assertEqual(payload['response_format'], {'type': 'json_object'})

        st, applied = self.req('apply', {'actions': data['actions']})
        self.assertEqual(st, 200)
        self.assertEqual(applied['applied'], 1)
        self.assertEqual(self.overrides.stat().st_mode & 0o777, 0o600)

        st, ov = self.req('overrides')
        self.assertEqual(st, 200)
        self.assertEqual(ov['overrides']['projects'][0]['status'], '12/12 已完成笔试，成绩待公布')

    def test_multi_provider_registry_and_key_isolation(self):
        self.assertEqual(app.MODELS, (
            'gpt-6.3-astra', 'gpt-6.1-sol', 'gpt-6.1-terra',
            'k3.1-pro', 'k3.2-flash', 'MiniMax-M3.1-Flash', 'DeepSeek-Flash',
        ))
        self.login()
        session = self.req('session')[1]
        self.assertEqual(tuple(session['models']), app.MODELS)
        self.assertEqual(session['defaultModel'], 'gpt-6.3-astra')
        key, base = app.model_cfg.credentials_for(
            'k3.1-pro', {'OPENAI_API_KEY': 'gpt-only', 'KIMI_API_KEY': 'kimi-key'})
        self.assertEqual((key, base), ('kimi-key', 'https://api.kimi.com/coding/v1'))
        missing_key, _ = app.model_cfg.credentials_for('DeepSeek-Flash', {'OPENAI_API_KEY': 'gpt-only'})
        self.assertEqual(missing_key, '')
        self.assertEqual(app.model_cfg.credentials_for('MiniMax-M3.1-Flash', {'MINIMAX_API_KEY': 'mm-key'})[1],
                         'https://api.minimax.cn/v1')
        self.assertEqual(app.resolve_model('unlisted-model'), 'gpt-6.3-astra')

    def test_kimi_routing_and_minimax_402_reporting(self):
        self.login()
        self.srv.key = 'openai-key-for-embeddings'
        record = {'source': 'projects', 'text': '公开片段', 'embedding': [1, 0], 'scope': 'public'}
        self.index.write_text(json.dumps(record) + '\n')
        event = b'data: {"choices":[{"delta":{"content":"Kimi answer"}}]}\n\ndata: [DONE]\n\n'
        with patch.dict(app.os.environ, {'KIMI_API_KEY': 'kimi-test-secret', 'KIMI_BASE_URL': ''}, clear=False), \
                patch.object(app.index, 'embed_query', return_value=[1, 0]), \
                patch.object(app, 'urlopen', return_value=io.BytesIO(event)) as send:
            status, raw = self.req('rag', {'query': '你好', 'model': 'k3.2-flash', 'stream': True})
            self.assertEqual(status, 200)
            self.assertIn(b'Kimi answer', raw)
            request = send.call_args.args[0]
            self.assertEqual(request.full_url, 'https://api.kimi.com/coding/v1/chat/completions')
            self.assertEqual(request.get_header('Authorization'), 'Bearer kimi-test-secret')
            payload = json.loads(request.data)
            self.assertEqual(payload['model'], 'k3.2-flash')
            self.assertNotIn('store', payload)
            self.assertNotIn('response_format', payload)

        provider_error = HTTPError('https://api.minimax.cn/v1/chat/completions', 402, 'Payment Required', None,
                                   io.BytesIO(b'{"error":{"message":"plan exhausted"},"request_id":"req-private"}'))
        with patch.dict(app.os.environ, {'MINIMAX_API_KEY': 'mm-test-secret'}, clear=False), \
                patch.object(app.index, 'embed_query', return_value=[1, 0]), \
                patch.object(app, 'urlopen', side_effect=provider_error) as send:
            status, data = self.req('rag', {'query': '测试额度', 'model': 'DeepSeek-Flash'})
            self.assertEqual(status, 402)
            self.assertIn('MiniMax', data['error'])
            self.assertIn('套餐额度', data['error'])
            self.assertNotIn('req-private', json.dumps(data))
            request = send.call_args.args[0]
            self.assertEqual(request.full_url, 'https://api.minimax.cn/v1/chat/completions')
            self.assertEqual(request.get_header('Authorization'), 'Bearer mm-test-secret')
            self.assertEqual(json.loads(request.data)['model'], 'DeepSeek-Flash')


class PublicIndexTests(unittest.TestCase):
    def test_public_allowlist_and_atomic_build(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp).resolve() / 'data' / 'public'
            directory.mkdir(parents=True)
            path = directory.parent / 'index.jsonl'
            status = directory / 'status.json'
            status.write_text(json.dumps({'meta': {'sanitized': True}, 'projects_and_exams': [
                {'name': 'project', 'path': 'hidden'}]}))
            (directory / 'knowledge.json').write_text(json.dumps({'wip': {'items': [{'title': 'task'}]}}))
            (directory / 'diary-todos.json').write_text(json.dumps({'items': [{'title': 'todo', 'completed': False}]}))
            (directory / 'energy.json').write_text(json.dumps({'days': [{'date': '2026-02-01', 'metrics': {}}]}))
            (directory / 'career_records.json').write_text('[{"company":"hidden"}]')
            with patch.object(app.index, 'load_all_chunks', side_effect=AssertionError), \
                    patch.object(app.index, 'embed_texts', side_effect=lambda texts, **kw: [[1, 0]] * len(texts)):
                app.build_public(directory, path, 'test-only')
            old = path.read_text()
            for label in ('project', 'task', 'todo', 'public'):
                self.assertIn(label, old)
            self.assertNotIn('hidden', old)
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            with patch.object(app.index, 'embed_texts', return_value=[]):
                with self.assertRaises(ValueError):
                    app.build_public(directory, path, 'test-only')
            status.write_text('{}')
            with self.assertRaises(ValueError):
                app.public_chunks(directory)
            self.assertEqual(path.read_text(), old)
            status.unlink()
            status.symlink_to(directory / 'knowledge.json')
            with self.assertRaises(ValueError):
                app.public_chunks(directory)
