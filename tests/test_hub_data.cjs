const test = require('node:test');
const assert = require('node:assert/strict');
const hub = require('../js/hub-data.js');

test('cachedRead rejects SPA fallback HTML lacking X-Feed-Age and falls back upstream', async () => {
  const { location: oldLoc, fetch: oldFetch } = globalThis;
  const calls = [];
  try {
    globalThis.location = new URL('https://finance.insistgang.top/ops-hub/');
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      if (String(url).startsWith('/feed-cache/')) {
        return {
          ok: true,
          headers: { get: () => null },
          text: async () => '<html><title>finance dashboard</title></html>',
          json: async () => ({}),
        };
      }
      return {
        ok: true,
        headers: { get: () => 'Wed, 31 Dec 2026 12:00:00 GMT' },
        text: async () => '更新于 2026-12-31 12:00',
        json: async () => ({}),
      };
    };
    const res = await hub.cachedRead('quota', 'https://insistgang.top/ai-quota-monitor/', 'html');
    assert.match(res.content, /更新于/);
    assert.deepEqual(calls, ['/feed-cache/f/quota', 'https://insistgang.top/ai-quota-monitor/']);
  } finally {
    globalThis.location = oldLoc;
    globalThis.fetch = oldFetch;
  }
});
const fixed = new Date('2030-04-02T01:00:00Z');
const service = (data, k, finance, at = fixed, status = null) =>
  hub.services(data, status, finance, at).services.find((s) => s.id === k);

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
  assert.equal(locked.locked, true);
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
  assert.equal(r.status, 'ok');
  assert.equal(r.waitingUntil, '09:30');
});

test('yesterday remains usable while waiting for the first plan across month and year boundaries', () => {
  const yearEnd = service(
    { schedules: { ops: ['21:00', '09:00'] } },
    'ops',
    null,
    '2030-12-31T16:30:00Z',
    { meta: { last_synced: '2030-12-31 21:00:00' } }
  );
  assert.equal(yearEnd.asOf, '2030-12-31');
  assert.equal(yearEnd.updatedAt, '2030-12-31T21:00:00+08:00');
  assert.equal(yearEnd.status, 'ok');
  assert.equal(yearEnd.waitingUntil, '09:00');

  const monthEnd = service(
    {
      quota: { date: '2030-04-30', updatedAt: '2030-04-30T23:30:00+08:00' },
      schedules: { quota: ['09:30'] },
    },
    'quota',
    null,
    '2030-04-30T16:31:00Z'
  );
  assert.equal(monthEnd.asOf, '2030-04-30');
  assert.equal(monthEnd.updatedAt, '2030-04-30T23:30:00+08:00');
  assert.equal(monthEnd.status, 'ok');
  assert.equal(monthEnd.waitingUntil, '09:30');
});

test('waiting ends at the first valid plan and never masks missing, expired or future data', () => {
  const at = (time) => new Date(`2030-04-02T${time}:00+08:00`);
  const freshYesterday = {
    english: { date: '2030-04-01', updatedAt: '2030-04-01T20:00:00+08:00', words: [{ word: 'word' }] },
    schedules: { english: ['bad', '09:00', '21:00'] },
  };
  const before = service(freshYesterday, 'english', null, at('08:59'));
  assert.equal(before.status, 'ok');
  assert.equal(before.waitingUntil, '09:00');

  for (const time of ['09:00', '10:00']) {
    const after = service(freshYesterday, 'english', null, at(time));
    assert.equal(after.status, 'warning');
    assert.equal(after.waitingUntil, undefined);
  }
  const noPlan = service(
    { ...freshYesterday, schedules: { english: ['25:00'] } },
    'english',
    null,
    at('08:00')
  );
  assert.equal(noPlan.status, 'warning');
  assert.equal(noPlan.waitingUntil, undefined);

  for (const date of ['2030-03-31', '2030-04-03']) {
    const outsideYesterday = service(
      { ...freshYesterday, english: { ...freshYesterday.english, date } },
      'english',
      null,
      at('08:00')
    );
    assert.equal(outsideYesterday.status, 'warning');
    assert.equal(outsideYesterday.waitingUntil, undefined);
  }
  const futureTimestamp = service(
    {
      ...freshYesterday,
      english: { ...freshYesterday.english, updatedAt: '2030-04-02T10:00:00+08:00' },
    },
    'english',
    null,
    at('08:00')
  );
  assert.equal(futureTimestamp.waitingUntil, undefined);
});

