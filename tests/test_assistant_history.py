"""SQLite chat persistence, convergence merge, and HTTP route tests."""
import json
from pathlib import Path
import sys
import tempfile
import threading
import http.client
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))

from assistant_history import ChatStore
import sync_assistant_chats as sync_mod


class ChatStoreTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def item(self, cid, mid, role, text, ts, model=''):
        return ({
            'id': cid, 'title': f'标题 {cid[-4:]}', 'created_at': ts, 'updated_at': ts, 'deleted': 0, 'source': 'live',
        }, {
            'id': mid, 'conversation_id': cid, 'role': role, 'content': text, 'model': model,
            'created_at': ts, 'updated_at': ts,
        })

    def test_sqlite_persists_across_reopen_search_and_soft_delete(self):
        db = self.root / 'private' / 'chats.db'
        store = ChatStore(db)
        c1, m1 = self.item('chat_11111111', 'msg_11111111', 'user', '项目复盘：小论文投稿', 1700000000000, '')
        _, a1 = self.item('chat_11111111', 'msg_22222222', 'assistant', '结论是 **按时推进**，详见表格', 1700000001000, 'k3.2-flash')
        a1['conversation_id'] = c1['id']
        store.save(c1, m1)
        store.save(c1, a1)
        self.assertEqual(db.stat().st_mode & 0o777, 0o600)

        reopened = ChatStore(db)
        loaded = reopened.get('chat_11111111')
        self.assertEqual([m['content'] for m in loaded['messages']], [m1['content'], a1['content']])
        self.assertEqual(loaded['messages'][1]['created_at'], 1700000001000)
        self.assertEqual(loaded['messages'][1]['model'], 'k3.2-flash')
        hits = reopened.list('按时推进')
        self.assertEqual(len(hits), 1)
        self.assertEqual(hits[0]['message_count'], 2)
        self.assertIn('按时推进', hits[0]['preview'])

        with_time_note = dict(c1, time_note='约 2026-12-23 21:00–23:54（按快照与恢复时间推定）', updated_at=1700000002000)
        reopened.save(with_time_note, m1)
        self.assertIn('21:00–23:54', reopened.get('chat_11111111')['conversation']['time_note'])
        self.assertIn('21:00–23:54', reopened.list()[0]['time_note'])

        reopened.delete('chat_11111111', 1700000005000)
        self.assertEqual(reopened.list(), [])
        self.assertIsNone(reopened.get('chat_11111111'))
        tombstones = reopened.export_all()['conversations']
        self.assertEqual(tombstones[0]['deleted'], 1)
        reopened.save(with_time_note, m1)
        self.assertIsNone(reopened.get('chat_11111111'), '写入覆盖不得复活已软删除会话')
        self.assertTrue(list((self.root / 'private' / 'backups').glob('*.sqlite')) == [])

    def test_bidirectional_merge_preserves_times_tombstones_and_converges(self):
        a = ChatStore(self.root / 'a.db')
        b = ChatStore(self.root / 'b.db')
        c1 = {'id': 'chat_shared01', 'title': '共享会话', 'created_at': 10000, 'updated_at': 10000, 'deleted': 0, 'source': 'live'}
        a.save(c1, {'id': 'msg_a1xxxx', 'conversation_id': c1['id'], 'role': 'user', 'content': '旧版本', 'model': '', 'created_at': 10100, 'updated_at': 10100})
        b.save(c1, {'id': 'msg_a1xxxx', 'conversation_id': c1['id'], 'role': 'user', 'content': '新版本已补齐', 'model': '', 'created_at': 10100, 'updated_at': 10500})
        b.save(c1, {'id': 'msg_b2xxxx', 'conversation_id': c1['id'], 'role': 'assistant', 'content': 'B 端回答', 'model': 'k3.1-pro', 'created_at': 10600, 'updated_at': 10600})
        b.delete(c1['id'], 10700)

        c2 = {'id': 'chat_only_a01', 'title': '仅 A 端会话', 'created_at': 20000, 'updated_at': 20000, 'deleted': 0, 'source': 'live'}
        a.save(c2, {'id': 'msg_a_onlyxx', 'conversation_id': c2['id'], 'role': 'assistant', 'content': '保留时间戳', 'model': 'k3.2-flash', 'created_at': 20123, 'updated_at': 20456})

        b_runner = lambda snapshot: (b.merge_snapshot(snapshot), {'stats': {}, 'snapshot': b.export_all()})[1]
        result = sync_mod.sync_chat_databases(self.root / 'a.db', runner=b_runner)
        self.assertTrue(result['ok'])
        self.assertEqual(a.export_all(), b.export_all())
        merged = a.get('chat_shared01')
        self.assertIsNone(merged, 'B 端较新的删除墓碑应同步到 A 端')
        live = a.get('chat_only_a01')['messages'][0]
        self.assertEqual((live['created_at'], live['updated_at']), (20123, 20456))
        self.assertTrue(list((self.root / 'backups').glob('*.sqlite')))

    def test_http_routes_require_auth_and_work_without_model_key(self):
        sys.path.insert(0, str(ROOT / 'scripts'))
        import assistant_server as app
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            auth = root / 'auth.json'
            app.set_password(auth, 'test-password-123')
            srv = app.server(0, auth, root / 'index.jsonl', key='', chat_db=root / 'chats.db')
            t = threading.Thread(target=srv.serve_forever, daemon=True)
            t.start()
            try:
                def call(body, cookie=''):
                    c = http.client.HTTPConnection('127.0.0.1', srv.server_port, timeout=4)
                    c.request('POST', '/api/assistant/chats', json.dumps(body).encode(), {
                        'Host': app.DOMAIN, 'Origin': 'https://' + app.DOMAIN, 'X-Ops-Workbench': '1',
                        'Content-Type': 'application/json', 'Cookie': cookie,
                    })
                    r = c.getresponse(); data = json.loads(r.read()); headers = dict(r.getheaders()); c.close()
                    return r.status, data, headers
                st, _, _ = call({'action': 'list'})
                self.assertEqual(st, 401)
                conn = http.client.HTTPConnection('127.0.0.1', srv.server_port, timeout=4)
                conn.request('POST', '/api/assistant/chats', b'{}', {'Host': '127.0.0.1:' + str(srv.server_port), 'Origin': 'http://127.0.0.1:' + str(srv.server_port), 'X-Ops-Workbench': '1', 'Content-Type': 'application/json'})
                self.assertEqual(conn.getresponse().status, 401)
                conn.close()

                srv2 = srv
                # Issue an authenticated in-memory session token without touching password records.
                cookie = f"{app.COOKIE}={srv2.access.issue(app.read_auth(auth)['salt'], __import__('time').monotonic())}"
                conv = {'id': 'chat_http0001', 'title': 'HTTP 持久化', 'created_at': 30000, 'updated_at': 30000, 'source': 'live'}
                msg = {'id': 'msg_http0001', 'role': 'user', 'content': '离线也能查到的内容', 'model': '', 'created_at': 30000, 'updated_at': 30000}
                st, data, _ = call({'action': 'save', 'conversation': conv, 'message': msg}, cookie)
                self.assertEqual((st, data['saved']), (200, 1))
                st, data, _ = call({'action': 'get', 'id': conv['id']}, cookie)
                self.assertEqual(st, 200)
                self.assertEqual(data['messages'][0]['content'], '离线也能查到的内容')
                st, data, _ = call({'action': 'list', 'query': '离线'}, cookie)
                self.assertEqual(len(data['conversations']), 1)
                self.assertEqual((root / 'chats.db').stat().st_mode & 0o777, 0o600)
            finally:
                srv.shutdown(); srv.server_close(); t.join(timeout=2)


if __name__ == '__main__':
    unittest.main()
