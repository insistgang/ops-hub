const test = require('node:test');
const assert = require('node:assert/strict');
const day = require('../js/hub-day.js');
const feeds = require('../js/hub-data.js');
const now = '2030-04-02';

test('calendar task links carry dates and known sections only', () => {
  const link = day.destination('hub-english-2030-04-02-2030-03-30');
  assert.equal(link.kind, 'english');
  assert.equal(link.edition, '2030-03-30');
  for (const key of ['finance', 'knowledge', 'news']) {
    const id = 'hub-' + key + '-' + now;
    assert.equal(day.destination(id).day, now);
    assert.equal(day.taskFor([{ id }], key, now).id, id);
    assert.equal(day.taskFor([{ id }], key, '2030-04-01'), undefined);
  }
  for (const id of [
    null,
    1,
    'diary-abc',
    'hub-finance-2030-02-30',
    'hub-english-2030-04-02',
    'hub-english-2030-04-02-2030-04-03',
    'hub-finance-2030-04-02-2030-04-01',
    'hub-https://test-2030-04-02',
  ])
    assert.equal(day.destination(id), null);
});

test('daily summary uses only focus and calendar state, retaining their separate owners', () => {
  const focus = {
    available: true,
    day: now,
    items: [
      { text: 'a', done: true },
      { text: 'b', done: false },
    ],
  };
  const planner = {
    todos: [
      { id: 1, text: 'c', completed: false },
      { id: 2, text: 'd', completed: true },
    ],
  };
  const state = day.dailyState(now, focus, planner);
  assert.deepEqual(
    state.rows.map((x) => x.text),
    ['b', 'c', 'a', 'd']
  );
  assert.equal(state.remaining, 2);
  assert.equal(state.done, 2);
  assert.equal(state.total, 4);
  assert.equal(planner.todos[0].done, undefined);
  assert.equal(focus.items[0].type, undefined);
  assert.equal(day.dailyState(now, focus, { ...planner, conflict: true }).blocked, true);
  assert.equal(day.dailyState(now, { ...focus, day: '2030-04-01' }, planner).total, 2);
  assert.equal(day.dailyState(now, focus, { ...planner, error: 'broken' }).total, 2);
  assert.equal(day.dailyState(now, null, null).blocked, true);
});

test('learning catalog keeps safe historical memory fields but excludes private fields and future lessons', () => {
  const first = {
    date: '2030-04-01',
    words: [{ id: 'd:a', word: 'one', group: 'A', memory: 'note', token: 'DO_NOT_COPY' }],
    markdown: 'DO_NOT_COPY',
    image: '../secret',
  };
  const next = { date: now, title: 'new', words: [{ word: 'two' }], image: 'images/daily/new.png' };
  const f = feeds.lesson({ content: { lessons: [first, next, next, { ...next, date: '2031-01-01' }] } }, now);
  assert.deepEqual(
    f.lessons.map((l) => l.date),
    [now, first.date]
  );
  assert.equal(f.lessons[1].words[0].memory, 'note');
  assert.equal(f.lessons[0].words, f.words);
  assert.equal(f.lessons[1].image, null);
  assert.doesNotMatch(JSON.stringify(f), /DO_NOT_COPY/);
});

test('technical catalog separates latest arrivals from historical published articles', () => {
  const rows = ['2030-04-02', '2030-04-01', '2030-04-04'].map((d, i) => ({
    title: 'Article ' + i,
    collected_at: d + 'T01:00:00Z',
    tags: ['tag'],
    source_url: 'https://example.org/',
    file: 'PRIVATE_FILE',
  }));
  const v = feeds.articles(
    '<script id="dashboard-data">' + JSON.stringify({ articles: rows }) + '</script>',
    [],
    now
  );
  assert.equal(v.items.length, 1);
  assert.deepEqual(
    v.catalog.map((x) => x.date),
    [now, '2030-04-01']
  );
  assert.doesNotMatch(JSON.stringify(v.catalog), /PRIVATE_FILE/);
});
