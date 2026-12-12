const test = require('node:test');
const assert = require('node:assert/strict');
const hub = require('../js/hub-data.js');
const fixed = new Date('2030-04-02T01:00:00Z');
const service = (data, k, finance) =>
  hub.services(data, null, finance, fixed).services.find((s) => s.id === k);

test('only explicit loopback pages can call the local reader', () => {
  for (const url of [
    'https://ops.insistgang.top/',
    'https://insistgang.top/ops-hub/',
    'file:///sample',
    'http://localhost.example.com/',
  ]) {
    assert.equal(hub.local(new URL(url)), false);
  }
  assert.ok(hub.local(new URL('http://127.0.0.1:3030/')));
});

test('a fresh check does not move a stale financial cutoff or publish amounts', () => {
  const s = service(
    { mode: 'local', finance: { asOf: '2030-03-31', checkedAt: fixed.toISOString(), missingCount: 2 } },
    'finance'
  );
  assert.equal(s.status, 'warning');
  assert.equal(s.asOf, '2030-03-31');
  assert.equal(s.events[0].time, '09:00');
  assert.match(s.summary, /2 笔/);
  const locked = service({}, 'finance', { status: 'locked', asOf: '2030-04-01', expenseTotal: 999 });
  assert.equal(locked.status, 'error');
  assert.equal(locked.asOf, '');
  assert.doesNotMatch(JSON.stringify(locked), /999/);
});

test('no news, missing service or an offline mirror never implies a healthy feed', () => {
  assert.equal(service({ news: { private: true } }, 'news').restricted, true);
  assert.equal(service({}, 'english').status, 'unknown');
  assert.equal(
    service({ knowledge: { origin: 'local', date: '2030-04-02' } }, 'knowledge').status,
    'warning'
  );
  const k = service(
    { knowledge: { date: '2030-04-02', localDate: '2030-03-15', origin: 'cloud', added: 3 } },
    'knowledge'
  );
  assert.equal(k.status, 'warning');
  assert.match(k.description, /本地副本/);
});

test('lessons use the latest nonfuture edition and only safe public images', () => {
  const words = [{ word: 'word' }];
  const feed = (image) => ({
    content: {
      lessons: [
        { date: '2030-04-03', words },
        { date: '2030-04-01', words, image },
      ],
    },
  });
  const lesson = hub.lesson(feed('images/daily/demo-2.5-day.png'), '2030-04-02');
  assert.equal(lesson.date, '2030-04-01');
  assert.equal(lesson.image, 'https://insistgang.top/liuji/images/daily/demo-2.5-day.png');
  for (const p of ['../secret.png', 'images/daily/a..b.png', '//example.com/x', 'images/daily/bad.svg'])
    assert.equal(hub.lesson(feed(p), '2030-04-02').image, null);
});

test('an article published just after Beijing midnight uses the local date', () => {
  const at = '2030-04-01T16:05:07Z';
  const article = { title: 'Sample', summary: 'Fixture', collected_at: at };
  const payload =
    '<script id="dashboard-data" type="application/json">' +
    JSON.stringify({ articles: [article] }) +
    '</script>';
  const commits = [
    {
      commit: {
        message: 'chore: daily collection - 1 new articles, 2 pending review records',
        committer: { date: at },
      },
    },
  ];
  const k = hub.articles(payload, commits, '2030-04-02');
  assert.equal(k.date, '2030-04-02');
  assert.equal(k.added, 1);
  assert.equal(k.pending, 2);
  assert.equal(k.items.length, 1);
  assert.equal(k.history.at(-1).count, 1);
  assert.equal(hub.articles(payload, undefined, '2030-04-02').pending, null);
  assert.throws(() => hub.articles('<html/>', [], '2030-04-02'));
});

test('actual published slots filter unrelated changes, duplicates and other days', () => {
  const row = (message, date) => ({ commit: { message, committer: { date } } });
  const title = 'chore: 每日额度快照 2030-04-02_0830';
  const one = row(title, '2030-04-02T00:30:09Z');
  assert.deepEqual(
    hub.publishedTimes(
      [one, one, row(title, '2030-03-31T10:00:00Z'), row('fix', '2030-04-02T00:00:00Z')],
      'quota',
      '2030-04-02'
    ),
    ['08:30']
  );
  assert.deepEqual(hub.quotaInfo('更新于 2030-04-01 22:30', '2030-04-02').times, []);
});

test('a new Beijing date clears old progress events without removing plans', () => {
  const r = service(
    {
      mode: 'local',
      quota: { date: '2030-04-01', times: ['23:30'], updatedAt: '2030-04-01T23:30:00+08:00' },
      schedules: { quota: ['09:30'] },
      runs: [{ id: 'quota', at: '2030-04-01T23:30:00+08:00', status: 'ok' }],
    },
    'quota'
  );
  assert.equal(r.events.length, 0);
  assert.deepEqual(r.schedule, ['09:30']);
  assert.equal(r.status, 'warning');
});
