const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const read = name => fs.readFileSync(path.join(__dirname, '..', 'js', name), 'utf8');

function node(tag) {
  return {
    tag, className: '', textContent: '', hidden: false, title: '',
    children: [], style: {},
    appendChild(child) { this.children.push(child); return child; },
    querySelector(selector) {
      if (!selector.startsWith('.')) return null;
      return this.children.find(child => String(child.className).split(/\s+/).includes(selector.slice(1))) || null;
    },
    classList: { add() {}, remove() {}, toggle() {} },
  };
}

function makeDocument(ids) {
  const store = {};
  for (const id of ids) store[id] = node('div');
  // 与 index.html 一致：三个卡片初始带 hidden，渲染成功才解除
  for (const id of ['knowledge-projects', 'knowledge-finance', 'knowledge-energy']) {
    if (store[id]) store[id].hidden = true;
  }
  return {
    store,
    document: {
      readyState: 'complete',
      getElementById: id => store[id] || null,
      createElement: tag => node(tag),
      addEventListener() {},
    },
  };
}

function flatten(el) {
  let out = el.textContent || '';
  for (const child of el.children) out += ' ' + flatten(child);
  return out;
}

function run(file, globals, ids) {
  const { store, document } = makeDocument(ids);
  const window = { ...globals, addEventListener() {} };
  vm.runInNewContext(read(file), { document, window, location: { protocol: 'file:' }, Date, Math, Number });
  return store;
}

test('项目台账渲染卡片并原样转义名称', () => {
  const payload = {
    available: true,
    projects: {
      total: 2,
      truncated: false,
      items: [
        { name: '项目甲', relative: '03-Projects/项目甲', date_hint: null, updated: '2026-11-07T10:00+08:00', file_count: 13, summary: '一句话说明' },
        { name: '<img src=x onerror=alert(1)>', relative: '03-Projects/x.md', date_hint: '2026-10-31', updated: '2026-10-31T09:00+08:00', file_count: 1, summary: null },
      ],
    },
  };
  const ids = ['knowledge-projects', 'knowledge-projects-list', 'knowledge-projects-meta'];
  const store = run('knowledge-projects.js', { __OPS_KNOWLEDGE__: payload }, ids);

  assert.equal(store['knowledge-projects'].hidden, false);
  assert.equal(store['knowledge-projects-list'].children.length, 2);
  const text = flatten(store['knowledge-projects-list']);
  assert.match(text, /项目甲/);
  assert.match(text, /03-Projects\/项目甲/);
  assert.match(text, /<img src=x onerror=alert\(1\)>/, '外部文本必须原样作为文本渲染');
  assert.match(store['knowledge-projects-meta'].textContent, /2/);
});

test('项目台账无数据时整块隐藏', () => {
  const store = run('knowledge-projects.js', { __OPS_KNOWLEDGE__: { available: true, projects: { items: [] } } },
    ['knowledge-projects', 'knowledge-projects-list', 'knowledge-projects-meta']);
  assert.equal(store['knowledge-projects'].hidden, true);
});

test('财务投影渲染概况行与支出标签', () => {
  const payload = {
    available: true,
    finance: {
      month: '2026-11',
      file: '06-Growth/Finance/2026-11-financial-review.md',
      as_of: '消费截至 2026-11-07',
      summary: [
        { label: '已记录支出合计', amount_raw: '746.50', note: '共12笔' },
        { label: '当前可用现金', amount_raw: '43,014.00', note: '' },
      ],
      expenses: [{ label: '订阅AI', amount_raw: '468.00', note: 'DeepSeek 充值' }],
    },
  };
  const ids = ['knowledge-finance', 'knowledge-finance-head', 'knowledge-finance-asof',
    'knowledge-finance-rows', 'knowledge-finance-expenses', 'knowledge-finance-source'];
  const store = run('knowledge-finance.js', { __OPS_KNOWLEDGE__: payload }, ids);

  assert.equal(store['knowledge-finance'].hidden, false);
  assert.equal(store['knowledge-finance-rows'].children.length, 2);
  assert.equal(store['knowledge-finance-expenses'].children.length, 1);
  const text = flatten(store['knowledge-finance-rows']);
  assert.match(text, /746\.50/);
  assert.match(text, /43,014\.00/);
  assert.match(store['knowledge-finance-head'].textContent, /2026-11/);
});

test('财务投影无数据时整块隐藏', () => {
  const store = run('knowledge-finance.js', { __OPS_KNOWLEDGE__: { available: true, finance: { summary: [] } } },
    ['knowledge-finance', 'knowledge-finance-head', 'knowledge-finance-asof',
      'knowledge-finance-rows', 'knowledge-finance-expenses', 'knowledge-finance-source']);
  assert.equal(store['knowledge-finance'].hidden, true);
});

