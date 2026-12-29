"""Isolated feed fixtures; no production data, credentials or collectors."""
import json
from pathlib import Path
import sys
import tempfile
import time
import unittest
from datetime import datetime
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import hub_sources as hub


class SourcesTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.now = datetime(2026, 12, 12, 9, 0, tzinfo=hub.BEIJING)
        mock = patch.object(hub, '_now', return_value=self.now)
        mock.start()
        self.addCleanup(mock.stop)
        self.gh_reader = hub._gh_commits
        gh = patch.object(hub, '_gh_commits', side_effect=OSError('no gh fixture'))
        self.gh_mock = gh.start()
        self.addCleanup(gh.stop)
        self.git = patch.object(hub, '_git', return_value='')
        self.git.start()
        self.addCleanup(self.git.stop)

    def write(self, relative, value):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(value, ensure_ascii=False), encoding='utf-8')
        return path

    def words(self):
        return [{'word': f'word{i}', 'phonetic': '/wɜːd/', 'definition_cn': '词义',
                 'example_en': 'An example.', 'example_cn': '一个例句。'} for i in range(20)]

    def local_knowledge(self):
        self.write('ai-knowledge-base/knowledge/articles/a.json', {
            'title': 'Article', 'summary': 'Summary', 'source_url': 'https://example.com/project',
            'collected_at': '2026-12-11T17:00:00Z'})
        self.write('ai-knowledge-base/knowledge/pending_review/a.json', {
            'collected_at': '2026-12-11T17:01:00Z', 'pending_items': [{'secret': 'never returned'}]})

    def test_missing_sources_are_independent_and_offline_never_networks(self):
        with patch.object(hub, '_http_text', side_effect=AssertionError('network')) as fetch:
            result = hub.collect_sources(self.root, online=False)
        fetch.assert_not_called()
        self.gh_mock.assert_not_called()
        self.assertEqual(set(result), {'news', 'english', 'knowledge', 'quota'})
        self.assertIsNone(result['quota']['accountCount'])
        self.assertIsNone(result['knowledge']['added'])
        self.assertEqual(result['news']['items'], [])
        for module in result.values():
            self.assertIn('error', module)
            self.assertIsNone(module['updatedAt'])

    def test_news_selects_latest_valid_not_future_or_corrupt(self):
        self.write('ai-news-radar/daily/2026-12-10.json', {'date': '2026-12-10', 'items': [{
            'title': 'Safe', 'url': 'https://example.com/a?token=private#data', 'summary': 'Read me'}]})
        self.write('ai-news-radar/daily/2026-12-11.json', {'date': '2026-12-11', 'items': None})
        self.write('ai-news-radar/daily/2026-12-13.json', {'date': '2026-12-13', 'items': []})
        result = hub.collect_sources(self.root, online=False)['news']
        self.assertEqual(result['date'], '2026-12-10')
        self.assertIsNone(result['items'][0]['url'])
        self.assertEqual(datetime.fromisoformat(result['updatedAt']).utcoffset().total_seconds(), 28800)

    def test_english_latest_complete_and_safe_image(self):
        image = self.root / 'liuji/frontend/public/images/daily/lesson.png'
        image.parent.mkdir(parents=True)
        image.write_bytes(b'fixture')
        self.write('liuji/frontend/public/data/daily_words.json', {'lessons': [
            {'date': '2026-12-11', 'words': self.words(), 'image': 'images/daily/lesson.png'},
            {'date': '2026-12-12', 'words': self.words()[:19]},
            {'date': '2026-12-13', 'words': self.words()}]})
        result = hub.collect_sources(self.root, online=False)['english']
        self.assertEqual(result['date'], '2026-12-11')
        self.assertEqual(len(result['words']), 20)
        self.assertEqual(result['image'], 'images/daily/lesson.png')
        self.assertEqual(set(result['words'][0]), {'word', 'phonetic', 'definition_cn', 'example_en', 'example_cn'})

    def test_archive_links_reuse_approved_lesson_fields(self):
        words = self.words()
        words[0].update(id="d:word0", memory="hint", group="lesson", private="not-for-reader")
        self.write('liuji/frontend/public/data/daily_words.json', {'lessons': [
            {'date':'2026-12-01','words': words, 'source':'not-for-reader'},
            {'date':'2026-12-12','words': self.words()},
            {'date':'2026-12-12','words': self.words()},
            {'date':'2026-12-13','words': self.words()}]})
        for number in (1, 2):
            day = f'2026-12-{number:02d}'
            self.write('ai-news-radar/daily/' + day + '.json', {
                'date': day, 'items': [{'title':'entry','private':'not-for-reader'}]})
        data = hub.collect_sources(self.root, online=False)
        self.assertEqual([x['date'] for x in data['english']['lessons']], ['2026-12-12','2026-12-01'])
        self.assertEqual(data['english']['lessons'][1]['words'][0]['memory'], 'hint')
        self.assertEqual([x['date'] for x in data['news']['editions']], ['2026-12-02','2026-12-01'])
        self.assertNotIn('not-for-reader', json.dumps(data))

    def test_catalog_never_returns_pending_material_or_draft_paths(self):
        self.local_knowledge()
        result = hub.collect_sources(self.root, online=False)['knowledge']
        self.assertEqual(len(result['catalog']), 1)
        self.assertNotIn('never returned', json.dumps(result))
        self.assertEqual(set(result['catalog'][0]), {'title','date','summary','url','source','tags'})

    def test_english_uses_matching_publication_commit_not_export_mtime(self):
        self.write('liuji/frontend/public/data/daily_words.json', {'lessons': [
            {'date': '2026-12-12', 'words': self.words()}]})
        log = '\n'.join([
            '2026-12-12T11:00:00+08:00\tchore: 发布每日英语词表 2026-12-11',
            '2026-12-12T10:00:00+08:00\tchore: 导出词表',
            '2026-12-12T09:46:07+08:00\tchore: 发布每日英语词表 2026-12-12',
            '2026-12-11T17:20:00Z\tchore: 发布每日英语词表 2026-12-12'])
        def git(root, args, deadline):
            return log if root.name == 'liuji' else ''
        with patch.object(hub, '_git', side_effect=git):
            result = hub.collect_sources(self.root, online=False)['english']
        self.assertEqual(result['updatedAt'], '2026-12-12T09:46:07+08:00')
        self.assertEqual(result['updatedAtSource'], 'publish-commit')
        self.assertNotIn('updatedAtNote', result)

    def test_english_export_time_fallback_is_explicit(self):
        path = self.write('liuji/frontend/public/data/daily_words.json', {'lessons': [
            {'date': '2026-12-12', 'words': self.words()}]})
        result = hub.collect_sources(self.root, online=False)['english']
        self.assertEqual(result['updatedAt'], hub._mtime(path))
        self.assertEqual(result['updatedAtSource'], 'export-mtime')
        self.assertIn('导出文件', result['updatedAtNote'])

    def test_english_rejects_traversal_and_symlink_images(self):
        public = self.root / 'liuji/frontend/public'
        outside = self.root / 'secret.png'
        outside.write_bytes(b'private')
        (public / 'images/daily').mkdir(parents=True)
        (public / 'images/daily/leak.png').symlink_to(outside)
        for image in ('images/daily/../../secret.png', 'images/daily/leak.png', 'images/daily/%2e%2e.png'):
            self.write('liuji/frontend/public/data/daily_words.json', {'lessons': [
                {'date': '2026-12-12', 'words': self.words(), 'image': image}]})
            self.assertIsNone(hub.collect_sources(self.root, online=False)['english']['image'])

    def test_local_counts_use_beijing_and_records_not_candidates(self):
        self.local_knowledge()
        result = hub.collect_sources(self.root, online=False)['knowledge']
        self.assertEqual(result['origin'], 'local')
        self.assertEqual(result['localDate'], '2026-12-12')
        self.assertEqual(result['added'], 1)
        self.assertEqual(result['pending'], 1)
        self.assertEqual(result['history'][-1], {'date': '2026-12-12', 'count': 1})
        self.assertEqual(len(result['items']), 1)
        self.assertEqual(len(result['history']), 7)

    def test_local_corrupt_records_do_not_claim_complete_zero(self):
        self.local_knowledge()
        path = self.root / 'ai-knowledge-base/knowledge/articles/b.json'
        path.write_text('{broken', encoding='utf-8')
        result = hub.collect_sources(self.root, online=False)['knowledge']
        self.assertIsNone(result['added'])
        self.assertIn('不完整', result['error'])

    def commits(self):
        return [{
            'sha': 'a' * 40,
            'commit': {'message': f'chore: daily collection - {added} new articles, {pending} pending review records [2026-12-11]',
                       'committer': {'date': timestamp}}}
                for timestamp, added, pending in [('2026-12-11T17:00:00Z', 3, 2),
                                                   ('2026-12-12T00:30:00Z', 1, 0),
                                                   ('2026-12-10T17:00:00Z', 5, 1)]]

    def test_cloud_main_counts_are_from_commits_with_local_date(self):
        self.local_knowledge()
        payload = {'articles': [{'title': 'Cloud Article', 'source_url': 'https://example.com/a?tracking=x',
                                 'summary': 'Safe', 'collected_at': '2026-12-11T17:10:00Z'}]}
        calls = []
        def fetch(url, deadline):
            calls.append(url)
            if '/commits?' in url:
                return json.dumps(self.commits())
            return '<script id="dashboard-data" type="application/json">' + json.dumps(payload) + '</script>'
        with patch.object(hub, '_http_text', side_effect=fetch):
            result = hub.collect_sources(self.root)['knowledge']
        self.assertEqual(result['origin'], 'cloud')
        self.assertEqual(result['date'], '2026-12-12')
        self.assertEqual(result['localDate'], '2026-12-12')
        self.assertEqual(result['added'], 4)
        self.assertEqual(result['pending'], 2)
        self.assertEqual(result['history'][-2:], [{'date': '2026-12-11', 'count': 5}, {'date': '2026-12-12', 'count': 4}])
        self.assertEqual(result['items'][0]['url'], 'https://example.com/a')
        self.assertIn('sha=main', calls[0])
        self.assertIn('/' + 'a' * 40 + '/reports/index.html', calls[1])

    def test_cloud_pagination_limit_never_claims_complete_counts(self):
        commits = [self.commits()[0]] * 100
        page = '<script id="dashboard-data" type="application/json">{"articles": []}</script>'
        with patch.object(hub, '_http_text', side_effect=[json.dumps(commits), page]):
            result = hub.collect_sources(self.root)['knowledge']
        self.assertEqual(result['origin'], 'cloud')
        self.assertIsNone(result['added'])
        self.assertIsNone(result['pending'])
        self.assertTrue(all(item['count'] is None for item in result['history']))

    def test_malformed_cloud_summary_preserves_collection_evidence(self):
        page = '<script id="dashboard-data" type="application/json">[]</script>'
        with patch.object(hub, '_http_text', side_effect=[json.dumps(self.commits()), page]):
            result = hub.collect_sources(self.root)['knowledge']
        self.assertEqual(result['origin'], 'cloud')
        self.assertEqual(result['added'], 4)
        self.assertIn('error', result)

    def test_public_api_failure_retries_once_via_gh(self):
        page = '<script id="dashboard-data" type="application/json">{"articles": []}</script>'
        with patch.object(hub, '_http_text', side_effect=[OSError('network'), page]), \
                patch.object(hub, '_gh_commits', return_value=json.dumps(self.commits())) as gh:
            result = hub.collect_sources(self.root)['knowledge']
        gh.assert_called_once()
        self.assertEqual(result['origin'], 'cloud')
        self.assertEqual(result['transport'], 'gh-api')
        self.assertEqual(result['added'], 4)

    def test_gh_uses_only_fixed_public_get_endpoint_and_bounded_timeout(self):
        response = Mock(returncode=0, stdout=json.dumps(self.commits()))
        with patch.object(hub.subprocess, 'run', return_value=response) as run:
            raw = self.gh_reader(time.monotonic() + 20)
        self.assertEqual(json.loads(raw), self.commits())
        args, kwargs = run.call_args
        self.assertEqual(args[0], ['gh', 'api', '--hostname', 'github.com', '--method', 'GET',
                                  hub.COMMITS_PATH])
        self.assertEqual(kwargs['timeout'], 3.0)
        self.assertEqual(kwargs['stdin'], hub.subprocess.DEVNULL)
        self.assertNotIn(str(self.root), ' '.join(args[0]))

    def test_gh_missing_or_timeout_falls_back_without_exposing_errors(self):
        self.local_knowledge()
        for failure in (FileNotFoundError('/private/gh'), hub.subprocess.TimeoutExpired('gh', 2)):
            with patch.object(hub, '_http_text', side_effect=OSError('network')), \
                    patch.object(hub, '_gh_commits', side_effect=failure) as gh:
                result = hub.collect_sources(self.root)['knowledge']
            gh.assert_called_once()
            self.assertEqual(result['origin'], 'local')
            self.assertNotIn('/private/', json.dumps(result))
            self.assertIn('error', result)

    def test_expired_budget_skips_gh_process(self):
        with patch.object(hub.subprocess, 'run') as run:
            with self.assertRaises(TimeoutError):
                self.gh_reader(time.monotonic() - 1)
        run.assert_not_called()

    def test_network_failure_retains_local_without_exception_text(self):
        self.local_knowledge()
        with patch.object(hub, '_http_text', side_effect=OSError('/Users/private/key token=abc')):
            result = hub.collect_sources(self.root)
        self.assertEqual(result['knowledge']['origin'], 'local')
        self.assertEqual(result['knowledge']['added'], 1)
        self.assertNotIn('/Users/', json.dumps(result))
        self.assertNotIn('token=', json.dumps(result))

    def test_cloud_summary_failure_keeps_verified_cloud_counts(self):
        with patch.object(hub, '_http_text', side_effect=[json.dumps(self.commits()), ValueError('bad page')]):
            result = hub.collect_sources(self.root)['knowledge']
        self.assertEqual(result['origin'], 'cloud')
        self.assertEqual(result['added'], 4)
        self.assertEqual(result['items'], [])
        self.assertIn('摘要', result['error'])

    def test_quota_whitelist_missing_percentages_and_real_capture_times(self):
        self.write('ai-quota-monitor/last-good.json', {'captured_at': '2026-12-11T17:05:00Z', 'rows': {
            'private@example.invalid': {'name': 'Private account', 'account_id': 'sensitive', 'token': 'sk-private',
                                        'status': 'ok', 'used_pct': 90},
            'other': {'status': 'ok'}, 'fine': {'status': 'ok', 'fiveh_pct': 30}}})
        log = '\n'.join(['2026-12-11T17:30:00Z\tchore: 每日额度快照 2026-12-12_0130',
                         '2026-12-12T02:00:00+08:00\tdocs: update documentation',
                         '2026-12-11T20:00:00+08:00\tchore: 每日额度快照 2026-12-11_2000'])
        with patch.object(hub, '_git', side_effect=lambda root, args, deadline: log if 'docs/index.html' in args else ''):
            result = hub.collect_sources(self.root, online=False)['quota']
        self.assertEqual(result['accountCount'], 3)
        self.assertEqual(result['warningCount'], 2)
        self.assertEqual(result['weeklyRemaining'], 10)
        self.assertEqual(result['times'], ['01:30'])
        self.assertEqual(result['date'], '2026-12-12')
        self.assertIn('缺少', result['error'])
        self.assertNotIn('private', json.dumps(result))
        self.assertNotIn('sensitive', json.dumps(result))
        self.assertNotIn('sk-', json.dumps(result))

    def test_quota_monthly_is_not_weekly_and_private_names_stay_local(self):
        self.write('ai-quota-monitor/last-good.json', {
            'captured_at': '2026-12-11T17:05:00Z',
            'rows': [
                {'status': 'ok', 'used_pct': 20, 'window_kind': 'week'},
                {'status': 'ok', 'used_pct': 90, 'window_kind': 'month', 'name': 'private-id'},
                {'status': 'ok', 'fiveh_pct': 100},
                {'status': 'ok', 'used_pct': 50, 'cache_fallback': True},
                {'status': 'ok', 'used_pct': 100, 'stale': True},
            ]})
        with patch.object(hub, '_git', return_value=''):
            result = hub.collect_sources(self.root, online=False)['quota']
        self.assertEqual(result['weeklyRemaining'], 80)
        self.assertEqual(result['mainRemaining'], 45)
        self.assertEqual(result['limitedCount'], 1)
        self.assertEqual(result['warningCount'], 4)
        self.assertNotIn('private-id', json.dumps(result))

    def test_snapshot_commits_do_not_imply_available_quota(self):
        with patch.object(hub, '_git', return_value='2026-12-12T01:30:00+08:00\tchore: 每日额度快照 2026-12-12_0130'):
            result = hub.collect_sources(self.root, online=False)['quota']
        self.assertEqual(result['times'], ['01:30'])
        self.assertIsNone(result['accountCount'])
        self.assertIsNone(result['warningCount'])
        self.assertIn('error', result)

    def test_private_fields_and_urls_are_not_projected(self):
        self.write('ai-news-radar/daily/2026-12-12.json', {'date': '2026-12-12', 'items': [
            {'title': 'Safe', 'summary': '/Users/person/private.txt', 'source': 'private@example.invalid',
             'url': 'https://user:pass@example.com/private', 'api_key': 'never-return'},
            {'title': 'token=do-not-display'}, {'title': 'Other', 'url': 'http://127.0.0.1/admin'}]})
        result = hub.collect_sources(self.root, online=False)['news']
        self.assertEqual(len(result['items']), 2)
        self.assertIsNone(result['items'][0]['summary'])
        self.assertIsNone(result['items'][0]['source'])
        self.assertIsNone(result['items'][0]['url'])
        self.assertIsNone(result['items'][1]['url'])
        self.assertNotIn('api_key', json.dumps(result))

    def test_caller_total_timeout_does_not_block_on_slow_network(self):
        def delayed(*args):
            time.sleep(.3)
            raise TimeoutError()
        start = time.monotonic()
        with patch.object(hub, '_http_text', side_effect=delayed):
            result = hub.collect_sources(self.root, timeout=.04)
        self.assertLess(time.monotonic() - start, .2)
        self.assertIn('error', result['knowledge'])
        self.assertEqual(result['news']['items'], [])

    def test_network_read_is_size_bounded(self):
        class Response:
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def read(self, size): return b'x' * size
        with patch.object(hub, 'urlopen', return_value=Response()), patch.object(hub, 'MAX_BYTES', 100):
            with self.assertRaises(ValueError):
                hub._http_text(hub.API, time.monotonic() + 1)


if __name__ == '__main__':
    unittest.main()
