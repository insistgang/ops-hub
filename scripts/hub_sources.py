"""Read-only, privacy-limited feeds for the local workbench (stdlib only).

No collector, fetch, checkout, write or publish command is invoked. Dates use
Asia/Shanghai. updatedAt is source time (not request time), or None. Knowledge
cloud counts are additions recorded by the public main collection commits;
pending counts review *records*, not individual review candidates. Offline
counts use local collection commits when available, otherwise dated JSON files.
Quota warnings mean unavailable/stale/missing percentages or >=80% used;
a last-good cache cannot prove the latest collection was fully healthy.
English updatedAtSource distinguishes a matching publish commit from the
export-mtime fallback; export time does not establish a new lesson publication.
Knowledge transport distinguishes public HTTP from one bounded gh-api retry.
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, wait
from datetime import date, datetime, timedelta, timezone
import ipaddress
import json
import math
from pathlib import Path
import re
import subprocess
import time
from urllib.parse import urlsplit, urlunsplit
from urllib.request import Request, urlopen

BEIJING = timezone(timedelta(hours=8))
DEFAULT_ROOT = Path(__file__).resolve().parents[2]
QUOTA_CACHE = Path.home() / '.cache/ai-quota-monitor/last-good.json'
API = 'https://api.github.com/repos/insistgang/ai-knowledge-base'
COMMITS_PATH = 'repos/insistgang/ai-knowledge-base/commits?sha=main&path=knowledge&per_page=100'
RAW = 'https://raw.githubusercontent.com/insistgang/ai-knowledge-base'
MAX_BYTES = 12 * 1024 * 1024
COLLECTION = re.compile(r'^chore: daily collection - (\d+) new articles, (\d+) pending review records\b')
PRIVATE = re.compile(
    r'[\w.+-]+@[\w.-]+\.[a-z]{2,}|(?:/Users/|/home/|/root/|/etc/|/var/|file://|~/|\b[A-Z]:[\\/]|\\\\)'
    r'|\b(?:sk-|gh[pousr]_|github_pat_)[A-Za-z0-9_-]{8,}'
    r'|\b(?:api[_ -]?key|token|password|cookie|authorization|secret)\s*[:=]', re.I)


def _now():
    return datetime.now(BEIJING)


def _dt(value):
    if not isinstance(value, str) or len(value) < 10:
        return None
    try:
        result = datetime.fromisoformat(value.replace('Z', '+00:00'))
        return (result if result.tzinfo else result.replace(tzinfo=BEIJING)).astimezone(BEIJING)
    except ValueError:
        return None


def _day(value):
    try:
        return date.fromisoformat(value).isoformat() if isinstance(value, str) else None
    except ValueError:
        return None


def _text(value, limit=700):
    if not isinstance(value, str) or PRIVATE.search(value):
        return None
    return ' '.join(value.split())[:limit] or None


def _url(value):
    if not isinstance(value, str) or PRIVATE.search(value):
        return None
    try:
        p = urlsplit(value)
        host = p.hostname or ''
        if p.scheme not in ('https', 'http') or not host or p.username or p.password:
            return None
        if host.lower() == 'localhost' or host.lower().endswith(('.local', '.internal', '.localhost')):
            return None
        try:
            if not ipaddress.ip_address(host).is_global:
                return None
        except ValueError:
            if '.' not in host:
                return None
        p.port  # Reject malformed ports before returning a link.
        return urlunsplit((p.scheme, p.netloc, p.path, '', ''))
    except ValueError:
        return None


def _read_json(path):
    if path.stat().st_size > MAX_BYTES:
        raise ValueError('oversize')
    return json.loads(path.read_text(encoding='utf-8'))


def _mtime(path):
    return datetime.fromtimestamp(path.stat().st_mtime, BEIJING).isoformat(timespec='seconds')


def _base(name):
    common = {'date': None, 'updatedAt': None}
    common.update({
        'news': {'items': []},
        'english': {'words': [], 'image': None},
        'knowledge': {'localDate': None, 'added': None, 'pending': None,
                      'items': [], 'history': [], 'origin': 'local'},
        'quota': {'times': [], 'accountCount': None, 'warningCount': None},
    }[name])
    return common


def _news(root, deadline):
    result = _base('news')
    folder = root / 'ai-news-radar/daily'
    editions = {}
    today = _now().date().isoformat()
    for path in sorted(folder.glob('*.json'), reverse=True):
        if time.monotonic() >= deadline:
            break
        try:
            if path.is_symlink():
                continue
            raw = _read_json(path)
            day = _day(raw.get('date')) if isinstance(raw, dict) else None
            if not day or day > today or not isinstance(raw.get('items'), list):
                continue
            items = []
            for row in raw['items']:
                if not isinstance(row, dict) or not _text(row.get('title')):
                    continue
                items.append({key: (_url(row.get(key)) if key == 'url' else _text(row.get(key)))
                              for key in ('title', 'summary', 'url', 'category', 'source')})
            if raw['items'] and not items:
                continue
            editions.setdefault(day, {'date': day, 'updatedAt': _mtime(path), 'items': items})
            if len(editions) >= 90:
                break
        except (OSError, ValueError, TypeError):
            continue
    if not editions:
        return {**result, 'error': '暂无有效资讯归档'}
    history = [editions[key] for key in sorted(editions, reverse=True)]
    return {**result, **history[0], 'editions': history}


def _lesson_image(public, image):
    """Accept a public illustration only when its resolved file stays in the lesson folder."""
    folder = public / 'images/daily'
    if (not isinstance(image, str) or not re.fullmatch(r'images/daily/[a-zA-Z0-9][a-zA-Z0-9._-]*\.(?:png|jpe?g|webp)', image, re.I)
            or '..' in image or PRIVATE.search(image)):
        return None
    path = public / image
    if (path.is_symlink() or not path.is_file() or not path.resolve().is_relative_to(public.resolve())
            or not path.resolve().is_relative_to(folder.resolve())):
        return None
    return image


def _english(root, deadline):
    """Return every complete released lesson; keep the latest fields for existing readers."""
    result = _base('english')
    public = root / 'liuji/frontend/public'
    path = public / 'data/daily_words.json'
    try:
        raw = _read_json(path)
        lessons = raw.get('lessons', []) if isinstance(raw, dict) else []
        required = ('word', 'phonetic', 'definition_cn', 'example_en', 'example_cn')
        today = _now().date().isoformat()
        editions = {}
        for lesson in lessons:
            if not isinstance(lesson, dict):
                continue
            day = _day(lesson.get('date'))
            rows = lesson.get('words')
            if not day or day > today or day in editions or not isinstance(rows, list) or len(rows) != 20:
                continue
            words = []
            for row in rows:
                if not isinstance(row, dict):
                    break
                word = {key: _text(row.get(key)) for key in required}
                if not all(word.values()):
                    break
                for field in ('id', 'memory', 'group'):
                    value = _text(row.get(field))
                    if value:
                        word[field] = value
                words.append(word)
            if len(words) != 20:
                continue
            editions[day] = {
                'date': day, 'title': _text(lesson.get('title'), 160) or day, 'words': words,
                'image': _lesson_image(public, lesson.get('image')),
            }
        if not editions:
            raise ValueError('no lesson')
        history = [editions[k] for k in sorted(editions, reverse=True)]
        published_at = _english_published_at(root, history[0]['date'], deadline)
        result.update(history[0], lessons=history, updatedAt=published_at or _mtime(path),
                      updatedAtSource='publish-commit' if published_at else 'export-mtime')
        if not published_at:
            result['updatedAtNote'] = '未找到对应发布提交，时间取本机导出文件'
        return result
    except (OSError, ValueError, TypeError):
        return {**result, 'error': '暂无有效六级词表'}


def _git(root, args, deadline):
    budget = min(1.0, deadline - time.monotonic())
    if budget <= 0:
        return ''
    try:
        p = subprocess.run(['git', '-C', str(root), *args], capture_output=True,
                           text=True, timeout=budget, check=False)
        return p.stdout if p.returncode == 0 else ''
    except (OSError, subprocess.SubprocessError):
        return ''


def _english_published_at(root, day, deadline):
    """Read the latest exact publication commit for the selected lesson date."""
    log = _git(root / 'liuji', ['log', '-100', '--format=%cI%x09%s', '--', '每日英语单词'], deadline)
    stamps = []
    for line in log.splitlines():
        if '\t' not in line:
            continue
        stamp, title = line.split('\t', 1)
        dt = _dt(stamp)
        if title == 'chore: 发布每日英语词表 ' + day and dt:
            stamps.append(dt)
    return max(stamps).isoformat() if stamps else None


def _events(lines):
    events = []
    for stamp, title in lines:
        dt = _dt(stamp)
        match = COLLECTION.match(title or '')
        if dt and match:
            events.append((dt, int(match[1]), int(match[2])))
    return sorted(events, reverse=True)


def _local_events(project, deadline):
    log = _git(project, ['log', '-100', '--format=%cI%x09%s', '--', 'knowledge'], deadline)
    return _events(line.split('\t', 1) for line in log.splitlines() if '\t' in line)


def _history(events, today):
    days = [(today - timedelta(days=i)).isoformat() for i in range(6, -1, -1)]
    return [{'date': day, 'count': sum(e[1] for e in events if e[0].date().isoformat() == day)} for day in days]


def _article_items(rows, day):
    dated = [(dt, row) for row in rows if isinstance(row, dict)
             if (dt := _dt(row.get('collected_at'))) and dt.date().isoformat() == day]
    result = []
    for _, row in sorted(dated, key=lambda pair: pair[0], reverse=True):
        title = _text(row.get('title'))
        if title:
            result.append({'title': title, 'summary': _text(row.get('summary')),
                           'url': _url(row.get('source_url') or row.get('url'))})
    return result[:20]


def _catalog(rows, today):
    """Only approved display fields, never pending-review bodies or file paths."""
    entries = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        stamp = _dt(row.get('collected_at'))
        title = _text(row.get('title'))
        if not title or not stamp or stamp.date() > today:
            continue
        tags = row.get('tags') if isinstance(row.get('tags'), list) else []
        entries.append({'title': title, 'summary': _text(row.get('summary')),
                        'url': _url(row.get('source_url') or row.get('url')),
                        'source': _text(row.get('source'), 80), 'date': stamp.date().isoformat(),
                        'tags': [tag for raw in tags[:10] if (tag := _text(raw, 60))]})
    return sorted(entries, key=lambda row: row['date'], reverse=True)


def _local_knowledge(root, deadline):
    result = _base('knowledge')
    project = root / 'ai-knowledge-base'
    folder = project / 'knowledge'
    articles, pending, stamps = [], [], []
    # Obtain the last complete collection first. A timed-out directory scan cannot date a checkout.
    events = _local_events(project, deadline)
    failed = False
    for kind, output in (('articles', articles), ('pending_review', pending)):
        for path in sorted((folder / kind).glob('*.json')):
            if time.monotonic() >= deadline:
                failed = True
                break
            try:
                row = _read_json(path)
                if isinstance(row, dict) and (dt := _dt(row.get('collected_at'))):
                    output.append(row)
                    stamps.append(dt)
                else:
                    failed = True
            except (OSError, ValueError, TypeError):
                failed = True
    if events:
        latest = events[0][0]
        day = latest.date().isoformat()
        result.update(date=day, localDate=day, updatedAt=latest.isoformat(),
                      added=sum(e[1] for e in events if e[0].date() == latest.date()),
                      pending=sum(e[2] for e in events if e[0].date() == latest.date()),
                      history=_history(events, _now().date()))
    elif stamps:
        latest = max(stamps)
        day = latest.date().isoformat()
        counts = lambda rows, d: sum(_dt(row['collected_at']).date().isoformat() == d for row in rows)
        result.update(date=day, localDate=None if failed else day, updatedAt=latest.isoformat(),
                      added=counts(articles, day) if (folder / 'articles').is_dir() and not failed else None,
                      pending=counts(pending, day) if (folder / 'pending_review').is_dir() and not failed else None,
                      history=[{'date': (_now().date() - timedelta(days=i)).isoformat(),
                                'count': counts(articles, (_now().date() - timedelta(days=i)).isoformat()) if not failed else None}
                               for i in range(6, -1, -1)])
    if result['date']:
        result['items'] = _article_items(articles, result['date'])
        result['catalog'] = _catalog(articles, _now().date())
    if failed:
        result['error'] = '本地知识记录不完整'
    return result


def _http_text(url, deadline):
    budget = min(3.0, deadline - time.monotonic())
    if budget <= 0:
        raise TimeoutError()
    request = Request(url, headers={'Accept': 'application/vnd.github+json', 'User-Agent': 'ops-hub-readonly'})
    with urlopen(request, timeout=budget) as response:
        chunks, length = [], 0
        while True:
            if time.monotonic() >= deadline:
                raise TimeoutError()
            chunk = response.read(65536)
            if not chunk:
                break
            length += len(chunk)
            if length > MAX_BYTES:
                raise ValueError('oversize')
            chunks.append(chunk)
        return b''.join(chunks).decode('utf-8')


def _gh_commits(deadline):
    """Retry only this public repository's fixed read endpoint, without prompts."""
    budget = min(3.0, deadline - time.monotonic())
    if budget <= 0:
        raise TimeoutError()
    response = subprocess.run(
        ['gh', 'api', '--hostname', 'github.com', '--method', 'GET', COMMITS_PATH],
        stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=budget, check=False)
    if response.returncode != 0 or len(response.stdout.encode('utf-8')) > MAX_BYTES:
        raise OSError('public repository retry unavailable')
    return response.stdout


