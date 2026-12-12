import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { buildNative } from '../build-native.mjs';
import { syntheticFinanceData } from './fixtures.mjs';

const built = buildNative();

test('income history keeps unknown distinct from a recorded zero', () => {
  const model = {};
  vm.createContext(model);
  vm.runInContext(built.model, model);

  const data = syntheticFinanceData();
  const known = model.incomeHistoryRows(data);
  assert.deepEqual(Array.from(known, row => [row.period, row.income]), [['2026-02', 80], ['2026-03', 100]]);

  data.monthlySummaries[0].income = 0;
  data.monthlySummaries[0].incomeRecordStatus = 'recorded';
  assert.equal(model.incomeHistoryRows(data)[0].income, 0);

  data.monthlySummaries[0].incomeRecordStatus = 'unrecorded';
  data.monthlySummaries[0].incomeCoverage = 'complete';
  assert.equal(model.incomeHistoryRows(data)[0].income, null);

  data.monthlySummaries[0].income = 12;
  data.monthlySummaries[0].incomeCoverage = 'partial';
  assert.equal(model.incomeHistoryRows(data)[0].income, 12, 'known partial income remains visible as an incomplete amount');
});

test('native history chart and shortcuts are responsive and keyboard reachable', () => {
  assert.match(built.html, /id="finance-income-history-chart"[^>]*role="img"/);
  assert.match(built.html, /id="finance-income-history-jumps"[^>]*role="group"[^>]*aria-label=/);
  assert.match(built.html, /id="finance-income-empty-jumps"[^>]*role="group"[^>]*aria-label=/);
  assert.match(built.css, /@media \(max-width:640px\)/);
  assert.match(built.css, /finance-income-history-chart\{height:185px/);
});

function mount(host = {}) {
  const fields = new Map(), panels = [], tabs = [], periods = [], values = [], dynamic = [], charts = [];
  const frames = [], events = [], requests = [], chartInstances = [], windowEvents = {};
  let hashChanges = 0;
  let root;
  class Element {
    constructor(id = '', attrs = '') {
      this.id = id; this.children = []; this.style = {}; this.listeners = {}; this.dataset = {}; this.attrs = {};
      this.value = ''; this.disabled = false; this.hidden = /\shidden(?:\s|>|$)/.test(attrs); this.markup = '';
      const classes = new Set();
      this.classList = {
        add: (...items) => items.forEach(item => classes.add(item)),
        remove: (...items) => items.forEach(item => classes.delete(item)),
        toggle: (item, force) => force ? classes.add(item) : classes.delete(item),
        contains: item => classes.has(item)
      };
      for (const match of attrs.matchAll(/(data-[\w-]+)="([^"]*)"/g))
        this.dataset[match[1].slice(5).replace(/-([a-z])/g, (_, char) => char.toUpperCase())] = match[2];
    }
    set innerHTML(value) { this.markup = String(value); this.children = []; }
    get innerHTML() { return this.markup; }
    set innerText(value) { this.textContent = String(value); }
    get innerText() { return this.textContent || ''; }
    setAttribute(name, value) { this.attrs[name] = String(value); }
    getAttribute(name) { return this.attrs[name] ?? null; }
    addEventListener(type, listener) { this.listeners[type] = listener; }
    appendChild(element) { this.children.push(element); return element; }
    remove() {}
    focus() { this.focused = true; }
    closest(selector) { return selector === '[data-finance-tab]' && this.dataset.financeTab ? this : null; }
    scrollIntoView() {}
    get offsetParent() {
      if (!root || root.hidden) return null;
      if (this.panel && panels.find(panel => panel.dataset.financePanel === this.panel)?.hidden) return null;
      return root;
    }
  }
  root = new Element('finance-native');
  root.hidden = true;
  for (const match of built.html.matchAll(/<[^>]+\bid="([^"]+)"[^>]*>/g)) {
    const element = new Element(match[1], match[0]);
    fields.set(element.id, element);
    if ('financePanel' in element.dataset) panels.push(element);
    if ('financeTab' in element.dataset) tabs.push(element);
    if ('financePeriod' in element.dataset) periods.push(element);
    if (/data-finance-value(?:\s|>)/.test(match[0])) values.push(element);
    if (/data-finance-dynamic(?:\s|>)/.test(match[0])) dynamic.push(element);
    if (/class="[^"]*finance-chart/.test(match[0])) charts.push(element);
  }
  for (const panel of built.html.matchAll(/<section[^>]+data-finance-panel="([^"]+)"[^>]*>([\s\S]*?)<\/section>/g))
    for (const id of panel[2].matchAll(/\bid="([^"]+)"/g)) fields.get(id[1]).panel = panel[1];
  root.querySelector = selector => selector.startsWith('#') ? fields.get(selector.slice(1)) || null : null;
  root.querySelectorAll = selector => ({
    '[data-finance-panel]': panels,
    '[data-finance-tab]': tabs,
    '[data-finance-period]': periods,
    '[data-finance-value]': values,
    '[data-finance-dynamic]': dynamic,
    '.finance-chart': charts
  }[selector] || []);
  root.addEventListener = Element.prototype.addEventListener;

  const realDocument = { getElementById: id => id === root.id ? root : null, createElement: () => new Element(), head: { appendChild() {} } };
  for (const element of fields.values()) element.ownerDocument = realDocument;
  const context = {
    document: realDocument, URL, Date, Math, AbortController,
    console: { log() {}, warn() {}, error() {} },
    location: { hash: '#host-unchanged', protocol: 'https:', hostname: '' },
    history: { replaceState() { hashChanges++; } }, scrollTo() {}, scrollY: 0,
    matchMedia: () => ({ matches: true }),
    requestAnimationFrame(callback) { frames.push(callback); return frames.length; },
    setTimeout: () => 1, clearTimeout() {},
    addEventListener(type, callback) { (windowEvents[type] ||= []).push(callback); },
    dispatchEvent(event) { events.push(event); for (const callback of windowEvents[event.type] || []) callback(event); },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
    getComputedStyle: () => ({ getPropertyValue: () => '#334455' }),
    fetch: async (url, options) => { requests.push({ url, options }); return context.reply(url, options); },
    reply: async () => ({ ok: false, status: 401, json: async () => ({}) }),
    echarts: { version: '5.4.3', init(element) {
      const listeners = {};
      const chart = {
        element, options: null, disposed: false, paints: 0,
        setOption(options) {
          const prior = this.options || {};
          this.options = { ...prior, ...options };
          if (Array.isArray(options.series) && Array.isArray(prior.series))
            this.options.series = options.series.map((series, index) => ({ ...prior.series[index], ...series, label: { ...prior.series[index]?.label, ...series.label } }));
          this.paints++;
        }, resize() {}, clear() { this.options = null; },
        dispose() { this.disposed = true; }, getWidth: () => 390,
        off(type) { delete listeners[type]; }, on(type, callback) { listeners[type] = callback; },
        trigger(type, payload) { listeners[type]?.(payload); }
      };
      chartInstances.push(chart);
      return chart;
    } }
  };
  Object.assign(context, host);
  context.window = context;
  vm.createContext(context);
  vm.runInContext(built.js, context);
  return {
    context, api: context.OpsFinanceNative, root, fields, requests, events, chartInstances,
    flush() { for (let i = 0; frames.length && i < 40; i++) frames.shift()(); },
    hashChanges: () => hashChanges
  };
}

