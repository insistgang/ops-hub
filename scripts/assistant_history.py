"""SQLite chat persistence shared by the hosted assistant and local loopback server."""
from __future__ import annotations

import os
import re
import sqlite3
import threading
import time
from contextlib import closing
from pathlib import Path

ID_RE = re.compile(r'^[A-Za-z0-9][A-Za-z0-9_-]{7,63}$')
SOURCE_RE = re.compile(r'^[a-z_]{1,24}$')
MAX_TS = 4102444800000
MAX_CONTENT = 32000
MAX_CONTENT_BYTES = 48000

SCHEMA = """
CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'live',
    time_note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assistant_messages_chat
    ON messages(conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_assistant_conversations_updated
    ON conversations(updated_at);
"""


def _timestamp(value, field):
    if type(value) is not int or value < 0 or value > MAX_TS:
        raise ValueError(f'{field} 时间戳无效')
    return value


def clean_conversation(data, allow_deleted=True):
    if not isinstance(data, dict):
        raise ValueError('会话格式无效')
    cid = str(data.get('id') or '')
    if not ID_RE.fullmatch(cid):
        raise ValueError('会话 ID 无效')
    created = _timestamp(data.get('created_at'), 'created_at')
    updated = _timestamp(data.get('updated_at'), 'updated_at')
    if created > updated:
        raise ValueError('会话时间顺序无效')
    title = str(data.get('title') or '').strip()[:120] or '未命名对话'
    deleted = 1 if data.get('deleted') in (1, True) else 0
    if deleted and not allow_deleted:
        raise ValueError('请使用删除接口删除会话')
    source = str(data.get('source') or 'live')
    if not SOURCE_RE.fullmatch(source):
        source = 'live'
    time_note = str(data.get('time_note') or '').replace('\n', ' ').strip()[:120]
    return {
        'id': cid, 'title': title, 'created_at': created, 'updated_at': updated,
        'deleted': deleted, 'source': source, 'time_note': time_note,
    }


def clean_message(data, conversation_id):
    if not isinstance(data, dict):
        raise ValueError('消息格式无效')
    mid = str(data.get('id') or '')
    cid = str(data.get('conversation_id') or conversation_id)
    if not ID_RE.fullmatch(mid) or cid != conversation_id:
        raise ValueError('消息 ID 或会话归属无效')
    role = data.get('role')
    if role not in ('user', 'assistant'):
        raise ValueError('消息角色无效')
    content = data.get('content')
    if (not isinstance(content, str) or not content.strip() or len(content) > MAX_CONTENT
            or len(content.encode('utf-8')) > MAX_CONTENT_BYTES):
        raise ValueError('消息内容为空或超过单条大小限制')
    model = str(data.get('model') or '')[:80]
    created = _timestamp(data.get('created_at'), 'created_at')
    updated = _timestamp(data.get('updated_at'), 'updated_at')
    if created > updated:
        raise ValueError('消息时间顺序无效')
    return {
        'id': mid, 'conversation_id': cid, 'role': role, 'content': content,
        'model': model, 'created_at': created, 'updated_at': updated,
    }


def _like_pattern(query):
    escaped = query.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_')
    return f'%{escaped}%'


def _conv_rank(row):
    return (row['updated_at'], row['deleted'], row.get('time_note', ''), row['source'], row['title'], row['id'])


def _msg_rank(row):
    return (row['updated_at'], row['role'], row['model'], row['content'], row['id'])


