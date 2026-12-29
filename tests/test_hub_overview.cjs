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


test('current mixed windows keep a separate label and validated aggregate only', () => {
  const html = '更新于 2030-01-03 13:35 ' + [
    ['监控源总数','9'],['正常可用','4'],['快刷新 / 关注','3'],['限流 / 已耗尽','2'],['平均剩余','75%']
  ].map(([k,v]) => '<span class="kpi-label">' + k + '</span><span class="kpi-val">' + v + '</span>').join('');
  const quota = hub.quotaInfo(html, '2030-01-03');
  assert.equal(quota.mainRemaining,75);
  assert.equal(quota.weeklyRemaining,null);
  assert.equal(hub.quotaInfo(html.replace('75%','101%'),'2030-01-03').mainRemaining,null);
  const snap = hub.services({ quota }, null, null, new Date('2030-01-03T06:01:00Z'));
  const div = {};
  view.quota(div, snap, { quota });
  assert.match(div.innerHTML, /主窗口平均剩余 75%/);
  assert.doesNotMatch(div.innerHTML,/平均周剩余/);
  for (const page of ['history','subscriptions']) assert.ok(div.innerHTML.includes('https://insistgang.top/ai-quota-monitor/' + page + '.html'));
});

test('later reminders stay distinct from scheduled or restricted sources', () => {
  const feed = { quota: {warningCount: 2}, knowledge:{pending:1}, news:{private:true} };
  const snapshot = hub.services(feed,null,null,new Date('2030-01-03T06:01:00Z'));
  const bins = view.sourceGroups(snapshot, feed, new Set(['quota']));
  assert.ok(bins.later.some(service => service.id === 'quota'));
  assert.ok(bins.attention.some(service => service.id === 'knowledge'));
  const all = Object.values(bins).flat();
  assert.equal(new Set(all.map(service => service.id)).size,all.length);
});

test('only static quota destinations are offered, never the search text', () => {
  const {matches} = require('../js/hub-tools.js');
  const results = view.quotaLinks('订阅账单', matches);
  assert.match(results, /ai-quota-monitor\/subscriptions\.html/);
  assert.doesNotMatch(results, /history\.html/);
  assert.equal(view.quotaLinks('unexpected.invalid', matches),'');
  assert.match(view.quotaLinks('额度 趋势', matches), /ai-quota-monitor\/history\.html/);
});

test('idle running summary separates upcoming scheduled slots from actual events', () => {
  const snapshot = {now:'2030-04-01T07:15:00+08:00',services:[
    {name:'not displayed',restricted:true,schedule:['07:30']},
    {name:'Project update',events:[],schedule:['08:00','20:00']},
  ]};
  assert.match(view.pulse(snapshot),/08:00/);
  assert.doesNotMatch(view.pulse(snapshot),/07:30|not displayed|条记录/);
  snapshot.services[1].events.push({time:'06:00'});
  assert.match(view.pulse(snapshot),/1 条记录/);
});