def _parse_commits(text):
    commits = json.loads(text)
    if not isinstance(commits, list) or not any(
            isinstance(row, dict) and isinstance(row.get('commit'), dict)
            and COLLECTION.match(str(row['commit'].get('message', '')))
            for row in commits):
        raise ValueError('no collection commits')
    return commits


def _cloud_knowledge(deadline):
    transport = 'github-api'
    try:
        commits = _parse_commits(_http_text('https://api.github.com/' + COMMITS_PATH, deadline))
    except (OSError, ValueError, TypeError, TimeoutError):
        commits = _parse_commits(_gh_commits(deadline))
        transport = 'gh-api'
    lines, latest_sha, latest_stamp = [], None, None
    for row in commits:
        commit = row.get('commit', {}) if isinstance(row, dict) else {}
        title = commit.get('message', '').split('\n', 1)[0]
        stamp = commit.get('committer', {}).get('date')
        if COLLECTION.match(title) and _dt(stamp):
            lines.append((stamp, title))
            if latest_stamp is None or _dt(stamp) > latest_stamp:
                latest_sha, latest_stamp = row.get('sha'), _dt(stamp)
    events = _events(lines)
    if not events or not isinstance(latest_sha, str) or not re.fullmatch(r'[a-f0-9]{40}', latest_sha):
        raise ValueError('no collection')
    latest = events[0][0]
    day = latest.date().isoformat()
    history = _history(events, _now().date())
    if len(commits) == 100 and events[-1][0].date() >= _now().date() - timedelta(days=6):
        # Pagination would exceed the request budget; do not claim complete counts.
        history = [{'date': item['date'], 'count': None} for item in history]
    incomplete_day = len(commits) == 100 and events[-1][0].date() == latest.date()
    result = {**_base('knowledge'), 'date': day, 'updatedAt': latest.isoformat(), 'origin': 'cloud',
              'transport': transport,
              'added': sum(e[1] for e in events if e[0].date() == latest.date()),
              'pending': sum(e[2] for e in events if e[0].date() == latest.date()), 'history': history}
    if incomplete_day:
        result.update(added=None, pending=None, error='云端当日记录超出读取上限')
    try:
        page = _http_text(RAW + '/' + latest_sha + '/reports/index.html', deadline)
        match = re.search(r'<script\b[^>]*\bid=[\"\']dashboard-data[\"\'][^>]*>(.*?)</script>', page, re.S)
        payload = json.loads(match[1]) if match else {}
        if not isinstance(payload.get('articles'), list):
            raise ValueError('articles')
        result['items'] = _article_items(payload['articles'], day)
        result['catalog'] = _catalog(payload['articles'], _now().date())
    except (OSError, ValueError, TypeError, TimeoutError, AttributeError):
        result['error'] = '云端摘要暂不可读'
    return result


