const { test } = require('node:test');
const assert = require('node:assert/strict');
const { render } = require('../js/diary-progress.js');

class Element {
  constructor(tag) {
    this.tagName = tag;
    this.className = '';
    this.textContent = '';
    this.hidden = false;
    this.children = [];
    this.attributes = {};
    this.ownerDocument = { createElement: childTag => new Element(childTag) };
  }
  appendChild(child) { this.children.push(child); return child; }
  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    return child;
  }
  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  get firstChild() { return this.children[0] || null; }
}

const container = () => new Element('section');
const flatten = node => `${node.textContent || ''} ${node.children.map(flatten).join(' ')}`;

test('渲染规则计划与 AI 推断，并以北京时间显示时间且将外部文本作为文本处理', () => {
  const card = container();
  const shown = render(card, {
    date: '2026-12-30', slot: '20:00', updatedAt: '2026-12-30T07:20:00Z',
    mode: 'minimax', model: 'MiniMax-M3.1-Flash', summary: '核对今天的实际推进。',
    tasks: [
      { text: '<img src=x onerror=alert(1)>', status: 'doing', evidence: '论文记录中的一行原文' },
      { text: '没有原始依据', status: 'unknown', evidence: '' },
    ],
    next: '整理一条可核验记录。', nextAt: '2026-12-30T08:00:00Z', note: 'AI 状态需要人工核对。',
  }, '2026-12-30');
  const output = flatten(card);

  assert.equal(shown, true);
  assert.equal(card.hidden, false);
  assert.match(output, /AI 推断进度/);
  assert.match(output, /MiniMax-M3\.1-Flash/);
  assert.match(output, /状态由 AI 推断，尚未人工确认/);
  assert.match(output, /依据：论文记录中的一行原文/);
  assert.match(output, /暂无可核验证据/);
  assert.match(output, /2026-12-30 15:20 北京时间/);
  assert.match(output, /2026-12-30 16:00 北京时间/);
  assert.match(output, /<img src=x onerror=alert\(1\)>/);
  assert.equal(card.children.some(child => child.tagName === 'img'), false);

  const rulesCard = container();
  render(rulesCard, {
    date: '2026-12-30', mode: 'rules', summary: '按日记列出的计划。',
    tasks: [{ text: '阅读资料', status: 'todo' }], next: '继续阅读。',
  }, '2026-12-30');
  assert.match(flatten(rulesCard), /规则整理计划/);
  assert.match(flatten(rulesCard), /不代表已完成/);
  assert.match(flatten(rulesCard), /计划状态 · 待做/);
});

test('空结果标记进度暂缺，同时显示昨日 24:00 记录且不改动其日期', () => {
  const card = container();
  render(card, {
    date: '2026-12-30', slot: '10:00', mode: 'empty',
    summary: '', tasks: [], next: '', note: 'MiniMax 暂不可用。',
    previous: {
      date: '2026-12-29', slot: '24:00', updatedAt: '2026-12-29T16:10:00+08:00',
      mode: 'minimax', model: 'MiniMax-M3.1-Flash', summary: '昨日收尾。',
      tasks: [{ text: '检查复盘记录', status: 'done', evidence: '日志条目' }],
      next: '今天再核对。', nextAt: '', note: '',
    },
  }, '2026-12-30');
  const output = flatten(card);

  assert.equal(card.hidden, false);
  assert.match(output, /进度暂缺/);
  assert.match(output, /MiniMax 暂不可用/);
  assert.match(output, /查看昨日记录 · 2026-12-29/);
  assert.match(output, /昨日 · 2026-12-29/);
  assert.match(output, /24:00 · 当日日记收尾/);
  assert.match(output, /2026-12-29/);
  assert.doesNotMatch(output, /查看昨日记录 · 2026-12-30/);
});

test('today 字段缺失时仍可显示带日期的 previous disclosure', () => {
  const card = container();
  render(card, {
    date: '2026-12-30', mode: 'empty',
    previous: {
      date: '2026-12-29', slot: '24:00', mode: 'rules',
      summary: '昨日日记计划。', tasks: [], next: '下一步。',
    },
  }, '');

  assert.equal(card.hidden, false);
  assert.match(flatten(card), /查看昨日记录 · 2026-12-29/);
  assert.match(flatten(card), /规则整理计划/);
});

test('公开投影显示公开标签但不渲染任务 evidence', () => {
  const card = container();
  render(card, {
    public: true,
    date: '2026-12-30', mode: 'minimax', model: 'MiniMax-M3.1-Flash',
    summary: '公开进度摘要。', tasks: [
      { text: '已完成一项', status: 'done' },
      { text: '另一项推进中', status: 'doing', evidence: '不得公开的原始日记片段' },
    ],
    next: '公开的下一步。',
  }, '2026-12-30');
  const output = flatten(card);

  assert.match(output, /公开进度 · 只读/);
  assert.match(output, /AI 推断进度/);
  assert.match(output, /公开进度摘要/);
  assert.match(output, /公开的下一步/);
  assert.doesNotMatch(output, /不得公开的原始日记片段/);
  assert.doesNotMatch(output, /暂无可核验证据/);
});

test('缺少 snapshot 或只有无关日期时隐藏卡片', () => {
  const card = container();
  card.hidden = false;
  assert.equal(render(card, null, '2026-12-30'), false);
  assert.equal(card.hidden, true);
  assert.equal(card.children.length, 0);

  assert.equal(render(card, { date: '2026-12-28', mode: 'rules', summary: '旧记录。' }, '2026-12-30'), false);
  assert.equal(card.hidden, true);
});
