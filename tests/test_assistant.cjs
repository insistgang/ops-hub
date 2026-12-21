const assert = require('node:assert/strict');
const { describe, it, before } = require('node:test');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const corePath = path.join(root, 'js', 'core.js');

function createMockWindow(url) {
  const parsed = new URL(url);
  const listeners = [];
  const document = {
    readyState: 'complete',
    addEventListener: (event, handler, opts) => {
      listeners.push({ event, handler, opts });
    },
    createElement: (tag) => ({
      tagName: tag.toUpperCase(),
      className: '',
      dataset: {},
      style: {},
      setAttribute: () => {},
      appendChild: () => {},
    }),
    getElementById: () => null,
    querySelector: () => null,
    documentElement: { classList: { remove: () => {} } },
  };
  const window = {
    location: {
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      hash: '',
    },
    document,
    addEventListener: () => {},
    dispatchEvent: () => {},
    fetch: () => Promise.resolve({ ok: true }),
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
    },
    localStorage: {
      getItem: () => null,
    },
    lucide: { createIcons: () => {} },
    __OPS_KNOWLEDGE__: null,
  };
  window.window = window;
  return { window, listeners };
}

function loadCore(url) {
  const code = fs.readFileSync(corePath, 'utf8');
  const { window, listeners } = createMockWindow(url);
  const context = vm.createContext({
    window,
    document: window.document,
    console,
  });
  vm.runInContext(code, context);
  return { window, listeners };
}

describe('OpsCore.isLocal', () => {
  before(() => {
    if (!fs.existsSync(corePath)) {
      throw new Error('js/core.js not found');
    }
  });

  it('returns true for file:// protocol', () => {
    const { window } = loadCore('file:///Users/test/index.html');
    assert.strictEqual(window.OpsCore.isLocal(), true);
  });

  it('returns true for localhost', () => {
    const { window } = loadCore('http://localhost:3000/index.html');
    assert.strictEqual(window.OpsCore.isLocal(), true);
  });

  it('returns true for 127.0.0.1', () => {
    const { window } = loadCore('http://127.0.0.1:3000/index.html');
    assert.strictEqual(window.OpsCore.isLocal(), true);
  });

  it('returns true for [::1]', () => {
    const { window } = loadCore('http://[::1]:3000/index.html');
    assert.strictEqual(window.OpsCore.isLocal(), true);
  });

  it('returns false for public hostnames', () => {
    const { window } = loadCore('https://example.com/index.html');
    assert.strictEqual(window.OpsCore.isLocal(), false);
  });

  it('returns false for insistgang.top', () => {
    const { window } = loadCore('https://ops.insistgang.top/index.html');
    assert.strictEqual(window.OpsCore.isLocal(), false);
  });
});