test('period summary is read-only, emits after period changes, and clears when locked', async () => {
  const app = mount({ reply: async () => ({ ok: true, status: 200, json: async () => syntheticFinanceData() }) });
  assert.equal(app.api.getPeriodSummary(), null, 'loading data has no period summary');
  await app.api.refresh();
  assert.deepEqual({ ...app.api.getPeriodSummary() }, {
    label: '2026-03', period: 'month', asOf: '2026-03-10', expense: 25, income: 100, count: 2
  });
  assert.match(app.fields.get('finance-income-history-jumps').innerHTML, /<button type="button" data-finance-history-mode="month"/);
  assert.match(app.fields.get('finance-income-history-jumps').innerHTML, /data-finance-history-mode="year"/);
  assert.match(app.fields.get('finance-income-empty-jumps').innerHTML, /data-finance-history-mode="year"/);
  assert.deepEqual(Object.keys(app.api.getSummary()).sort(), ['asOf', 'availableCash', 'error', 'expenseTotal', 'status']);

  app.root.hidden = false;
  app.api.activate('overview');
  app.flush();
  const history = app.chartInstances.find(chart => chart.element.id === 'finance-income-history-chart');
  assert.ok(history, 'history graph mounts in the visible native overview');
  assert.ok(history.options?.series?.[0]?.data, `income history chart options missing: ${JSON.stringify(history.options)}`);
  assert.deepEqual(Array.from(history.options.series[0].data), [80, 100]);

  const before = app.events.filter(event => event.type === 'ops:finance-data').length;
  history.trigger('click', { name: '2026-02' });
  const february = app.api.getPeriodSummary();
  assert.equal(february.label, '2026-02');
  assert.equal(february.period, 'month');
  assert.equal(february.expense, 20);
  assert.equal(february.income, 80);
  assert.equal(february.count, 0);
  assert.ok(app.events.filter(event => event.type === 'ops:finance-data').length > before, 'period changes notify host listeners');

  const shortcut = { dataset: { financeHistoryMode: 'year', financeHistoryAnchor: '2026-01-01' } };
  app.fields.get('finance-income-empty-jumps').listeners.click({ target: { closest: () => shortcut } });
  const year = app.api.getPeriodSummary();
  assert.equal(year.label, '2026 年');
  assert.equal(year.period, 'year');
  assert.equal(year.expense, 45);
  assert.equal(year.income, 180);
  assert.equal(year.count, 2);
  assert.equal(app.hashChanges(), 0, 'native period navigation leaves the host URL unchanged');

  app.context.reply = async () => ({ ok: false, status: 403, json: async () => ({}) });
  await app.api.refresh();
  assert.equal(app.api.getPeriodSummary(), null, 'locked data clears the period projection');
  for (const key of ['finance-income-empty-jumps', 'finance-income-history-jumps']) {
    assert.equal(app.fields.get(key).innerHTML, '', 'locked ledger clears historical navigation');
  }

  const unknownData = syntheticFinanceData();
  Object.assign(unknownData.monthlySummaries[1], { income: 0, incomeRecordStatus: 'unrecorded', incomeCoverage: 'complete' });
  const unknownApp = mount({ reply: async () => ({ ok: true, status: 200, json: async () => unknownData }) });
  await unknownApp.api.refresh();
  assert.equal(unknownApp.api.getPeriodSummary().income, null, 'unrecorded zero is reported as unknown');

  unknownData.monthlySummaries[1].incomeRecordStatus = 'recorded';
  const zeroApp = mount({ reply: async () => ({ ok: true, status: 200, json: async () => unknownData }) });
  await zeroApp.api.refresh();
  assert.equal(zeroApp.api.getPeriodSummary().income, 0, 'confirmed zero remains a numeric zero');

  const noDataApp = mount({ reply: async () => ({ ok: true, status: 200, json: async () => ({ period: '2026-03', asOf: '2026-03-10', summary: {} }) }) });
  await noDataApp.api.refresh();
  assert.equal(noDataApp.api.getPeriodSummary(), null, 'an empty selected period has no projection');
});