class ChatStore:
    def __init__(self, path):
        self.path = Path(path)
        self.lock = threading.RLock()
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        os.chmod(self.path.parent, 0o700)
        with self.lock:
            conn = self._connect()
            try:
                conn.execute('PRAGMA journal_mode=WAL')
                conn.executescript(SCHEMA)
                columns = {row['name'] for row in conn.execute('PRAGMA table_info(conversations)').fetchall()}
                if 'time_note' not in columns:
                    conn.execute("ALTER TABLE conversations ADD COLUMN time_note TEXT NOT NULL DEFAULT ''")
                    conn.commit()
            finally:
                conn.close()
            os.chmod(self.path, 0o600)

    def _connect(self):
        conn = sqlite3.connect(str(self.path), timeout=15)
        conn.row_factory = sqlite3.Row
        conn.execute('PRAGMA busy_timeout=15000')
        conn.execute('PRAGMA foreign_keys=ON')
        return conn

    @staticmethod
    def _upsert_conversation(conn, row):
        conn.execute(
            """
            INSERT INTO conversations(id, title, created_at, updated_at, deleted, source, time_note)
            VALUES (:id, :title, :created_at, :updated_at, 0, :source, :time_note)
            ON CONFLICT(id) DO UPDATE SET
                title=excluded.title, updated_at=excluded.updated_at,
                source=excluded.source, time_note=excluded.time_note
            WHERE excluded.updated_at >= conversations.updated_at AND conversations.deleted = 0
            """,
            row,
        )

    @staticmethod
    def _upsert_message(conn, row):
        existing = conn.execute('SELECT conversation_id FROM messages WHERE id=?', (row['id'],)).fetchone()
        if existing and existing['conversation_id'] != row['conversation_id']:
            raise ValueError('消息 ID 已属于其他会话')
        conn.execute(
            """
            INSERT INTO messages(id, conversation_id, role, content, model, created_at, updated_at)
            VALUES (:id, :conversation_id, :role, :content, :model, :created_at, :updated_at)
            ON CONFLICT(id) DO UPDATE SET
                content=excluded.content, model=excluded.model, updated_at=excluded.updated_at
            WHERE excluded.updated_at >= messages.updated_at
            """,
            row,
        )

    def save_many(self, items):
        if not isinstance(items, list) or not 1 <= len(items) <= 20:
            raise ValueError('每批保存数量须为 1–20 条')
        cleaned = []
        for item in items:
            if not isinstance(item, dict):
                raise ValueError('保存批次格式无效')
            conv = clean_conversation(item.get('conversation'), allow_deleted=False)
            msg = clean_message(item.get('message'), conv['id']) if item.get('message') is not None else None
            cleaned.append((conv, msg))
        with self.lock, closing(self._connect()) as conn:
            with conn:
                for conv, msg in cleaned:
                    self._upsert_conversation(conn, conv)
                    if msg is not None:
                        self._upsert_message(conn, msg)
        return len(cleaned)

    def save(self, conversation, message=None):
        self.save_many([{'conversation': conversation, 'message': message}])

    def delete(self, conversation_id, updated_at):
        if not ID_RE.fullmatch(str(conversation_id or '')):
            raise ValueError('会话 ID 无效')
        ts = _timestamp(updated_at, 'updated_at')
        with self.lock, closing(self._connect()) as conn:
            with conn:
                cur = conn.execute(
                    'UPDATE conversations SET deleted=1, updated_at=? WHERE id=? AND updated_at<=?',
                    (ts, conversation_id, ts),
                )
            return cur.rowcount > 0

    def get(self, conversation_id):
        if not ID_RE.fullmatch(str(conversation_id or '')):
            return None
        with self.lock, closing(self._connect()) as conn:
            row = conn.execute('SELECT * FROM conversations WHERE id=? AND deleted=0', (conversation_id,)).fetchone()
            if not row:
                return None
            messages = conn.execute(
                'SELECT * FROM messages WHERE conversation_id=? ORDER BY created_at ASC, rowid ASC',
                (conversation_id,),
            ).fetchall()
            return {'conversation': dict(row), 'messages': [dict(m) for m in messages]}

    def list(self, query='', limit=100):
        query = str(query or '').strip()[:100]
        limit = max(1, min(int(limit or 100), 200))
        params = []
        where = 'c.deleted=0'
        if query:
            pattern = _like_pattern(query)
            where += ' AND (c.title LIKE ? ESCAPE \'\\\' OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id=c.id AND m.content LIKE ? ESCAPE \'\\\'))'
            params.extend([pattern, pattern])
        params.append(limit)
        with self.lock, closing(self._connect()) as conn:
            rows = conn.execute(
                f'SELECT c.* FROM conversations c WHERE {where} ORDER BY c.updated_at DESC LIMIT ?', params
            ).fetchall()
            result = []
            for row in rows:
                first = conn.execute(
                    'SELECT content FROM messages WHERE conversation_id=? ORDER BY created_at ASC, rowid ASC LIMIT 1',
                    (row['id'],),
                ).fetchone()
                matched = None
                if query:
                    matched = conn.execute(
                        'SELECT content FROM messages WHERE conversation_id=? AND content LIKE ? ESCAPE \'\\\' ORDER BY created_at ASC LIMIT 1',
                        (row['id'], _like_pattern(query)),
                    ).fetchone()
                text = (matched or first or {'content': ''})['content']
                compact = ' '.join(text.split())
                if query and matched:
                    pos = compact.lower().find(query.lower())
                    start = max(0, pos - 30) if pos >= 0 else 0
                    preview = compact[start:start + 100]
                else:
                    preview = compact[:80]
                count = conn.execute(
                    'SELECT COUNT(*) FROM messages WHERE conversation_id=?', (row['id'],)
                ).fetchone()[0]
                result.append({
                    'id': row['id'], 'title': row['title'], 'created_at': row['created_at'],
                    'updated_at': row['updated_at'], 'source': row['source'],
                    'time_note': row['time_note'] if 'time_note' in row.keys() else '',
                    'message_count': count, 'preview': preview,
                })
            return result

    def export_all(self):
        with self.lock, closing(self._connect()) as conn:
            conversations = [dict(r) for r in conn.execute('SELECT * FROM conversations ORDER BY id').fetchall()]
            messages = [dict(r) for r in conn.execute('SELECT * FROM messages ORDER BY id').fetchall()]
        return {'conversations': conversations, 'messages': messages}

    def merge_snapshot(self, snapshot):
        if not isinstance(snapshot, dict):
            raise ValueError('同步快照格式无效')
        raw_convs = snapshot.get('conversations') or []
        raw_msgs = snapshot.get('messages') or []
        if not isinstance(raw_convs, list) or not isinstance(raw_msgs, list):
            raise ValueError('同步快照列表无效')
        incoming_convs = {c['id']: c for c in (clean_conversation(c, True) for c in raw_convs)}
        incoming_msgs = {}
        for raw in raw_msgs:
            msg = clean_message(raw, str(raw.get('conversation_id') or '') if isinstance(raw, dict) else '')
            incoming_msgs[msg['id']] = msg

        with self.lock, closing(self._connect()) as conn, conn:
            existing_convs = {r['id']: dict(r) for r in conn.execute('SELECT * FROM conversations').fetchall()}
            existing_msgs = {r['id']: dict(r) for r in conn.execute('SELECT * FROM messages').fetchall()}
            winner_convs = dict(existing_convs)
            winner_msgs = dict(existing_msgs)
            for cid, conv in incoming_convs.items():
                current = winner_convs.get(cid)
                if current is None or _conv_rank(conv) > _conv_rank(current):
                    winner_convs[cid] = conv
            for mid, msg in incoming_msgs.items():
                if msg['conversation_id'] not in winner_convs:
                    continue
                current = winner_msgs.get(mid)
                if current is None or _msg_rank(msg) > _msg_rank(current):
                    winner_msgs[mid] = msg

            stats = {'conversations_added': 0, 'conversations_updated': 0, 'messages_added': 0, 'messages_updated': 0}
            for cid, conv in winner_convs.items():
                old = existing_convs.get(cid)
                if old == conv:
                    continue
                if old is None:
                    stats['conversations_added'] += 1
                else:
                    stats['conversations_updated'] += 1
                conn.execute(
                    'INSERT OR REPLACE INTO conversations(id,title,created_at,updated_at,deleted,source,time_note) VALUES (:id,:title,:created_at,:updated_at,:deleted,:source,:time_note)',
                    conv,
                )
            for mid, msg in winner_msgs.items():
                old = existing_msgs.get(mid)
                if old == msg:
                    continue
                if old is None:
                    stats['messages_added'] += 1
                else:
                    stats['messages_updated'] += 1
                conn.execute(
                    'INSERT OR REPLACE INTO messages(id,conversation_id,role,content,model,created_at,updated_at) VALUES (:id,:conversation_id,:role,:content,:model,:created_at,:updated_at)',
                    msg,
                )
            stats['conversations_total'] = len(winner_convs)
            stats['messages_total'] = len(winner_msgs)
            return stats

    def handle_action(self, body):
        if not isinstance(body, dict):
            return 400, {'error': '请求格式无效'}
        action = body.get('action')
        try:
            if action == 'list':
                return 200, {'conversations': self.list(body.get('query', ''), body.get('limit', 100))}
            if action == 'get':
                data = self.get(str(body.get('id') or ''))
                if not data:
                    return 404, {'error': '未找到该聊天记录'}
                return 200, data
            if action == 'save':
                items = body.get('items')
                if items is None:
                    items = [{'conversation': body.get('conversation'), 'message': body.get('message')}]
                count = self.save_many(items)
                return 200, {'ok': True, 'saved': count}
            if action == 'delete':
                ok = self.delete(str(body.get('id') or ''), body.get('updated_at'))
                return (200, {'ok': True}) if ok else (404, {'error': '未找到该聊天记录'})
            return 400, {'error': '未知的聊天记录操作'}
        except ValueError as exc:
            return 400, {'error': str(exc)}
        except sqlite3.Error:
            return 503, {'error': '聊天记录数据库暂时不可用，请稍后重试'}

    def backup(self, keep=5):
        folder = self.path.parent / 'backups'
        folder.mkdir(parents=True, exist_ok=True, mode=0o700)
        os.chmod(folder, 0o700)
        stamp = time.strftime('%Y%m%dT%H%M%SZ', time.gmtime()) + f'-{int(time.time() * 1000) % 1000:03d}'
        target = folder / f'chat_history-{stamp}.sqlite'
        with self.lock:
            src = self._connect()
            dst = sqlite3.connect(str(target))
            try:
                src.backup(dst)
            finally:
                dst.close()
                src.close()
        os.chmod(target, 0o600)
        backups = sorted(folder.glob('chat_history-*.sqlite'), key=lambda p: p.stat().st_mtime, reverse=True)
        for old in backups[max(1, int(keep)):]:
            old.unlink(missing_ok=True)
        return target
