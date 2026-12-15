const test = require('node:test');
const assert = require('node:assert/strict');
const tools = require('../js/hub-tools.js');
const home = require('../js/hub-overview.js');

test('private, suspended and retired projects have no inferred public URLs', () => {
  for (const slug of ['RAG-Lab', '文字打码项目', 'food-safety-chongming', 'guihua', 'toString', 'private', '../portfolio', 'https://evil.example']) {
    const row = tools.entry({ slug, description: '工具', site: 'https://evil.example' });
    assert.equal(row.site, '');
    assert.equal(row.repository, '');
  }
  for (const slug of ['food-safety-chongming', 'guihua', '社区老人用水监测'])
    assert.ok(tools.entry({ slug, description: '本地' }).extra);
  assert.ok(tools.entry({ slug: 'research', description: '第三方仓库与笔记' }).extra);
});

test('public pages are independent of the code repository and the workbench destination', () => {
  const cases = [
    ['finance', 'finance', 'https://finance.insistgang.top/'],
    ['ai-news-radar', 'news', 'https://news.insistgang.top/'],
    ['Career-Copilot', 'career', 'https://insistgang.top/portfolio/career/'],
    ['yds', '', 'https://insistgang.top/portfolio/yds/'],
    ['ui-style-atlas', '', 'https://ops.insistgang.top/ui-atlas/'],
    ['model-probe', '', 'https://ops.insistgang.top/model-probe/'],
  ];
  for (const [slug, dest, site] of cases) {
    const row = tools.entry({ slug });
    assert.equal(row.dest, dest);
    assert.equal(row.site, site);
    assert.equal(row.repository, '');
  }
  for (const [slug, name] of [['secruity_game', 'aegis'], ['parking-management', 'community-parking-system'], ['Leo_Portfolio_作品集系统', 'portfolio']]) {
    assert.equal(tools.entry({ slug }).site, 'https://insistgang.top/' + name + '/');
    assert.equal(tools.entry({ slug }).repository, 'https://github.com/insistgang/' + name);
  }
});

test('tool activity sorts valid local commits only and never mutates the source', () => {
  const base = { label: '示例', updatedDay: '2031-01-03', revision: 'deadbeef' };
  const items = [{ ...base, updatedDay: '2030-12-31' }, { ...base, extra: true }, base, { ...base, revision: '<script>' }, { label: '无仓库' }];
  assert.deepEqual(tools.activity(items), [base, items[0]]);
  assert.equal(items[0].updatedDay, '2030-12-31');
  assert.equal(tools.matches(['AI 额度监控', 'ai-quota-monitor'], 'ＡＩ　额度'), true);
  assert.equal(tools.matches(['每日学习', 'CET6'], 'cet6 论文'), false);
});

test('shortcut choices swap without duplicates, persist only after saving, and recover safely', () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k), setItem: (k, v) => store.set(k, v) };
  const original = home.readShortcuts(storage);
  assert.equal(original.length, 6);
  const swapped = home.swap(original, 0, original[3]);
  assert.equal(swapped[3], original[0]);
  assert.equal(swapped[0], original[3]);
  const custom = home.swap(swapped, 1, 'portfolio');
  assert.deepEqual(home.readShortcuts(storage), original);
  assert.ok(home.saveShortcuts(custom, storage));
  assert.deepEqual(home.readShortcuts(storage), custom);
  assert.match(home.shortcuts(null, {}, custom), /https:\/\/insistgang.top\/portfolio\//);
  assert.equal(home.saveShortcuts(Array(6).fill('english'), storage), false);
  assert.equal(home.saveShortcuts(['bad', ...original.slice(1)], storage), false);
  assert.equal(home.saveShortcuts(custom, {setItem() {throw Error('blocked');}}), false);
  for (const value of ['{', 'null', '["evil"]', JSON.stringify(['javascript:alert(1)', ...original.slice(1)])]) {
    store.set(home.setting, value);
    assert.deepEqual(home.readShortcuts(storage), home.defaults);
    assert.equal(store.get(home.setting), value);
  }
});
