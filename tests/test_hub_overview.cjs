const test = require('node:test');
const assert = require('node:assert/strict');
const hub = require('../js/hub-data.js');
const view = require('../js/hub-overview.js');

test('home counts distinct observed slots per service and ignores plans and private placeholders', () => {
  const bins = view.histogram([
    {
      events: [{ time: '07:14' }, { time: '07:14' }, { time: '07:56' }, { time: '99:00' }, { time: '23:59' }],
    },
    { events: [{ time: '07:14' }] },
    { events: [], schedule: ['12:00'] },
    { restricted: true, events: [{ time: '07:12' }] },
  ]);
  assert.equal(bins.length, 24);
  assert.equal(bins[7], 3);
  assert.equal(bins[23], 1);
  assert.equal(bins[12], 0);
  assert.ok(view.pulse({ services: [], now: '2030-01-03T14:00:00+08:00' }).includes('暂无记录'));
});

test('only built-in destinations are available in quick launch, including before a slow response', () => {
  const html = view.shortcuts(null, {});
  assert.equal((html.match(/data-hub-launch=/g) || []).length, 6);
  for (const key of ['news', 'knowledge', 'english', 'quota', 'finance', 'runtime'])
    assert.match(html, new RegExp('data-hub-launch="' + key + '"'));
  assert.doesNotMatch(html, /undefined|NaN/);
});

test('public availability summary is a validated aggregate without account identity or secrets', () => {
  const fields = [
    ['监控源总数', '5'],
    ['正常可用', '2'],
    ['快刷新 / 关注', '2'],
    ['限流 / 已耗尽', '1'],
    ['平均周剩余', '42%'],
  ];
  const body =
    '更新于 2030-01-03 13:35 ' +
    fields
      .map(([k, v]) => '<span class="kpi-label">' + k + '</span><span class="kpi-val">' + v + '</span>')
      .join('') +
    '<b>redacted@example.invalid</b>';
  const quota = hub.quotaInfo(body, '2030-01-03');
  assert.equal(quota.accountCount, 5);
  assert.equal(quota.warningCount, 3);
  assert.equal(quota.limitedCount, 1);
  assert.equal(quota.weeklyRemaining, 42);
  assert.doesNotMatch(JSON.stringify(quota), /example|redacted/);
  const broken = hub.quotaInfo(body.replace('>5<', '>10<'), '2030-01-03');
  assert.equal(broken.accountCount, undefined);
  assert.equal(broken.weeklyRemaining, undefined);
  assert.deepEqual(broken.times, ['13:35']);
  const snap = hub.services({ quota }, null, null, new Date('2030-01-03T06:01:00Z'));
  assert.equal(snap.services.find((s) => s.id === 'quota').status, 'warning');
  const div = {};
  view.quota(div, snap, { quota });
  assert.match(div.innerHTML, /42%/);
});

test('out-of-date and unavailable dates keep their actual status', () => {
  const s = {
    today: '2030-01-03',
    services: [
      { id: 'english', asOf: '2030-01-02' },
      { id: 'news', restricted: true },
      { id: 'quota', status: 'error' },
    ],
  };
  assert.match(view.describe('english', s, { english: { words: Array(20) } }), /01\/02/);
  assert.equal(view.describe('news', s, {}), '仅本机可见');
  assert.equal(view.describe('news', s, { knowledge: { publicReading: [{}] } }), '公开技术动态');
  assert.equal(view.describe('quota', s, {}), '来源异常');
});

test('public technical reading is derived only from the published catalogue, and does not invent a private job', () => {
  const payload = {
    articles: [
      {
        title: 'Public fixture',
        summary: 'Test',
        source_url: 'https://example.org/a',
        collected_at: '2030-01-03T03:00:00Z',
        source: 'github',
        unused: 'not-for-export',
      },
    ],
  };
  const k = hub.articles(
    '<script id="dashboard-data">' + JSON.stringify(payload) + '</script>',
    [],
    '2030-01-03'
  );
  assert.equal(k.publicReading.length, 1);
  assert.doesNotMatch(JSON.stringify(k.publicReading), /not-for-export/);
  const snap = hub.services(
    { news: { private: true }, knowledge: k },
    null,
    null,
    new Date('2030-01-03T12:00:00Z')
  );
  assert.deepEqual(snap.services.find((x) => x.id === 'news').events, []);
});

test('model probe is available as an external shortcut', () => {
  assert.ok(view.options.some(([key]) => key === 'model-probe'));
  const ids = ['model-probe', 'news', 'knowledge', 'finance', 'quota', 'runtime'];
  const html = view.shortcuts(null, {}, ids);
  assert.ok(html.includes('https://ops.insistgang.top/model-probe/'));
  assert.ok(html.includes('hq-model-probe'));
});