test('日记精力渲染三项指标与七天条形', () => {
  const day = (date, score) => ({
    date,
    file: `01-Daily/2026-11/${date}.md`,
    metrics: { 精力: { score, scale: 10, basis: '' }, 情绪: { score, scale: 10, basis: '' }, 专注: { score, scale: 10, basis: '' } },
    extra: {},
  });
  const payload = { available: true, energy: { days: [day('2026-11-07', 7.8), day('2026-11-06', 6.5)] } };
  const ids = ['knowledge-energy', 'knowledge-energy-label', 'knowledge-energy-rows',
    'knowledge-energy-extra', 'knowledge-energy-source'];
  const store = run('knowledge-energy.js', { __OPS_KNOWLEDGE__: payload }, ids);

  assert.equal(store['knowledge-energy'].hidden, false);
  assert.equal(store['knowledge-energy-rows'].children.length, 3, '三个指标各一行');
  const firstRow = store['knowledge-energy-rows'].children[0];
  assert.equal(firstRow.children[0].textContent, '精力');
  assert.equal(firstRow.children[2].children.length, 2, '两天两根条形');
  assert.match(store['knowledge-energy-label'].textContent, /最近 2 天/);
});

test('日记精力优先用公开快照，且无数据时隐藏', () => {
  const ids = ['knowledge-energy', 'knowledge-energy-label', 'knowledge-energy-rows',
    'knowledge-energy-extra', 'knowledge-energy-source'];
  const publicData = { days: [{ date: '2026-11-07', metrics: { 精力: { score: 5, scale: 10, basis: '' } }, extra: {} }] };
  const shown = run('knowledge-energy.js', { __OPS_PUBLIC_ENERGY__: publicData }, ids);
  assert.equal(shown['knowledge-energy'].hidden, false);
  assert.match(shown['knowledge-energy-label'].textContent, /最近 1 天/);

  const hidden = run('knowledge-energy.js', {}, ids);
  assert.equal(hidden['knowledge-energy'].hidden, true);
});

test('日记状态作为账户参考展示日期与原始分数，不写入手动评分', () => {
  const ids = ['knowledge-energy', 'knowledge-energy-label', 'knowledge-energy-rows',
    'knowledge-energy-extra', 'knowledge-energy-source', 'physicalScore', 'emotionalScore', 'focusScore', 'meaningScore'];
  const { store, document } = makeDocument(ids);
  for (const id of ['physicalScore', 'emotionalScore', 'focusScore', 'meaningScore']) {
    store[id].textContent = '手动 6';
    store[id].parentElement = node('button');
  }
  const window = { __OPS_PUBLIC_ENERGY__: { days: [{ date: '2026-11-07', metrics: {
    精力: { score: 7, scale: 10 }, 情绪: { score: 8, scale: 10 }, 专注: { score: 6, scale: 10 },
  }, extra: {} }] }, addEventListener() {} };
  vm.runInNewContext(read('knowledge-energy.js'), { document, window, location: { protocol: 'file:' }, Date, Math, Number });
  assert.match(flatten(store.emotionalScore.parentElement), /日记情绪.*8\/10.*2026-11-07/);
  assert.match(flatten(store.focusScore.parentElement), /日记专注.*6\/10.*2026-11-07/);
  assert.match(flatten(store.physicalScore.parentElement), /日记整体精力.*7\/10.*2026-11-07/);
  assert.equal(store.meaningScore.parentElement.children.length, 0, '没有对应日记指标的推进账户不应被推断');
  for (const id of ['physicalScore', 'emotionalScore', 'focusScore', 'meaningScore']) assert.equal(store[id].textContent, '手动 6');
});

test('无手动评分时四维卡只读回退到最近日记分数并标注来源日期', () => {
  const ids = ['knowledge-energy', 'knowledge-energy-label', 'knowledge-energy-rows',
    'knowledge-energy-extra', 'knowledge-energy-source', 'physicalScore', 'emotionalScore', 'focusScore', 'meaningScore'];
  const { store, document } = makeDocument(ids);
  for (const id of ['physicalScore', 'emotionalScore', 'focusScore', 'meaningScore']) {
    const button = node('button');
    const badge = node('span');
    badge.className = 'trend-badge';
    badge.textContent = '尚未记录';
    button.appendChild(badge);
    store[id].textContent = '—';
    store[id].dataset = {};
    store[id].parentElement = button;
  }
  const window = { __OPS_PUBLIC_ENERGY__: { days: [{ date: '2026-11-07', metrics: {
    精力: { score: 7, scale: 10 }, 情绪: { score: 8, scale: 10 }, 专注: { score: 6, scale: 10 },
  }, extra: {} }] }, addEventListener() {} };
  vm.runInNewContext(read('knowledge-energy.js'), { document, window, location: { protocol: 'file:' }, Date, Math, Number });
  assert.equal(store.physicalScore.textContent, '7/10');
  assert.equal(store.physicalScore.dataset.source, 'diary');
  assert.equal(store.emotionalScore.textContent, '8/10');
  assert.equal(store.focusScore.textContent, '6/10');
  assert.equal(store.physicalScore.parentElement.querySelector('.trend-badge').textContent, '日记参考 · 2026-11-07');
  assert.equal(store.meaningScore.textContent, '—', '主线推进无日记对应指标，不得推断');
  assert.equal(
    store.physicalScore.parentElement.children.filter(child => child.className === 'diary-account-reference').length,
    0,
    '回退展示不应再重复追加日记参考行'
  );
});

