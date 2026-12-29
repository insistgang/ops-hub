const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../js/hub-reader.js'), 'utf8');
const KEY = 'ops_hub_reader_v1';
class Node {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.attrs = {};
    this.dataset = {};
    this.style = {};
    this.listeners = {};
    this._text = '';
  }
  set textContent(value) {
    this._text = String(value);
    this.children = [];
  }
  get textContent() {
    return this._text + this.children.map((child) => child.textContent).join(' ');
  }
  appendChild(child) {
    this.children.push(child);
    return child;
  }
  replaceChildren(...children) {
    this._text = '';
    this.children = children;
  }
  setAttribute(key, value) {
    this.attrs[key] = String(value);
  }
  removeAttribute(key) {
    delete this.attrs[key];
    if (key === 'href') delete this.href;
  }
  addEventListener(type, callback) {
    (this.listeners[type] ||= []).push(callback);
  }
  click() {
    if (!this.disabled) (this.listeners.click || []).forEach((fn) => fn({ target: this }));
  }
  focus() {
    this.focused = true;
  }
  querySelector(selector) {
    const key = selector.match(/\[data-reader-section="(\w+)"\]/)?.[1];
    return walk(this).find((node) => node.dataset.readerSection === key) || null;
  }
}
function walk(node) {
  return [node, ...node.children.flatMap(walk)];
}
function setup(initial = {}, options = {}) {
  const values = new Map(Object.entries(initial));
  const writes = [];
  const reads = [];
  const localStorage = {
    getItem(key) {
      reads.push(key);
      if (options.failRead) throw new Error('disabled');
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      if (options.failWrite) throw new Error('quota');
      values.set(key, value);
      writes.push([key, value]);
    },
  };
  const events = [];
  const window = {
    document: { createElement: (tag) => new Node(tag) },
    localStorage,
    dispatchEvent: (event) => events.push(event),
    CustomEvent: class {
      constructor(type, options) {
        this.type = type;
        this.detail = options.detail;
      }
    },
  };
  vm.runInNewContext(source, { window, URL, Date, Intl });
  const container = new Node('main');
  const render = (data, section) => window.OpsReader.render(container, data, section);
  const nodes = () => walk(container);
  const find = (className) => nodes().find((node) => (node.className || '').split(' ').includes(className));
  const button = (label) => nodes().find((node) => node.tag === 'button' && node.textContent === label);
  return { window, container, values, reads, writes, events, render, nodes, find, button };
}
// Test fixtures describe inputs only. The production component has no fallback sample content.
function data() {
  return {
    english: {
      date: '2026-12-12',
      updatedAt: '2026-12-12T09:46:00+08:00',
      image: 'data/reader/daily.png',
      words: [
        {
          word: 'cede',
          phonetic: '/siːd/',
          definition_cn: '割让',
          example_en: 'Cede control.',
          example_cn: '交出控制权。',
        },
        { word: 'annotate', definition_cn: '注释' },
      ],
    },
    news: {
      date: '2026-12-12',
      items: [
        {
          title: '模型记录',
          summary: '第一段\n第二段与完整摘要',
          url: 'https://example.org/model',
          category: '模型',
          source: '来源甲',
        },
        {
          title: '研究记录',
          summary: '研究摘要',
          url: 'https://example.org/paper',
          category: '研究',
          source: '来源乙',
        },
      ],
    },
    knowledge: {
      date: '2026-12-12',
      updatedAt: '2026-12-12T09:09:00+08:00',
      localDate: '2026-12-02',
      added: 1,
      pending: 0,
      items: [{ title: '知识条目', summary: '知识摘要', url: 'https://example.org/source' }],
      history: [
        { date: '2026-12-11', count: 2 },
        { date: '2026-12-12', count: 0 },
      ],
    },
  };
}
function lessonsData() {
  const input = data();
  const latest = input.english.words.map((word, index) => ({
    ...word,
    id: `2026-12-12:${word.word.toLowerCase()}`,
    memory: index === 0 ? 'memory prompt one' : '',
    group: 'work',
  }));
  input.english.lessons = [
    { date: '2026-12-12', title: '最新词表', words: latest, image: 'images/daily/latest.png' },
    {
      date: '2026-12-11',
      title: '前一期',
      words: [{ id: '2026-12-11:abide', word: 'abide', definition_cn: '遵守', memory: 'memory prompt two' }],
      image: 'images/daily/previous.png',
    },
    { date: '2026-12-10', title: '更早一期', words: [{ id: '2026-12-10:derive', word: 'derive', definition_cn: '源自' }] },
  ];
  return input;
}
function fire(node, type, event = {}) {
  return Promise.all((node.listeners[type] || []).map((fn) => fn({ target: node, ...event })));
}
function progressEntry(day) {
  return { learned: day, reviewed: [day], due: day, interval: 0, stage: 0 };
}
function liujiBackup(dailyRecords, extra = {}) {
  return JSON.stringify({
    app: 'liuji', version: 1, exportedAt: '2026-12-13T01:00:00.000Z', dailyRecords,
    preferences: { theme: 'dark', accent: 'uk', secret: 'ignored' }, ...extra,
  });
}
function fileInput(app) {
  const input = app.find('hub-reader-import-file');
  assert.ok(input, 'file input is available in the course panel');
  return input;
}
function fakeFile(raw, overrides = {}) {
  return {
    name: 'liuji-progress.json', type: 'application/json', size: raw.length,
    text: async () => raw,
    ...overrides,
  };
}
function opsHash(value) {
  let a = 2166136261;
  let b = 5381;
  for (const character of value) {
    const n = character.codePointAt(0);
    a = Math.imul(a ^ n, 16777619);
    b = Math.imul(b, 33) ^ n;
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

test('renders real inputs, complete summaries, source links and distinct local/cloud dates', () => {
  const app = setup();
  app.render(data());
  assert.match(app.container.textContent, /第一段\n第二段与完整摘要/);
  assert.match(app.container.textContent, /本机副本日期：2026-12-02/);
  assert.match(app.container.textContent, /云端内容日期：2026-12-12/);
  assert.match(app.container.textContent, /本机副本早于云端/);
  assert.match(app.container.textContent, /不覆盖六级原站学习记录/);
  assert.equal(app.nodes().find((node) => node.tag === 'img').src, 'data/reader/daily.png');
  assert.ok(app.nodes().some((node) => node.href === 'https://example.org/source'));
  for (const node of app.nodes().filter((node) => node.tag === 'a')) {
    assert.equal(node.rel, 'noopener noreferrer');
    assert.equal(node.target, '_blank');
  }
  assert.equal(app.writes.length, 0, 'render does not persist source content');
});

test('handles absent, malformed and empty data without inventing content', () => {
  for (const input of [
    undefined,
    null,
    [],
    {
      english: { words: [null, {}, 3] },
      news: { items: 'bad' },
      knowledge: { items: false, added: -4, pending: '4', history: [{ date: '2026-02-31', count: 3 }] },
    },
  ]) {
    const app = setup();
    assert.doesNotThrow(() => app.render(input));
    assert.match(app.container.textContent, /本期词表尚未载入/);
    assert.match(app.container.textContent, /资讯尚未载入/);
    assert.match(app.container.textContent, /收录条目尚未载入/);
    assert.equal(app.nodes().filter((node) => node.className === 'hub-reader-bar').length, 0);
    assert.equal(app.writes.length, 0);
  }
});

test('uses text nodes for XSS and rejects unsafe links and untrusted images', () => {
  const app = setup();
  const input = data();
  const attack = '<img src=x onerror=alert(1)><script>bad()</script>';
  input.english.words[0].word = attack;
  input.english.words[0].definition_cn = attack;
  input.news.items[0].title = attack;
  input.news.items[0].summary = attack;
  input.news.items[0].url = 'javascript:alert(1)';
  input.knowledge.items[0].title = attack;
  input.knowledge.items[0].url = 'data:text/html,attack';
  for (const image of [
    'data:image/png;base64,a',
    'javascript:alert(1)',
    '//evil.org/a.png',
    'https://evil.org/a.png',
    'https://insistgang.top/liuji.evil/a.png',
    'https://insistgang.top@evil.org/liuji/a.png',
    'https://insistgang.top/liuji/../../evil.png',
    'a.svg',
    'x\\a.png',
  ]) {
    input.english.image = image;
    app.render(input);
    assert.equal(app.nodes().filter((node) => node.tag === 'img').length, 0, image);
    assert.match(app.container.textContent, /<script>bad\(\)<\/script>/);
    assert.equal(app.nodes().filter((node) => ['script', 'iframe'].includes(node.tag)).length, 0);
    assert.ok(
      app
        .nodes()
        .filter((node) => node.tag === 'a')
        .every((node) => !/^(?:javascript|data):/.test(node.href))
    );
  }
  input.english.image = 'https://insistgang.top/liuji/images/daily.png';
  app.render(input);
  assert.equal(app.nodes().find((node) => node.tag === 'img').src, input.english.image);
  input.english.image = '/api/hub/images/daily/gpt-image-2.5-flare.png';
  app.render(input);
  assert.equal(app.nodes().find((node) => node.tag === 'img').src, input.english.image);
  for (const image of [
    '/api/hub/images/daily/../escape.png',
    '/api/hub/images/daily/%2e%2e.png',
    '/api/hub/images/daily/a.png?redirect=evil',
    '/api/hub/images/daily/a.svg',
    '/api/hub/images/daily/sub/a.png',
  ]) {
    input.english.image = image;
    app.render(input);
    assert.equal(app.nodes().filter((node) => node.tag === 'img').length, 0, image);
  }
  assert.doesNotMatch(source, /\.innerHTML|insertAdjacentHTML/);
});

test('category and pending filters work and preserve selection across fresh data renders', () => {
  const app = setup();
  app.render(data(), 'news');
  app.button('研究 1').click();
  assert.equal(app.find('hub-reader-feed').children.length, 1);
  assert.match(app.find('hub-reader-feed').textContent, /研究记录/);
  app.button('加入待读 ＋').click();
  app.button('只看待读').click();
  assert.equal(app.find('hub-reader-feed').children.length, 1);
  app.render(data());
  assert.equal(app.button('研究 1').attrs['aria-pressed'], 'true');
  assert.equal(app.button('只看待读').attrs['aria-pressed'], 'true');
  app.button('移出待读 ✓').click();
  assert.match(app.find('hub-reader-feed').textContent, /这个筛选下暂无资讯/);
  const saved = JSON.parse(app.values.get(KEY));
  assert.equal(saved.reading.length, 0);
});

test('word navigation, meaning and marks recover after reload without touching upstream storage', () => {
  const app = setup({ cet6_progress: 'protected', ops_focus: 'protected' });
  app.render(data());
  app
    .nodes()
    .find((node) => node.attrs['aria-label'] === '下一个单词')
    .click();
  assert.equal(app.find('hub-reader-word').textContent, 'annotate');
  app.button('收起中文释义 −').click();
  assert.match(app.find('hub-reader-definition').textContent, /先回想/);
  app.button('标记已学 ＋').click();
  assert.equal(app.find('hub-reader-progress').children[1].value, 1);
  app.render(data());
  assert.equal(app.find('hub-reader-word').textContent, 'annotate');
  const saved = app.values.get(KEY);
  assert.doesNotMatch(saved, /annotate|注释|example|2026-12-12|https/);
  assert.ok(app.writes.every(([key]) => key === KEY));
  const restored = setup({ [KEY]: saved });
  restored.render(data());
  assert.equal(restored.find('hub-reader-word').textContent, 'annotate');
  assert.equal(restored.button('已学 · 取消标记 ✓').attrs['aria-pressed'], 'true');
  restored.button('已学 · 取消标记 ✓').click();
  assert.equal(restored.find('hub-reader-progress').children[1].value, 0);
  const changed = data();
  changed.english.date = '2026-12-13';
  app.render(changed);
  assert.equal(app.find('hub-reader-progress').children[1].value, 0, 'different editions are isolated');
  assert.equal(app.values.get('cet6_progress'), 'protected');
});

test('historical lessons, search, memory hints and progress API stay in the OPS store', () => {
  const input = lessonsData();
  const app = setup({ cet6_progress: 'protected' });
  app.render(input);
  const api = app.window.OpsReader;
  assert.deepEqual(JSON.parse(JSON.stringify(api.getProgress(input))), {
    date: '2026-12-12', total: 2, learned: 0, index: 0, word: 'cede', readingCount: 0,
  });
  const eventsBeforeNext = app.events.filter((item) => item.type === 'ops:reader-progress').length;
  app.nodes().find((node) => node.attrs['aria-label'] === '下一个单词').click();
  assert.equal(api.getProgress(input).index, 1);
  assert.equal(app.events.filter((item) => item.type === 'ops:reader-progress').length, eventsBeforeNext + 1);

  const select = app.find('hub-reader-course-select');
  select.value = '2026-12-11';
  fire(select, 'change');
  assert.equal(api.getProgress(input).date, '2026-12-11');
  assert.equal(app.find('hub-reader-word').textContent, 'abide');
  const historicalReload = setup({ [KEY]: app.values.get(KEY) });
  historicalReload.render(input);
  assert.equal(historicalReload.window.OpsReader.getProgress(input).date, '2026-12-11');
  assert.equal(historicalReload.find('hub-reader-word').textContent, 'abide');
  assert.equal(app.find('hub-reader-memory-toggle').hidden, false);
  app.button('查看记忆提示 ＋').click();
  assert.equal(app.find('hub-reader-memory').textContent, 'memory prompt two');

  app.button('回到最新一期').click();
  assert.equal(api.getProgress(input).date, '2026-12-12');
  const search = app.find('hub-reader-search');
  search.value = '注释';
  fire(search, 'input');
  app.button('annotate · 注释').click();
  assert.deepEqual(JSON.parse(JSON.stringify(api.getProgress(input))), {
    date: '2026-12-12', total: 2, learned: 0, index: 1, word: 'annotate', readingCount: 0,
  });
  app.button('标记已学 ＋').click();
  assert.equal(api.getProgress(input).learned, 1);

  const event = app.events.filter((item) => item.type === 'ops:reader-progress').at(-1);
  assert.deepEqual(Object.keys(event.detail).sort(), ['date', 'index', 'learned', 'readingCount', 'total']);
  assert.doesNotMatch(JSON.stringify(event.detail), /annotate|注释|cede|割让/);
  const writesBeforeRead = app.writes.length;
  api.getProgress(input);
  assert.equal(app.writes.length, writesBeforeRead, 'progress reads do not write storage');
  assert.equal(app.values.get('cet6_progress'), 'protected');

  const restored = setup({ [KEY]: app.values.get(KEY), cet6_progress: 'protected' });
  restored.render(input);
  assert.deepEqual(JSON.parse(JSON.stringify(restored.window.OpsReader.getProgress(input))), {
    date: '2026-12-12', total: 2, learned: 1, index: 1, word: 'annotate', readingCount: 0,
  });
  assert.equal(restored.find('hub-reader-word').textContent, 'annotate');
  restored.button('← 上一期').click();
  assert.equal(restored.window.OpsReader.getProgress(input).date, '2026-12-11');
  assert.equal(restored.window.OpsReader.getProgress(input).learned, 0, 'learned marks are edition scoped');
});

test('deep-link lesson selection accepts only an available course and emits progress metadata', () => {
  const input = lessonsData();
  const app = setup();
  app.render(input, 'knowledge');
  assert.equal(app.window.OpsReader.selectLesson(app.container, input, '2026-12-11'), true);
  assert.equal(app.find('hub-reader-hero').hidden, false);
  assert.equal(app.window.OpsReader.getProgress(input).date, '2026-12-11');
  assert.equal(app.window.OpsReader.selectLesson(app.container, input, '2026-01-01'), false);
  assert.equal(app.window.OpsReader.getProgress(input).date, '2026-12-11');
  assert.ok(app.events.some((item) => item.type === 'ops:reader-progress'));
});

test('legacy single-lesson payload remains supported and missing words return no progress', () => {
  const app = setup();
  const input = data();
  app.render(input);
  assert.equal(app.window.OpsReader.getProgress(input).date, '2026-12-12');
  assert.equal(app.find('hub-reader-course-select'), undefined);
  assert.equal(app.window.OpsReader.getProgress({ english: { date: '2026-12-12', words: [] } }), null);
});

test('imports only matched original-site marks after local preview and confirmation', async () => {
  const input = lessonsData();
  const app = setup({ 'liuji-daily-library-progress-v1': 'protected original-site data' });
  app.render(input);
  assert.equal(app.find('hub-reader-import').open, false, 'import entry starts collapsed');
  app.button('标记已学 ＋').click();
  app.button('← 上一期').click();
  const backup = liujiBackup({
    '2026-12-12:cede': progressEntry('2026-12-12'),
    '2026-12-11:abide': progressEntry('2026-12-11'),
    '2026-12-09:unpublished': progressEntry('2026-12-09'),
  });
  const file = fileInput(app);
  file.files = [fakeFile(backup)];
  const writesBeforePreview = app.writes.length;
  await fire(file, 'change');
  assert.equal(app.writes.length, writesBeforePreview, 'file selection only previews');
  assert.equal(app.find('hub-reader-import').open, true);
  assert.match(app.find('hub-reader-import-preview').textContent, /匹配 2 项/);
  assert.match(app.find('hub-reader-import-preview').textContent, /新增 1 个 OPS 已学标记/);
  assert.match(app.find('hub-reader-import-preview').textContent, /忽略 1 项/);
  assert.match(app.find('hub-reader-import-preview').textContent, /已存在 1 项/);

  app.button('确认合并').click();
  const saved = JSON.parse(app.values.get(KEY));
  assert.equal(saved.learned.length, 2);
  assert.equal(saved.cursor.index, 0, 'the selected course cursor is preserved');
  assert.deepEqual(saved.reading, []);
  assert.doesNotMatch(JSON.stringify(saved), /2026-12-12:cede|2026-12-11:abide|preferences|secret|dark|uk/);
  assert.equal(app.window.OpsReader.getProgress(input).date, '2026-12-11');
  assert.equal(app.window.OpsReader.getProgress(input).learned, 1);
  assert.match(app.find('hub-reader-import-status').textContent, /合并完成/);
  const importedEvent = app.events.filter((item) => item.type === 'ops:reader-progress').at(-1);
  assert.equal(importedEvent.detail.date, '2026-12-11');
  assert.equal(importedEvent.detail.learned, 1);
  assert.equal(Object.hasOwn(importedEvent.detail, 'word'), false);
  assert.ok(app.writes.every(([key]) => key === KEY));
  assert.ok(app.reads.every((key) => key === KEY), 'the original-site progress key is never read');
  assert.equal(app.values.get('liuji-daily-library-progress-v1'), 'protected original-site data');

  const writesBeforeDuplicate = app.writes.length;
  const duplicateFile = fileInput(app);
  duplicateFile.files = [fakeFile(backup)];
  await fire(duplicateFile, 'change');
  assert.match(app.find('hub-reader-import-preview').textContent, /新增 0 个 OPS 已学标记/);
  assert.match(app.find('hub-reader-import-preview').textContent, /已存在 2 项/);
  app.button('确认合并').click();
  assert.equal(app.writes.length, writesBeforeDuplicate, 'reimporting the same backup is idempotent');
  assert.equal(JSON.parse(app.values.get(KEY)).learned.length, 2);
});

test('invalid, malicious, oversized and cancelled backups never write', async () => {
  const input = lessonsData();
  const cases = [
    { raw: '<script>alert(1)</script>', message: /有效 JSON/ },
    { raw: liujiBackup({ 'not-a-daily-id': progressEntry('2026-12-12') }), message: /损坏/ },
    { raw: liujiBackup({ '2026-12-12:cede': { learned: 'bad', reviewed: [], due: 'bad', interval: 0 } }), message: /损坏/ },
    { raw: liujiBackup({ '2026-12-12:cede': progressEntry('2026-12-12') }, { version: 99 }), message: /格式不受支持/ },
  ];
  for (const item of cases) {
    const app = setup();
    app.render(input);
    const file = fileInput(app);
    file.files = [fakeFile(item.raw)];
    await fire(file, 'change');
    assert.equal(app.writes.length, 0);
    assert.equal(app.values.has(KEY), false);
    assert.match(app.find('hub-reader-import-status').textContent, item.message);
    assert.equal(app.nodes().some((node) => node.tag === 'script'), false);
  }

  const oversized = setup();
  oversized.render(input);
  const largeFile = fileInput(oversized);
  largeFile.files = [fakeFile('', { size: 2 * 1024 * 1024 + 1, text: async () => { throw new Error('should not read'); } })];
  await fire(largeFile, 'change');
  assert.match(oversized.find('hub-reader-import-status').textContent, /安全上限/);
  assert.equal(oversized.writes.length, 0);

  const cancelled = setup();
  cancelled.render(input);
  const cancelFile = fileInput(cancelled);
  cancelFile.files = [fakeFile(liujiBackup({ '2026-12-12:cede': progressEntry('2026-12-12') }))];
  await fire(cancelFile, 'change');
  cancelled.button('取消').click();
  assert.equal(cancelled.writes.length, 0);
  assert.equal(cancelled.values.has(KEY), false);
  assert.match(cancelled.find('hub-reader-import-status').textContent, /已取消/);
});

test('stale local state conflicts and storage write failures preserve existing OPS data', async () => {
  const input = lessonsData();
  const conflict = setup();
  conflict.render(input);
  const conflictFile = fileInput(conflict);
  conflictFile.files = [fakeFile(liujiBackup({ '2026-12-12:cede': progressEntry('2026-12-12') }))];
  await fire(conflictFile, 'change');
  const changedRaw = JSON.stringify({ version: 1, learned: ['aaaaaaaaaaaaaaaa'], reading: [], cursor: null });
  conflict.values.set(KEY, changedRaw);
  conflict.button('确认合并').click();
  assert.equal(conflict.values.get(KEY), changedRaw);
  assert.equal(conflict.writes.length, 0);
  assert.match(conflict.find('hub-reader-import-status').textContent, /OPS 记录已变化/);
  assert.doesNotMatch(conflict.find('hub-reader-import-status').textContent, /合并完成/);

  const oldRaw = JSON.stringify({ version: 1, learned: ['bbbbbbbbbbbbbbbb'], reading: ['cccccccccccccccc'], cursor: null });
  const failed = setup({ [KEY]: oldRaw }, { failWrite: true });
  failed.render(input);
  const failedFile = fileInput(failed);
  failedFile.files = [fakeFile(liujiBackup({ '2026-12-12:cede': progressEntry('2026-12-12') }))];
  await fire(failedFile, 'change');
  failed.button('确认合并').click();
  assert.equal(failed.values.get(KEY), oldRaw);
  assert.equal(failed.writes.length, 0);
  assert.match(failed.find('hub-reader-import-status').textContent, /旧记录保持不变/);
  assert.doesNotMatch(failed.find('hub-reader-import-status').textContent, /合并完成/);
});

test('record-count limits, mark-count limits and corrupt OPS records stop before writing', async () => {
  const input = lessonsData();
  const tooManyRecords = Object.fromEntries(
    Array.from({ length: 5001 }, (_, index) => [`2026-01-01:unknown-${index}`, progressEntry('2026-01-01')])
  );
  const countLimit = setup();
  countLimit.render(input);
  const countFile = fileInput(countLimit);
  countFile.files = [fakeFile(liujiBackup(tooManyRecords))];
  await fire(countFile, 'change');
  assert.match(countLimit.find('hub-reader-import-status').textContent, /数量超出安全上限/);
  assert.equal(countLimit.values.has(KEY), false);
  assert.equal(countLimit.writes.length, 0);

  const incomingHash = opsHash(['2026-12-12', 'cede', '割让'].join('\u001f'));
  const existingMarks = [];
  for (let index = 0; existingMarks.length < 2000; index += 1) {
    const candidate = index.toString(16).padStart(16, '0');
    if (candidate !== incomingHash) existingMarks.push(candidate);
  }
  const oldRaw = JSON.stringify({ version: 1, learned: existingMarks, reading: [], cursor: null });
  const markLimit = setup({ [KEY]: oldRaw });
  markLimit.render(input);
  const markFile = fileInput(markLimit);
  markFile.files = [fakeFile(liujiBackup({ '2026-12-12:cede': progressEntry('2026-12-12') }))];
  await fire(markFile, 'change');
  assert.match(markLimit.find('hub-reader-import-status').textContent, /超过本机标记上限/);
  assert.equal(markLimit.values.get(KEY), oldRaw);
  assert.equal(markLimit.writes.length, 0);

  const corruptRaw = '{broken';
  const corrupt = setup({ [KEY]: corruptRaw });
  corrupt.render(input);
  const corruptFile = fileInput(corrupt);
  corruptFile.files = [fakeFile(liujiBackup({ '2026-12-12:cede': progressEntry('2026-12-12') }))];
  await fire(corruptFile, 'change');
  assert.match(corrupt.find('hub-reader-import-status').textContent, /无法安全读取/);
  assert.equal(corrupt.values.get(KEY), corruptRaw);
  assert.equal(corrupt.writes.length, 0);
});

test('corrupt or foreign storage remains untouched and unavailable storage stays usable', () => {
  for (const corrupt of [
    '{broken',
    'null',
    '{"version":2}',
    JSON.stringify({ version: 1, learned: ['raw-word'], reading: [], cursor: null }),
  ]) {
    const app = setup({ [KEY]: corrupt });
    app.render(data());
    assert.match(app.find('hub-reader-notice').textContent, /原记录已保留/);
    app.button('标记已学 ＋').click();
    assert.equal(app.find('hub-reader-progress').children[1].value, 1);
    assert.equal(app.values.get(KEY), corrupt);
    assert.equal(app.writes.length, 0);
  }
  const app = setup({}, { failWrite: true });
  app.render(data());
  app.button('标记已学 ＋').click();
  assert.match(app.find('hub-reader-notice').textContent, /未能保存/);
  assert.equal(app.find('hub-reader-notice').hidden, false);
  const blocked = setup({}, { failRead: true });
  assert.doesNotThrow(() => blocked.render(data()));
});

test('section entrypoints, internal switching and repeated render do not accumulate handlers', () => {
  const app = setup();
  for (let n = 0; n < 5; n++) app.render(data(), 'knowledge');
  assert.equal(app.find('hub-reader-hero').hidden, true);
  assert.equal(app.find('hub-reader-news').hidden, true);
  app.button('六级英语').click();
  assert.equal(app.find('hub-reader-hero').hidden, false);
  const mark = app.button('标记已学 ＋');
  assert.equal(mark.listeners.click.length, 1);
  mark.click();
  assert.equal(app.writes.length, 1);
  app.button('AI 资讯').click();
  assert.equal(app.find('hub-reader-hero').hidden, true);
  assert.equal(app.find('hub-reader-news').hidden, false);
  assert.ok(app.button('AI 资讯').focused);
  app.render(data(), 'unknown');
  assert.equal(app.button('AI 资讯').attrs['aria-pressed'], 'true');
});

test('failed images degrade in place and history/count metadata reject malformed values', () => {
  const app = setup();
  const input = data();
  input.knowledge.history.push({ date: 'bad', count: 8 }, { date: '2026-12-12', count: -1 });
  input.knowledge.added = null;
  input.knowledge.pending = 0;
  app.render(input);
  const img = app.nodes().find((node) => node.tag === 'img');
  img.listeners.error[0]();
  assert.match(app.find('hub-reader-image').textContent, /图记暂时无法加载/);
  assert.equal(app.find('hub-reader-image').href, undefined);
  assert.equal(app.nodes().filter((node) => node.className === 'hub-reader-bar').length, 2);
  assert.match(app.find('hub-reader-knowledge-stats').textContent, /— 本期新增 0 待审/);
});

test('offline knowledge identifies the local archive and does not claim a cloud update', () => {
  const app = setup();
  const input = data();
  input.knowledge.origin = 'local';
  input.knowledge.error = '云端暂不可读，使用本地归档';
  app.render(input, 'knowledge');
  const dates = app.find('hub-reader-dates').textContent;
  assert.match(dates, /本机归档内容日期/);
  assert.match(dates, /云端最新状态尚未核验/);
  assert.doesNotMatch(dates, /云端内容日期|以下展示传入的云端/);
});

test('mark storage is bounded and strips foreign fields from otherwise valid records', () => {
  const ids = Array.from({ length: 2000 }, (_, i) => i.toString(16).padStart(16, '0'));
  const app = setup({
    [KEY]: JSON.stringify({
      version: 1,
      learned: ids,
      reading: [],
      cursor: { edition: ids[0], index: 0, rawText: 'private text' },
      rawArticle: 'private article',
    }),
  });
  app.render(data());
  app.button('标记已学 ＋').click();
  const raw = app.values.get(KEY),
    saved = JSON.parse(raw);
  assert.equal(saved.learned.length, 2000);
  assert.doesNotMatch(raw, /private|rawText|rawArticle/);
  assert.deepEqual(Object.keys(saved).sort(), ['cursor', 'learned', 'reading', 'version']);
  const oversized = setup({
    [KEY]: JSON.stringify({ version: 1, learned: [...ids, 'ffffffffffffffff'], reading: [], cursor: null }),
  });
  oversized.render(data());
  oversized.button('标记已学 ＋').click();
  assert.equal(oversized.writes.length, 0, 'oversized record is preserved for recovery');
});

test('sections are mutually exclusive, emit navigation only on interaction and support keyboard', () => {
  const app = setup();
  for (const section of ['english', 'news', 'knowledge']) {
    app.render(data(), section);
    assert.equal(app.find('hub-reader-hero').hidden, section !== 'english');
    assert.equal(app.find('hub-reader-reading').hidden, section === 'english');
    assert.equal(app.find('hub-reader-news').hidden, section !== 'news');
    assert.equal(app.find('hub-reader-knowledge').hidden, section !== 'knowledge');
  }
  assert.equal(app.events.length, 0);
  const english = app.button('六级英语');
  let prevented = false;
  english.listeners.keydown[0]({
    key: 'ArrowRight',
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(app.events.length, 1);
  assert.equal(app.events[0].type, 'ops-reader-section-change');
  assert.equal(app.events[0].detail.section, 'news');
  assert.equal(app.button('AI 资讯').attrs['aria-pressed'], 'true');
  assert.ok(app.button('AI 资讯').focused);
  assert.equal(app.writes.length, 0);
});

test('news pages and expandable summaries retain state through data refresh', () => {
  const app = setup();
  const input = data();
  input.news.items = Array.from({ length: 12 }, (_, i) => ({
    title: 'Article ' + i,
    summary: 'Complete summary ' + i,
    url: 'https://example.org/' + i,
  }));
  app.render(input, 'news');
  assert.equal(app.find('hub-reader-feed').children.length, 5);
  app.button('展开摘要 ↓').click();
  assert.equal(app.button('收起摘要 ↑').attrs['aria-expanded'], 'true');
  app.render(input);
  assert.equal(app.button('收起摘要 ↑').attrs['aria-expanded'], 'true');
  app.button('下一页 →').click();
  assert.match(app.find('hub-reader-feed').textContent, /Article 5/);
  assert.doesNotMatch(app.find('hub-reader-feed').textContent, /Article 0/);
  app.render(input);
  assert.match(app.find('hub-reader-feed').textContent, /Article 5/);
  app.button('下一页 →').click();
  assert.equal(app.find('hub-reader-feed').children.length, 2);
  assert.equal(app.button('下一页 →').disabled, true);
});

test('knowledge pages use actual source domains and valid counts', () => {
  const app = setup();
  const input = data();
  input.knowledge.items = Array.from({ length: 7 }, (_, i) => ({
    title: 'Entry ' + i,
    url: 'https://example.org/' + i,
  }));
  app.render(input, 'knowledge');
  assert.equal(app.find('hub-reader-entries').children.length, 6);
  assert.match(app.find('hub-reader-entries').textContent, /example.org/);
  app.button('下一页 →').click();
  assert.equal(app.find('hub-reader-entries').children.length, 1);
  assert.match(app.find('hub-reader-entries').textContent, /Entry 6/);
  assert.equal(app.button('下一页 →').disabled, true);
});

test('catalog GitHub repositories get a canonical direct analysis link and keep source, search and pages', () => {
  const app = setup();
  const input = data();
  const repeatedTitle = 'Distinctive Technical Repository Overview';
  input.knowledge.catalog = Array.from({ length: 7 }, (_, i) => ({
    title: i === 0 ? 'InsistGang/Analysis-Repo: ' + repeatedTitle : `Catalog entry ${i}`,
    summary: i === 0 ? `${repeatedTitle} — complete summary with details that remain intact.` : `Summary ${i}`,
    url: i === 0
      ? 'https://GitHub.com/InsistGang/Analysis-Repo?tab=readme%2Fprivate#details'
      : `https://example.org/article/${i}`,
    date: '2026-12-12',
    tags: ['technical'],
  }));
  app.render(input, 'knowledge');

  const first = app.find('hub-reader-entries').children[0];
  const firstLinks = walk(first).filter((node) => node.tag === 'a');
  assert.equal(first.children.find((node) => node.tag === 'h4').textContent, 'insistgang/analysis-repo');
  assert.match(first.children.find((node) => (node.className || '').includes('hub-reader-entry-summary')).textContent, /complete summary with details that remain intact/);
  assert.equal(firstLinks[0].textContent, '阅读分析 ↗');
  assert.equal(
    firstLinks[0].href,
    'https://insistgang.top/ai-knowledge-base/#read=' +
      encodeURIComponent('https://github.com/insistgang/analysis-repo')
  );
  assert.equal(firstLinks[1].textContent, '打开原始仓库 ↗');
  assert.equal(firstLinks[1].href, 'https://github.com/InsistGang/Analysis-Repo?tab=readme%2Fprivate#details');
  assert.doesNotMatch(firstLinks[0].href, /private|Distinctive|details/);
  for (const anchor of firstLinks) {
    assert.equal(anchor.target, '_blank');
    assert.equal(anchor.rel, 'noopener noreferrer');
  }

  const search = app.nodes().find((node) => node.attrs['aria-label'] === '搜索技术知识库');
  search.value = 'distinctive technical repository';
  search.listeners.input[0]();
  assert.equal(app.find('hub-reader-entries').children.length, 1);
  assert.equal(app.find('hub-reader-entries').children[0].children.find((node) => node.tag === 'h4').textContent, 'insistgang/analysis-repo');
  search.value = '';
  search.listeners.input[0]();
  app.button('下一页 →').click();
  assert.equal(app.find('hub-reader-entries').children.length, 1);
  assert.match(app.find('hub-reader-entries').textContent, /Catalog entry 6/);
});

test('catalog direct analysis link rejects noncanonical, non-HTTPS and credentialed GitHub URLs', () => {
  const app = setup();
  const input = data();
  input.knowledge.catalog = [
    { title: 'HTTP is not eligible', url: 'http://github.com/owner/repo' },
    { title: 'Nested path is not a repository root', url: 'https://github.com/owner/repo/issues' },
    { title: 'Lookalike host is not GitHub', url: 'https://github.com.evil.example/owner/repo' },
    { title: 'Credentials are not eligible', url: 'https://user@github.com/owner/repo' },
    { title: 'Nondefault port is not eligible', url: 'https://github.com:444/owner/repo' },
    { title: 'Ordinary source stays ordinary', url: 'https://example.org/article' },
    { title: 'Missing source uses honest fallback', summary: 'No source was supplied.' },
  ];
  app.render(input, 'knowledge');
  const entries = app.find('hub-reader-entries').children;
  assert.equal(entries.length, 6, 'six visible entries retain normal pagination');
  for (const entry of entries) {
    const anchors = walk(entry).filter((node) => node.tag === 'a');
    assert.equal(anchors.some((node) => node.textContent === '阅读分析 ↗'), false, entry.textContent);
  }
  assert.equal(walk(entries[0]).find((node) => node.tag === 'a').href, 'http://github.com/owner/repo');
  assert.equal(walk(entries[5]).find((node) => node.tag === 'a').href, 'https://example.org/article');
  assert.equal(app.button('下一页 →').disabled, false);
  app.button('下一页 →').click();
  assert.match(app.find('hub-reader-entries').textContent, /Missing source uses honest fallback/);
  assert.equal(walk(app.find('hub-reader-entries').children[0]).find((node) => node.tag === 'a').href, 'https://insistgang.top/ai-knowledge-base/');
});

test('daily news archives and the knowledge catalogue filter without rewriting source counts', () => {
  const app = setup(), input = data();
  const editions = [
    {date:'2026-12-12',items:[{title:'First',summary:'Cloud',source:'Vendor'}]},
    {date:'2026-12-08',items:[{title:'Earlier',summary:'Language',source:'Research'}]},
  ];
  input.news = {...editions[0],editions};
  input.knowledge.catalog = editions.map((d)=>({...d.items[0],date:d.date, tags:['article']}));
  app.render(input,'news');
  const byLabel = (name)=>app.nodes().find(n=>n.attrs['aria-label']===name);
  const issue = byLabel('选择 AI 日报日期');
  issue.value='all';issue.listeners.change[0]({target:issue});
  const keyword=byLabel('搜索资讯');
  keyword.value='ｅａｒｌｉｅｒ research'; keyword.listeners.input[0]();
  assert.match(app.find('hub-reader-feed').textContent,/Earlier/);
  assert.doesNotMatch(app.find('hub-reader-feed').textContent,/First/);
  app.render(input,'knowledge');
  const search=byLabel('搜索技术知识库');
  search.value='article cloud';search.listeners.input[0]();
  assert.match(app.find('hub-reader-entries').textContent,/First/);
  assert.doesNotMatch(app.find('hub-reader-entries').textContent,/Earlier/);
  assert.equal(input.knowledge.catalog.length,2);
  assert.equal(app.writes.length,0);
});
