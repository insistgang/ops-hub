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
  const localStorage = {
    getItem(key) {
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
  return { window, container, values, writes, events, render, nodes, find, button };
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