test('私有日记优先，缺少的评分不推断也不请求公开快照', () => {
  const ids = ['knowledge-energy', 'knowledge-energy-label', 'knowledge-energy-rows',
    'knowledge-energy-extra', 'knowledge-energy-source', 'physicalScore', 'emotionalScore', 'focusScore'];
  const { store, document } = makeDocument(ids);
  for (const id of ['physicalScore', 'emotionalScore', 'focusScore']) store[id].parentElement = node('button');
  const day = { date: '2026-11-07', metrics: { 情绪: { score: 4, scale: 10 } }, extra: {} };
  const window = { __OPS_KNOWLEDGE__: { available: true, energy: { days: [day] } }, addEventListener() {} };
  let requested = false;
  vm.runInNewContext(read('knowledge-energy.js'), { document, window, location: { protocol: 'https:' }, Date, Math, Number,
    fetch() { requested = true; throw new Error('不应请求公开数据覆盖私有快照'); } });
  assert.equal(requested, false);
  assert.match(flatten(store.emotionalScore.parentElement), /日记情绪.*4\/10/);
  assert.equal(store.physicalScore.parentElement.children.length, 0);
  assert.equal(store.focusScore.parentElement.children.length, 0);
});

test('日记卡放入四账户区域，原生工作区延迟就绪时也能重新定位', () => {
  const ids = ['knowledge-energy', 'knowledge-energy-label', 'knowledge-energy-rows',
    'knowledge-energy-extra', 'knowledge-energy-source', 'energyOverview'];
  const { store, document } = makeDocument(ids);
  const listeners = {};
  const window = { addEventListener(type, fn) { listeners[type] = fn; } };
  vm.runInNewContext(read('knowledge-energy.js'), { document, window, location: { protocol: 'file:' }, Date, Math, Number });
  let placed = null;
  store.energyOverview.nextElementSibling = {
    classList: { contains: value => value === 'accounts-grid' },
    insertAdjacentElement(where, element) { placed = [where, element]; },
  };
  listeners['ops:vitaflow-ready']();
  assert.equal(placed[0], 'afterend');
  assert.equal(placed[1], store['knowledge-energy']);
});

const WORKBENCH_IDS = [
  'workbench-card', 'workbench-date', 'workbench-action', 'workbench-source', 'workbench-alternatives',
  'workbench-project', 'workbench-project-title', 'workbench-project-milestone', 'workbench-project-blockers',
  'workbench-project-next', 'workbench-timeline-wrap', 'workbench-timeline',
  'workbench-wechat-wrap', 'workbench-wechat-meta', 'workbench-wechat-list', 'workbench-warning',
];

test('行动工作台渲染下一步、项目状态、时间线与微信摘要并转义外部文本', () => {
  const payload = {
    available: true,
    workbench: {
      date: '2026-12-26',
      next_action: {
        action: '只推进第三章 <img src=x onerror=alert(1)>',
        source_label: '今日计划',
        source_path: '01-Daily/今日计划/2026-12-26-0900.md',
        alternatives: [{ source_label: 'TODO 唯一 WIP', action: '把规则移植进 OPS' }],
      },
      project_status: {
        state: 'ready', title: '大论文', phase: 'IMPLEMENT', modified: '2026-11-27',
        milestone: 'M4 自采数据与类别验收', blockers: ['剩余段待查项（待处理）'], next_action: '完成第三章',
      },
      timeline: { entries: [{ time: '09:10', text: '整理补充验证记录' }] },
      wechat: { is_current: true, covered_through: '2026-12-26 00:10:00', daily_facts: ['微信事实'], current_actions: [] },
      warnings: ['微信摘要：测试提示'],
    },
  };
  const store = run('workbench-today.js', { __OPS_KNOWLEDGE__: payload }, WORKBENCH_IDS);

  assert.equal(store['workbench-card'].hidden, false);
  assert.match(store['workbench-action'].textContent, /只推进第三章/);
  assert.match(store['workbench-source'].textContent, /今日计划/);
  assert.equal(store['workbench-alternatives'].children.length, 1);
  assert.equal(store['workbench-project'].hidden, false);
  assert.match(store['workbench-project-milestone'].textContent, /M4/);
  assert.equal(store['workbench-timeline'].children.length, 1);
  assert.match(store['workbench-wechat-meta'].textContent, /2026-12-26 00:10:00/);
  assert.match(store['workbench-warning'].textContent, /测试提示/);
});

test('行动工作台缺少工作台投影时整卡隐藏', () => {
  const store = run('workbench-today.js', { __OPS_KNOWLEDGE__: { available: true } }, WORKBENCH_IDS);
  assert.equal(store['workbench-card'].hidden, true);
});
