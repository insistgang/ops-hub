const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../js/hub-sections.js'), 'utf8');
const window = {};
vm.runInNewContext(source, { window, document: { readyState: 'loading', addEventListener() {} } });

test('section search matches normalized Chinese, Latin and all query terms', () => {
  const { matching } = window.OpsHubSections;
  assert.equal(matching('ＡＩ 工程师 · 一面面试中', 'ai 面试'), true);
  assert.equal(matching('论文 · Python 数据清洗', ' PYTHON  论文 '), true);
  assert.equal(matching('论文 Python', '论文 CUDA'), false);
  assert.equal(matching('公开记录', ' '), true);
  assert.equal(matching('<img onerror=alert(1)>', '<img'), true);
});

test('career pagination bounds pages and limits visible records to eight', () => {
  const items = Array.from({ length: 47 }, (_, index) => index);
  const first = window.OpsHubSections.pageSlice(items, 1);
  assert.equal(first.items.length, 8);
  assert.equal(first.pages, 6);
  assert.equal(first.total, 47);
  const last = window.OpsHubSections.pageSlice(items, 100);
  assert.equal(last.page, 6);
  assert.equal(last.items.length, 7);
  assert.equal(last.items[0], 40);
  assert.equal(window.OpsHubSections.pageSlice(items, -1).page, 1);
  const empty = window.OpsHubSections.pageSlice([], 3);
  assert.equal(empty.page, 1);
  assert.equal(empty.pages, 1);
  assert.equal(empty.total, 0);
});

test('section enhancement has no network or persistence calls', () => {
  assert.doesNotMatch(source, /\b(?:fetch|XMLHttpRequest|localStorage|sessionStorage)\b/);
});