test('real warnings, errors and an unreviewed finance date take priority over waiting', () => {
  const early = new Date('2030-04-02T01:00:00Z');
  const schedules = { knowledge: ['16:00'], quota: ['09:30'], ops: ['09:00', '21:00'] };
  const cases = [
    [
      { knowledge: { origin: 'local', date: '2030-04-01', updatedAt: '2030-04-01T20:00:00+08:00' }, schedules },
      'knowledge',
    ],
    [
      { knowledge: { origin: 'cloud', date: '2030-04-01', updatedAt: '2030-04-01T20:00:00+08:00', pending: 1 }, schedules },
      'knowledge',
    ],
    [
      { quota: { date: '2030-04-01', updatedAt: '2030-04-01T23:30:00+08:00', warningCount: 2 }, schedules },
      'quota',
    ],
    [
      { quota: { date: '2030-04-01', updatedAt: '2030-04-01T23:30:00+08:00', error: '读取异常' }, schedules },
      'quota',
    ],
    [
      { ops: { times: [] }, schedules, runs: [{ id: 'ops', at: '2030-04-02T08:30:00+08:00', status: 'error' }] },
      'ops',
    ],
  ];
  for (const [data, id] of cases) {
    const result = service(data, id, null, early, { meta: { last_synced: '2030-04-01 21:00:00' } });
    assert.equal(result.waitingUntil, undefined, `${id} should not be treated as waiting`);
  }

  const finance = service(
    {
      mode: 'local',
      finance: { asOf: '2030-04-01', missingCount: 0 },
      schedules: { ops: ['09:00', '21:00'] },
    },
    'finance',
    null,
    early
  );
  assert.equal(finance.status, 'warning');
  assert.equal(finance.waitingUntil, undefined);
});

test('finance waits on the existing ops schedule only after a successful review', () => {
  const result = service(
    {
      mode: 'local',
      finance: { asOf: '2030-04-01', checkedAt: '2030-04-01T21:30:00+08:00', missingCount: 0 },
      schedules: { ops: ['21:00', '09:00'], finance: ['08:00'] },
    },
    'finance',
    null,
    new Date('2030-04-02T00:30:00+08:00')
  );
  assert.equal(result.status, 'ok');
  assert.equal(result.waitingUntil, '09:00');
  assert.deepEqual(result.schedule, ['21:00', '09:00']);
});

test('diary progress only consults the private reader on loopback and rejects unmarked public payloads', async () => {
  const { location: oldLocation, fetch: oldFetch } = globalThis;
  try {
    const requests = [];
    let content = { date: '2030-01-01', public: true };
    globalThis.fetch = async (url, options) => {
      requests.push({ url, options });
      return { ok: true, json: async () => content };
    };
    globalThis.location = new URL('https://example.invalid/ops-hub/');
    assert.deepEqual(await hub.diaryProgress(), content);
    assert.match(requests[0].url, /^data\/public\/diary-progress\.json\?t=/);
    assert.equal(requests[0].options.cache, 'no-cache');
    assert.equal(requests[0].options.credentials, 'omit');
    content = { date: '2030-01-01', public: true, previous: { date: '2029-12-31' } };
    assert.equal(await hub.diaryProgress(), null);
    content = { date: '2030-01-01' };
    assert.equal(await hub.diaryProgress(), null);
    assert.ok(requests.every(req => !req.url.startsWith('/api')));
    globalThis.location = new URL('http://127.0.0.1:3000/');
    assert.deepEqual(await hub.diaryProgress(), content);
    assert.equal(requests.at(-1).url, '/api/hub/diary-progress');
    assert.equal(requests.at(-1).options.headers['X-Ops-Workbench'], '1');
    globalThis.location = new URL('file:///ops-hub/index.html');
    assert.equal(await hub.diaryProgress(), null);
    assert.equal(requests.length, 4);
  } finally {
    globalThis.fetch = oldFetch;
    if (oldLocation === undefined) delete globalThis.location;
    else globalThis.location = oldLocation;
  }
});