describe('OpsCore.esc HTML escaping helper', () => {
  it('escapes &, <, >, quotes', () => {
    const { window } = loadCore('http://127.0.0.1:3000/index.html');
    assert.strictEqual(window.OpsCore.esc('<script>alert("xss")</script>'), '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
  });

  it('escapes apostrophe', () => {
    const { window } = loadCore('http://127.0.0.1:3000/index.html');
    assert.strictEqual(window.OpsCore.esc("it's"), 'it&#39;s');
  });

  it('handles null and undefined', () => {
    const { window } = loadCore('http://127.0.0.1:3000/index.html');
    assert.strictEqual(window.OpsCore.esc(null), '');
    assert.strictEqual(window.OpsCore.esc(undefined), '');
  });
});

const site = 'https://ops.insistgang.top';
const script = (name) => fs.readFileSync(path.join(root, 'js', name + '.js'), 'utf8');

function page(url, session) {
  const requests = [], nodes = new Map(), events = {};
  const make = (tag) => ({
    tag, children: [], dataset: {}, style: {}, classList: { toggle() {}, add() {}, remove() {} },
    appendChild(n) { this.children.push(n); return n; },
    append(...items) { this.children.push(...items); },
    setAttribute(k, v) { this[k] = v; if (k === 'id') nodes.set(v, this); },
    addEventListener(k, fn) { this[k] = fn; }, focus() {}, querySelector() { return null; },
    remove() { nodes.delete(this.id); }, replaceChildren() { this.children = []; },
  });
  const document = { readyState: 'complete', body: make('body'), createElement: make,
    getElementById: id => nodes.get(id), querySelector: () => null, addEventListener() {} };
  const location = new URL(url);
  location.replace = url => { events.redirect = url; };
  const fetch = async (uri, opts = {}) => {
    requests.push({ uri, opts });
    if (typeof session === 'function') return session(uri, opts);
    if (uri.endsWith('/overrides')) return { ok: true, status: 200, json: async () => ({ overrides: {} }) };
    const data = uri.endsWith('/logout') ? { authenticated: false } : session;
    return { ok: true, status: 200, json: async () => data };
  };
  const win = { location, document, fetch, URL, URLSearchParams, AbortController, TextDecoder,
    setTimeout: () => {}, addEventListener(k, fn) { events[k] = fn; },
    sessionStorage: { getItem() { events.read = true; }, setItem() { events.write = true; } } };
  win.window = win;
  const run = name => vm.runInNewContext(script(name), win);
  return { requests, nodes, events, make, run, win };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

describe('Public assistant boundary', () => {
  it('never starts on file, mirrors, insecure origins, or another port', async () => {
    for (const url of ['file:///index.html', 'https://insistgang.top/ops-hub/',
      'http://ops.insistgang.top', site + ':8443', 'https://ops.insistgang.top.example.org']) {
      const p = page(url);
      p.run('assistant');
      await settle();
      assert.equal(p.nodes.size, 0);
      assert.equal(p.requests.length, 0);
      assert.ok(!p.events.read);
    }
  });

  it('offers the login link but no chat UI or history before authentication', async () => {
    const p = page(site + '/#projects', { authenticated: false, configured: true });
    p.run('assistant');
    await settle();
    assert.equal(p.requests[0].uri, '/api/assistant/session');
    assert.equal(p.requests[0].opts.headers['X-Ops-Workbench'], '1');
    assert.equal(p.nodes.get('ops-assistant-login').href, '/login.html#projects');
    assert.ok(!p.nodes.has('ops-assistant-input') && !p.events.read);
  });

  it('mounts on authenticated session with retrieve/update modes (no blind chat) and clears on logout', async () => {
    const p = page(site, { configured: true, authenticated: true, keyReady: true, indexReady: true });
    p.run('assistant');
    await settle();
    assert.ok(p.nodes.has('ops-assistant-input'));
    const modeBox = p.nodes.get('ops-assistant-mode');
    assert.deepEqual(modeBox.children.map(b => b.textContent), ['检索', '更新']);
    assert.equal(p.nodes.get('ops-assistant-mode-rag')['aria-pressed'], 'true');
    const modelSel = p.nodes.get('ops-assistant-model');
    assert.ok(modelSel);
    assert.equal(modelSel.value, 'gpt-6.3-astra');
    assert.deepEqual(modelSel.children.map(o => o.value), ['gpt-6.3-astra', 'gpt-6.1-sol', 'gpt-6.1-terra']);
    await p.nodes.get('ops-assistant-logout').click();
    assert.equal(p.requests.at(-1).uri, '/api/assistant/logout');
    assert.ok(p.nodes.has('ops-assistant-login'));
    assert.ok(!p.nodes.has('ops-assistant-root'));
    assert.ok(!p.events.read && !p.events.write);
  });

  it('renders a confirmation card in update mode and applies changes only on confirm', async () => {
    let appliedOverrides = null;
    const actions = [{ type: 'project_upsert', id: 'e-cet6', status: '已考完等成绩', summary: '[项目与考试] 六级 -> 已考完等成绩' }];
    const p = page(site, (uri) => {
      if (uri.endsWith('/session')) return { ok: true, status: 200, json: async () => ({ configured: true, authenticated: true, keyReady: true, indexReady: true }) };
      if (uri.endsWith('/overrides')) return { ok: true, status: 200, json: async () => ({ overrides: {} }) };
      if (uri.endsWith('/plan')) return { ok: true, status: 200, json: async () => ({ reply: '请确认以下更新', actions }) };
      if (uri.endsWith('/apply')) return { ok: true, status: 200, json: async () => ({ applied: 1, overrides: { projects: [{ id: 'e-cet6', status: '已考完等成绩' }] } }) };
      return { ok: true, status: 200, json: async () => ({}) };
    });
    p.win.OpsHubApp = { applyOverrides(ov) { appliedOverrides = ov; } };
    p.run('assistant');
    await settle();
    p.nodes.get('ops-assistant-mode-update').click();
    p.nodes.get('ops-assistant-input').value = '更新六级状态';
    await p.nodes.get('ops-assistant-send').click();
    await settle();
    assert.ok(p.requests.some(r => r.uri === '/api/assistant/plan'));
    assert.equal(appliedOverrides, null);
    assert.ok(p.nodes.has('ops-assistant-confirm-btn'));
    await p.nodes.get('ops-assistant-confirm-btn').click();
    await settle();
    assert.ok(p.requests.some(r => r.uri === '/api/assistant/apply'));
    assert.equal(appliedOverrides.projects[0].status, '已考完等成绩');
  });

  it('keeps the loopback chat independent of public login', async () => {
    const p = page('http://127.0.0.1:3000');
    p.run('assistant');
    await settle();
    assert.ok(p.nodes.has('ops-assistant-fab'));
    assert.ok(!p.nodes.has('ops-assistant-logout'));
    assert.equal(p.requests.length, 0);
  });

  it('checks the session after password submission and can only redirect to this workbench', async () => {
    const session = { configured: true, authenticated: false };
    const p = page(site + '/login.html#projects', session);
    for (const id of ['login-form', 'login-password', 'login-submit', 'login-status']) p.nodes.set(id, p.make('input'));
    p.run('assistant-login');
    await settle();
    const field = p.nodes.get('login-password');
    const form = p.nodes.get('login-form');
    field.value = 'input-for-test';
    await form.submit({ preventDefault() {} });
    assert.equal(p.events.redirect, undefined);
    assert.equal(field.value, '');
    session.authenticated = true;
    field.value = 'input-for-test';
    await form.submit({ preventDefault() {} });
    assert.equal(p.requests.at(-2).uri, '/api/assistant/login');
    assert.equal(p.requests.at(-2).opts.method, 'POST');
    assert.equal(p.requests.at(-1).uri, '/api/assistant/session');
    assert.equal(p.events.redirect, '/?assistant=open#projects');
    assert.ok(!p.events.write);
  });

  it('does not allow login until the server is provisioned', async () => {
    const html = fs.readFileSync(path.join(root, 'login.html'), 'utf8');
    assert.match(html, /type="password"[^>]*disabled/);
    assert.doesNotMatch(html, /<script[^>]+src="https?:/);
    const p = page(site + '/login.html', { configured: false, authenticated: false });
    for (const id of ['login-form', 'login-password', 'login-submit', 'login-status']) {
      const el = p.make('input');
      el.disabled = true;
      p.nodes.set(id, el);
    }
    p.run('assistant-login');
    await settle();
    assert.equal(p.requests[0].uri, '/api/assistant/session');
    assert.equal(p.nodes.get('login-password').disabled, true);
    assert.match(p.nodes.get('login-status').textContent, /尚未启用/);
  });
});
