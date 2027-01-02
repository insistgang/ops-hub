const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../js/hub-native.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../css/hub-native.css'), 'utf8');

class Element {
  constructor(tag = 'div', id = '', className = '') {
    this.tagName = tag.toUpperCase();
    this.id = id;
    this.className = className;
    this.childNodes = [];
    this.parentNode = null;
    this.dataset = {};
    this.attributes = {};
    this.hidden = false;
    this.open = false;
    this.listeners = {};
    this._text = '';
    this.classList = {
      add: (...names) => {
        this.className = [...new Set([...this.className.split(/\s+/), ...names])].filter(Boolean).join(' ');
      },
      contains: (name) => this.className.split(/\s+/).includes(name),
    };
  }
  get children() {
    return this.childNodes;
  }
  get firstChild() {
    return this.childNodes[0] || null;
  }
  get lastElementChild() {
    return this.childNodes.at(-1) || null;
  }
  get nextSibling() {
    return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] || null;
  }
  get nextElementSibling() {
    return this.nextSibling;
  }
  get textContent() {
    return this._text + this.children.map((child) => child.textContent).join('');
  }
  set textContent(text) {
    this._text = String(text);
    this.childNodes.forEach((child) => {
      child.parentNode = null;
    });
    this.childNodes = [];
  }
  appendChild(child) {
    return this.insertBefore(child, null);
  }
  insertBefore(child, reference) {
    if (child === reference) return child;
    if (child.parentNode) child.parentNode.childNodes.splice(child.parentNode.childNodes.indexOf(child), 1);
    const index = reference ? this.childNodes.indexOf(reference) : this.childNodes.length;
    assert.ok(index >= 0, 'reference must be an existing child');
    this.childNodes.splice(index, 0, child);
    child.parentNode = this;
    return child;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  addEventListener(type, callback) {
    (this.listeners[type] ||= []).push(callback);
  }
  fire(type, target = this) {
    for (const callback of this.listeners[type] || []) callback({ target });
  }
  matches(selector) {
    if (selector.startsWith('#')) return this.id === selector.slice(1);
    if (selector.startsWith('.')) return this.classList.contains(selector.slice(1));
    const attribute = selector.match(/^\[data-([\w-]+)="([^"]+)"\]$/);
    if (attribute)
      return this.dataset[attribute[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase())] === attribute[2];
    return this.tagName.toLowerCase() === selector.toLowerCase();
  }
  querySelectorAll(selector) {
    if (selector.startsWith(':scope > '))
      return this.children.filter((child) => child.matches(selector.slice(9)));
    return this.children.flatMap((child) => [
      ...(child.matches(selector) ? [child] : []),
      ...child.querySelectorAll(selector),
    ]);
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
  closest(selector) {
    for (let node = this; node; node = node.parentNode) if (node.matches(selector)) return node;
    return null;
  }
}

function setup() {
  const page = new Element('body');
  const add = (parent, tag, id, className, text) => {
    const node = new Element(tag, id, className);
    if (text != null) node.textContent = text;
    parent.appendChild(node);
    return node;
  };
  const finance = add(page, 'section', 'tab-finance');
  const review = add(finance, 'div', 'knowledge-finance');
  add(review, 'h3', 'knowledge-finance-head', '', '知识库月度财务 · 2026-10');
  add(review, 'p', 'knowledge-finance-asof', '', '截至 2026-10-31');
  const amount = add(review, 'span', 'history-amount', '', 'amount-unchanged');
  const ledger = add(finance, 'div', 'finance-native');
  const financeHeading = add(ledger, 'header', '', 'finance-heading');
  add(financeHeading, 'h2', 'finance-app-heading', '', '财务工作区');
  const access = add(ledger, 'p', 'finance-access-note', '', '原接口访问说明');
  const overview = add(ledger, 'section', 'finance-panel-overview');
  const balance = add(overview, 'div', '', 'finance-balance');
  const kpis = add(overview, 'div', '', 'finance-overview-kpis');
  add(kpis, 'article', 'income-card');
  const expense = add(kpis, 'article', 'expense-card');
  const ledgerValue = add(expense, 'strong', 'finance-kpi-expense', '', 'live-amount-unchanged');

  const vita = add(page, 'section', 'tab-vitaflow');
  const vitaHeading = add(vita, 'div', '', 'vitaflow-heading');
  const sourceNote = add(vitaHeading, 'p', 'vitaflow-source', '', '原日程来源说明');
  add(vita, 'nav', '', 'vitaflow-navigation');
  const connection = add(vita, 'details', '', 'vitaflow-connection');
  add(connection, 'summary', '', '', '同步与数据设置');
  const key = add(connection, 'input', 'vitaflow-key');
  key.value = 'secret-must-not-be-read';
  add(vita, 'p', 'vitaflow-status', '', '原控制器状态');
  const publicData = add(vita, 'section', 'public-vita');
  const publicRow = add(publicData, 'p', '', '', 'public-reference-unchanged');
  add(vita, 'section', 'diary-todos');
  const energyReference = add(vita, 'div', 'knowledge-energy');
  energyReference.hidden = true;
  const native = add(vita, 'div', 'vitaflow-native');
  const main = add(native, 'div', 'mainPage', 'container');
  const header = add(main, 'header', '', 'app-header');
  add(main, 'div', '', 'user-profile');
  const energy = add(main, 'div', 'energyOverview', 'section-heading');
  const accounts = add(main, 'div', '', 'accounts-grid');
  const account = add(accounts, 'button', 'account-button', 'account-card');
  add(main, 'div', 'dailyPlan', 'section-heading');
  const row = add(main, 'div', '', 'row-split');
  const calendarPanel = add(row, 'div', '', 'calendar-panel');
  const monthButton = add(calendarPanel, 'button', 'month-next');
  const todoInput = add(row, 'input', 'todoInput');
  todoInput.value = 'unsaved-text';
  add(main, 'div', '', 'stats-grid');
  const kanban = add(main, 'div');
  const responsive = add(kanban, 'div', '', 'responsive-grid');
  add(responsive, 'div', 'todoKanbanPending');
  const trends = add(main, 'div', 'energyTrends', 'dashboard-section');
  const canvas = add(trends, 'canvas', 'physicalTrendChart');
  const emotionSection = add(main, 'div');
  const emotion = add(emotionSection, 'div', '', 'emotion-layout');
  add(emotion, 'div', 'emotionBoard');
  add(main, 'div', '', 'goal-section');
  const creative = add(main, 'div', 'creativeSpace', 'media-section');
  const media = add(creative, 'button', '', 'media-card');
  const learning = add(main, 'div', '', 'media-section');
  add(learning, 'h3', '', 'panel-title', '学习工具');
  const timer = add(main, 'div', '', 'calendar-panel');
  add(timer, 'div', 'pomodoroGrid');
  const weekly = add(main, 'div', '', 'calendar-panel');
  add(weekly, 'div', 'reviewList');

  const weight = add(page, 'section', 'tab-weight');
  add(weight, 'h2', 'weight-title', '', '旧体重标题');
  const groupNav = add(weight, 'button');
  groupNav.dataset.weightView = 'groups';
  const weightNative = add(weight, 'div', 'weight-native');
  const weightContent = add(weightNative, 'div', '', 'weight-native-content');
  const weightForm = add(weightContent, 'form', 'weight-record-form');
  const groups = add(weightContent, 'section', 'weight-groups');
  const events = {},
    observers = [];
  const document = {
    readyState: 'complete',
    getElementById: (id) => page.querySelector('#' + id),
    createElement: (tag) => new Element(tag),
    addEventListener() {},
  };
  const summary = { storage: 'browser', conflict: false, error: '' };
  const window = {
    document,
    OpsVitaFlowNative: { isReady: () => true, getSummary: () => summary },
    addEventListener: (name, callback) => {
      (events[name] ||= []).push(callback);
    },
    dispatchEvent: (event) => {
      for (const callback of events[event.type] || []) callback(event);
    },
    Event: class Event {
      constructor(type) {
        this.type = type;
      }
    },
    MutationObserver: class MutationObserver {
      constructor(callback) {
        this.callback = callback;
      }
      observe(target, options) {
        observers.push({ target, options, callback: this.callback });
      }
    },
  };
  for (const name of ['localStorage', 'sessionStorage', 'indexedDB', 'fetch'])
    Object.defineProperty(window, name, {
      get() {
        throw new Error(name + ' is forbidden in presentation code');
      },
    });
  vm.runInNewContext(source, { window, document });
  const get = (id) => document.getElementById(id);
  const emit = (type) => window.dispatchEvent({ type });
  const mutate = (target, type = 'childList') => {
    for (const observation of observers) {
      if (
        observation.options[type] &&
        (observation.target === target ||
          (observation.options.subtree && target.closest('#' + observation.target.id)))
      )
        observation.callback();
    }
  };
  return {
    page,
    get,
    window,
    emit,
    mutate,
    summary,
    review,
    amount,
    ledger,
    ledgerValue,
    overview,
    balance,
    kpis,
    expense,
    access,
    connection,
    sourceNote,
    key,
    publicData,
    publicRow,
    main,
    header,
    energy,
    accounts,
    account,
    row,
    calendarPanel,
    monthButton,
    todoInput,
    trends,
    canvas,
    creative,
    media,
    groupNav,
    groups,
    weightForm,
  };
}

test('ledger precedes collapsed dated history and retains the original value nodes', () => {
  const app = setup();
  const history = app.get('knowledge-finance-card');
  assert.equal(app.get('tab-finance').children[0], app.ledger);
  assert.equal(app.ledger.nextElementSibling, history);
  assert.equal(history.open, false);
  assert.equal(app.review.parentNode, history);
  assert.match(history.querySelector('summary').textContent, /历史月度复盘.*2026-10.*2026-10-31.*历史参考/);
  assert.equal(app.get('history-amount'), app.amount);
  assert.equal(app.ledgerValue.textContent, 'live-amount-unchanged');
});

test('history updates preserve expansion and reflect unavailable projections', () => {
  const app = setup();
  const history = app.get('knowledge-finance-card');
  history.open = true;
  app.get('knowledge-finance-head').textContent = '知识库月度财务 · 2026-11';
  app.get('knowledge-finance-asof').textContent = '截至 2026-11-30';
  app.emit('ops:knowledge-updated');
  assert.match(history.querySelector('summary').textContent, /2026-11.*2026-11-30/);
  assert.equal(history.open, true);
  app.review.hidden = true;
  app.mutate(app.review, 'attributes');
  assert.equal(history.hidden, true);
  app.review.hidden = false;
  app.mutate(app.review, 'attributes');
  assert.equal(history.hidden, false);
});

test('period income and expense precede the asset snapshot with expense first in natural DOM order', () => {
  const app = setup();
  assert.equal(app.overview.children[0], app.kpis);
  assert.equal(app.kpis.nextElementSibling, app.balance);
  assert.equal(app.kpis.children[0], app.expense);
  assert.equal(app.get('finance-kpi-expense'), app.ledgerValue);
  assert.equal(app.access.parentNode, app.get('hub-native-finance-access'));
  assert.equal(app.ledger.lastElementChild, app.get('hub-native-finance-access'));
  assert.equal(app.access.textContent, '原接口访问说明');
});

test('collapsed historical summary extracts the date without echoing the long source narrative', () => {
  const app = setup();
  app.get('knowledge-finance-asof').textContent = '截至 2026-11-30；完整原文口径与金额说明保留在内部';
  app.emit('ops:knowledge-updated');
  const summary = app.get('knowledge-finance-card').querySelector('summary').textContent;
  assert.match(summary, /截至 2026-11-30/);
  assert.doesNotMatch(summary, /金额说明|完整原文/);
  assert.match(app.get('knowledge-finance-asof').textContent, /完整原文口径/);
});

test('today and operational tools precede independent read-only projections without replacing controls', () => {
  const app = setup();
  assert.equal(app.get('vitaflow-status').parentNode, app.get('hub-native-vita-status'));
  assert.equal(app.get('hub-native-vita-status').nextElementSibling, app.get('vitaflow-native'));
  assert.deepEqual(
    app.main.children.slice(0, 5).map((node) => node.id || node.className),
    ['dailyPlan', 'row-split', 'energyOverview', 'accounts-grid', 'creativeSpace']
  );
  assert.equal(app.get('todoInput'), app.todoInput);
  assert.equal(app.todoInput.value, 'unsaved-text');
  assert.equal(app.account.parentNode, app.accounts);
  assert.equal(app.media.parentNode, app.creative);
  assert.equal(app.publicData.parentNode, app.get('hub-native-public-vita'));
  assert.equal(app.get('hub-native-public-vita').open, false);
  assert.equal(app.publicRow.textContent, 'public-reference-unchanged');
  assert.equal(app.get('tab-vitaflow').lastElementChild, app.connection);
  assert.notEqual(app.sourceNote.parentNode, app.connection);
  assert.equal(app.sourceNote.textContent, '原日程来源说明');
  assert.equal(app.key.value, 'secret-must-not-be-read');
  assert.equal(app.calendarPanel.parentNode, app.get('hub-native-vita-calendar'));
  assert.equal(app.get('month-next'), app.monthButton);
});

test('secondary tools fold while navigation targets and chart nodes remain intact', () => {
  const app = setup();
  const details = app.get('hub-native-vita-trends');
  assert.equal(details.parentNode, app.trends);
  assert.equal(app.get('physicalTrendChart'), app.canvas);
  assert.equal(app.canvas.parentNode, details);
  assert.equal(details.open, false);
  assert.equal(app.get('hub-native-vita-media-0').querySelector('summary').textContent, '学习工具按需展开');
  const emotionsFold = app.get('hub-native-vita-emotions');
  assert.match(emotionsFold.querySelector('summary').textContent, /情绪状态与波动记录/);
  assert.equal(emotionsFold.open, false);
  const reviewFold = app.get('hub-native-vita-review');
  assert.ok(reviewFold, 'review section must be foldable');
  assert.equal(app.get('reviewList').closest('details'), reviewFold);
  assert.equal(reviewFold.open, false);
  assert.equal(emotionsFold.parentNode, app.get('hub-native-vita-tools'));
  assert.equal(reviewFold.parentNode, app.get('hub-native-vita-tools'));
  assert.equal(app.get('hub-native-vita-statistics').parentNode, app.get('hub-native-vita-tools'));
  assert.equal(app.get('hub-native-vita-tools').parentNode, app.main);
  reviewFold.open = true;
  assert.equal(app.get('reviewList').closest('details').open, true);
  let resizes = 0;
  app.window.addEventListener('resize', () => {
    resizes += 1;
  });
  details.open = true;
  app.main.fire('toggle', details);
  assert.equal(resizes, 1);
});

test('browser, private, conflict and error modes stay distinct without reading credentials or storage', () => {
  const app = setup();
  const badge = app.get('hub-native-vita-mode');
  assert.match(badge.textContent, /本浏览器记录.*保存在当前浏览器/);
  app.summary.storage = 'server';
  app.emit('ops:vitaflow-data');
  assert.match(badge.textContent, /私有同步记录.*公开快照只读/);
  app.summary.conflict = true;
  app.emit('ops:vitaflow-data');
  assert.match(badge.textContent, /同步差异待核对.*先核对差异/);
  app.summary.conflict = false;
  app.summary.error = 'source error';
  app.emit('ops:vitaflow-data');
  assert.match(badge.textContent, /记录读取待核对.*原记录已保留/);
  assert.equal(app.key.value, 'secret-must-not-be-read');
});

test('repeated native events are idempotent and groups remain reachable through their original navigation', () => {
  const app = setup();
  const count = app.page.querySelectorAll('details').length;
  app.get('hub-native-vita-trends').open = true;
  app.emit('ops:finance-data');
  app.emit('ops:weight-ready');
  app.emit('ops:vitaflow-ready');
  assert.equal(app.page.querySelectorAll('details').length, count);
  assert.equal(app.get('hub-native-vita-trends').open, true);
  app.groupNav.fire('click');
  assert.equal(app.get('hub-native-weight-groups').open, true);
  assert.equal(app.groups.parentNode, app.get('hub-native-weight-groups'));
  assert.equal(app.get('weight-record-form'), app.weightForm);
});

test('native ready relocation cannot leave the diary projection outside its collapsed reference', () => {
  const app = setup();
  const reference = app.get('knowledge-energy');
  app.main.insertBefore(reference, app.creative);
  app.emit('ops:vitaflow-ready');
  const wrapper = app.get('hub-native-energy-reference');
  assert.equal(reference.parentNode, wrapper);
  assert.equal(wrapper.parentNode, app.get('tab-vitaflow'));
  assert.equal(wrapper.open, false);
});

test('native presentation uses hub tokens and avoids unscoped document-wide style rules', () => {
  assert.match(css, /--hub-native-radius/);
  assert.match(css, /var\(--hub-text\)/);
  assert.match(css, /font-size: 30px/);
  assert.match(css, /@media \(max-width: 640px\)/);
  assert.doesNotMatch(css, /(?:^|\})\s*(?:html|body|\*)\s*\{/);
  assert.doesNotMatch(
    source,
    /\.(?:innerHTML|outerHTML)\s*=|\b(?:fetch|localStorage|sessionStorage|indexedDB)\s*[.(]/
  );
});