def _knowledge(root, online, deadline):
    # Cloud gets its budget first; local scans still run when offline or API fails.
    local = _local_knowledge(root, min(deadline, time.monotonic() + 1.5))
    if online:
        try:
            cloud = _cloud_knowledge(deadline)
            cloud['localDate'] = local['localDate']
            return cloud
        except (OSError, ValueError, TypeError, TimeoutError, AttributeError, subprocess.SubprocessError):
            pass
    local['error'] = local.get('error') or ('云端暂不可读，使用本地归档' if online else '离线读取本地归档')
    return local


def _pct(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and 0 <= value <= 100


def _quota(root, deadline):
    result = _base('quota')
    project = root / 'ai-quota-monitor'
    candidates = [project / 'last-good.json', project / '.cache/last-good.json']
    if root.resolve() == DEFAULT_ROOT.resolve():
        candidates.insert(0, QUOTA_CACHE)
    for path in candidates:
        try:
            raw = _read_json(path)
            rows = raw.get('rows') if isinstance(raw, dict) else None
            rows = list(rows.values()) if isinstance(rows, dict) else rows
            dt = _dt(raw.get('captured_at'))
            if not dt or not isinstance(rows, list) or not rows or not all(isinstance(row, dict) for row in rows):
                continue
            warnings = sum(row.get('status') != 'ok' or bool(row.get('stale')) or bool(row.get('cache_fallback'))
                           or not any(_pct(row.get(k)) for k in ('used_pct', 'fiveh_pct'))
                           or any(_pct(row.get(k)) and row[k] >= 80 for k in ('used_pct', 'fiveh_pct'))
                           for row in rows)
            # Primary windows may cover a week or a month. Never substitute a 5h reading.
            fresh = [row for row in rows if row.get('status') == 'ok'
                     and not row.get('stale') and not row.get('cache_fallback')]
            main = [100 - row['used_pct'] for row in fresh if _pct(row.get('used_pct'))]
            weekly = [100 - row['used_pct'] for row in fresh
                      if row.get('window_kind', 'week') == 'week' and _pct(row.get('used_pct'))]
            limited = sum(any(_pct(row.get(key)) and row[key] == 100
                              for key in ('used_pct', 'fiveh_pct')) for row in fresh)
            result.update(date=dt.date().isoformat(), updatedAt=dt.isoformat(),
                          mainRemaining=round(sum(main) / len(main)) if main else None,
                          weeklyRemaining=round(sum(weekly) / len(weekly)) if weekly else None,
                          accountCount=len(rows), warningCount=warnings, limitedCount=limited,
                          error='只读缓存，未重新采集额度')
            if any(not any(_pct(row.get(k)) for k in ('used_pct', 'fiveh_pct')) for row in rows):
                result['error'] = '部分缓存缺少额度余量'
            break
        except (OSError, ValueError, TypeError):
            continue
    log = _git(project, ['log', '-100', '--format=%cI%x09%s', '--', 'docs/index.html'], deadline)
    today = _now().date()
    times = []
    newest = None
    for line in log.splitlines():
        if '\t' not in line:
            continue
        stamp, title = line.split('\t', 1)
        dt = _dt(stamp)
        if dt and dt.date() == today and re.fullmatch(r'chore: 每日额度快照 \d{4}-\d{2}-\d{2}_\d{4}', title):
            times.append(dt.strftime('%H:%M'))
            newest = max(newest, dt) if newest else dt
    result['times'] = sorted(set(times))
    if newest and result['date'] is None:
        result.update(date=newest.date().isoformat(), updatedAt=newest.isoformat())
    if result['accountCount'] is None:
        result['error'] = '暂无可读额度缓存'
    return result


def collect_sources(root=None, *, online=True, timeout=8.0):
    """Return four independent projections within a caller-selected total budget.

    root is the personal-tools parent, not ops-hub. A fixture root never reads
    the user's home cache. No exception text, account identifiers or filesystem
    paths enter the returned payload. Network failure affects knowledge only.
    timeout may be reduced by the HTTP caller; outstanding reads are discarded.
    """
    root = Path(root) if root is not None else DEFAULT_ROOT
    budget = max(0.01, min(float(timeout), 15.0))
    deadline = time.monotonic() + budget
    executor = ThreadPoolExecutor(max_workers=4, thread_name_prefix='hub-source')
    jobs = {name: executor.submit(fn, *args) for name, fn, args in (
        ('news', _news, (root, deadline)), ('english', _english, (root, deadline)),
        ('knowledge', _knowledge, (root, online, deadline)), ('quota', _quota, (root, deadline)))}
    wait(jobs.values(), timeout=max(0, deadline - time.monotonic()))
    result = {}
    for name, future in jobs.items():
        try:
            result[name] = future.result(timeout=0)
        except Exception:
            result[name] = {**_base(name), 'error': '读取暂不可用'}
            future.cancel()
    executor.shutdown(wait=False, cancel_futures=True)
    return result
