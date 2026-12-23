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
  const classSet = node => new Set(String(node.className || '').split(/\s+/).filter(Boolean));
  const saveClasses = (node, set) => { node.className = [...set].join(' '); };
  const make = (tag) => {
    const node = {
      tag, children: [], dataset: {}, style: {}, className: '',
      appendChild(n) { n.parentNode = node; node.children.push(n); return n; },
      append(...items) { items.forEach(n => node.appendChild(n)); },
      setAttribute(k, v) { node[k] = String(v); if (k === 'id') nodes.set(node[k], node); },
      removeAttribute(k) { delete node[k]; },
      addEventListener(k, fn) { node[k] = fn; }, focus() {}, select() {}, querySelector() { return null; },
      remove() {
        nodes.delete(node.id);
        if (node.parentNode) node.parentNode.children = node.parentNode.children.filter(n => n !== node);
        node.parentNode = null;
      },
      replaceChildren(...items) {
        for (const child of node.children) child.parentNode = null;
        node.children = [];
        node.append(...items);
      },
    };
    node.classList = {
      toggle(name, force) {
        const set = classSet(node);
        const next = force === undefined ? !set.has(name) : Boolean(force);
        if (next) set.add(name); else set.delete(name);
        saveClasses(node, set);
        return next;
      },
      add(...names) { const set = classSet(node); names.forEach(n => set.add(n)); saveClasses(node, set); },
      remove(...names) { const set = classSet(node); names.forEach(n => set.delete(n)); saveClasses(node, set); },
      contains(name) { return classSet(node).has(name); },
    };
    return node;
  };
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
  const localData = new Map(), sessionData = new Map();
  const win = { location, document, fetch, URL, URLSearchParams, AbortController, TextDecoder,
    setTimeout: () => {}, clearTimeout: () => {}, addEventListener(k, fn) { events[k] = fn; },
    localStorage: {
      getItem(k) { return localData.has(k) ? localData.get(k) : null; },
      setItem(k, v) { localData.set(k, String(v)); },
      removeItem(k) { localData.delete(k); },
    },
    sessionStorage: {
      getItem(k) { events.read = true; return sessionData.has(k) ? sessionData.get(k) : null; },
      setItem(k, v) { events.write = true; sessionData.set(k, String(v)); },
      removeItem(k) { events.write = true; sessionData.delete(k); },
    } };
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
    assert.deepEqual(modelSel.children.map(o => o.value), [
      'gpt-6.3-astra', 'gpt-6.1-sol', 'gpt-6.1-terra',
      'k3.1-pro', 'k3.2-flash', 'MiniMax-M3.1-Flash', 'DeepSeek-Flash',
    ]);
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


function walk(node) {
  return [node, ...node.children.flatMap(walk)];
}

function textOf(node) {
  return (node.textContent || '') + node.children.map(textOf).join('');
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('Assistant rich markdown, expanded window, and queue', () => {
  it('renders GFM-style tables and common markdown safely without innerHTML', async () => {
    const p = page('http://127.0.0.1:3000');
    p.run('assistant');
    await settle();
    const target = p.make('div');
    p.win.OpsAssistant.renderMarkdown(target, [
      '### 近期节点', '',
      '| 截止时间 | 事项 | 紧急程度 |',
      '|:---|:---:|---:|',
      '| **12/23 09:30** | 元旦离校情况收集表 | 🔴 已过截止 |',
      '| 12/23 | 档案 MCP `A\\|B` 核实 | 🟠 **今日** |', '',
      '- 第一项 *重点*',
      '- [x] 已完成事项', '',
      '> 引用 [安全链接](https://example.com) 与 [危险链接](javascript:alert(1))', '',
      '```js',
      'const x = "<script>alert(1)</script>";',
      '```', '',
      '<img src=x onerror=alert(1)>',
    ].join('\n'));

    const tags = tag => walk(target).filter(n => n.tag === tag);
    assert.equal(tags('table').length, 1);
    assert.equal(tags('thead').length, 1);
    assert.equal(tags('th').length, 3);
    assert.equal(tags('td').length, 6);
    assert.deepEqual(tags('th').map(n => n.style.textAlign), ['left', 'center', 'right']);
    assert.match(textOf(tags('table')[0]), /12\/23 09:30.*🔴 已过截止.*档案 MCP A\|B 核实.*今日/s);
    assert.doesNotMatch(textOf(target), /\|:---\|/);
    assert.equal(tags('ul').length, 1);
    assert.equal(tags('input').filter(n => n.type === 'checkbox').length, 1);
    assert.equal(tags('blockquote').length, 1);
    assert.equal(tags('pre').length, 1);
    assert.match(textOf(tags('pre')[0]), /<script>alert\(1\)<\/script>/);
    assert.equal(tags('script').length, 0);
    assert.equal(tags('img').length, 0);
    const links = tags('a');
    assert.equal(links.length, 1);
    assert.equal(links[0].href, 'https://example.com');
    assert.equal(links[0].rel, 'noopener noreferrer');
    assert.match(textOf(target), /\[危险链接\]\(javascript:alert\(1\)\)/);
  });

  it('supports a large window mode that leaves surrounding page space and restores on first Escape', async () => {
    const p = page('http://127.0.0.1:3000');
    p.run('assistant');
    await settle();
    const fab = p.nodes.get('ops-assistant-fab');
    const panel = p.nodes.get('ops-assistant-panel');
    const rootNode = p.nodes.get('ops-assistant-root');
    const maximize = p.nodes.get('ops-assistant-maximize');
    fab.click();
    assert.equal(panel.inert, false);

    maximize.click();
    assert.equal(maximize['aria-pressed'], 'true');
    assert.ok(panel.classList.contains('expanded'));
    assert.ok(rootNode.classList.contains('expanded'));

    panel.keydown({ key: 'Escape' });
    assert.equal(maximize['aria-pressed'], 'false');
    assert.ok(!panel.classList.contains('expanded'));
    assert.equal(panel.inert, false);

    panel.keydown({ key: 'Escape' });
    assert.equal(panel.inert, true);
    const css = fs.readFileSync(path.join(root, 'css', 'assistant.css'), 'utf8');
    assert.match(css, /#ops-assistant-panel\.expanded\s*\{[^}]*right:\s*32px;[^}]*left:\s*32px;/s);
  });

  it('keeps input enabled during retrieval and drains queued messages in FIFO order even after an error', async () => {
    const calls = [];
    const p = page('http://127.0.0.1:3000', (uri, opts = {}) => {
      if (uri.endsWith('/rag')) {
        const d = deferred();
        calls.push({ body: JSON.parse(opts.body), ...d });
        return d.promise;
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ overrides: {} }) });
    });
    p.run('assistant');
    await settle();
    p.nodes.get('ops-assistant-fab').click();
    const input = p.nodes.get('ops-assistant-input');
    const sendBtn = p.nodes.get('ops-assistant-send');
    const queueBar = p.nodes.get('ops-assistant-queue-bar');
    const queueStatus = p.nodes.get('ops-assistant-queue-status');
    const messages = p.nodes.get('ops-assistant-messages');

    input.value = '第一问';
    sendBtn.click();
    input.value = '第二问';
    sendBtn.click();
    input.value = '第三问';
    input.keydown({ key: 'Enter', shiftKey: false, isComposing: false, preventDefault() {} });

    assert.equal(calls.length, 1);
    assert.equal(input.value, '');
    assert.notEqual(input.disabled, true);
    assert.notEqual(sendBtn.disabled, true);
    assert.equal(queueBar.hidden, false);
    assert.match(queueStatus.textContent, /2 条消息排队等待/);
    assert.equal(messages.children.length, 6);
    assert.match(textOf(messages.children[3]), /第 1 位/);
    assert.match(textOf(messages.children[5]), /第 2 位/);

    calls[0].resolve({ ok: true, status: 200, json: async () => ({ answer: '| A | B |\n|---|---|\n| 1 | 2 |' }) });
    await settle();
    assert.equal(calls.length, 2);
    assert.equal(calls[1].body.query, '第二问');
    assert.equal(walk(messages).filter(n => n.tag === 'table').length, 1);

    calls[1].resolve({ ok: false, status: 503, json: async () => ({ error: { message: '上游繁忙\n请稍后' } }) });
    await settle();
    assert.equal(calls.length, 3, '前一条失败不应卡住后续排队消息');
    assert.equal(calls[2].body.query, '第三问');

    calls[2].resolve({ ok: true, status: 200, json: async () => ({ answer: '第三问答复' }) });
    await settle();
    assert.deepEqual(calls.map(c => c.body.query), ['第一问', '第二问', '第三问']);
    assert.match(textOf(messages), /第三问答复/);
    assert.match(textOf(messages), /请求失败：上游繁忙 请稍后（HTTP 503）/);
    assert.equal(queueBar.hidden, true);
  });

  it('can clear queued messages without cancelling the active request', async () => {
    const calls = [];
    const p = page('http://127.0.0.1:3000', (uri, opts = {}) => {
      if (uri.endsWith('/rag')) {
        const d = deferred();
        calls.push({ body: JSON.parse(opts.body), ...d });
        return d.promise;
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ overrides: {} }) });
    });
    p.run('assistant');
    await settle();
    p.nodes.get('ops-assistant-fab').click();
    const input = p.nodes.get('ops-assistant-input');
    const sendBtn = p.nodes.get('ops-assistant-send');
    const messages = p.nodes.get('ops-assistant-messages');

    input.value = '正在处理';
    sendBtn.click();
    input.value = '待取消 A';
    sendBtn.click();
    input.value = '待取消 B';
    sendBtn.click();
    assert.equal(messages.children.length, 6);

    p.nodes.get('ops-assistant-clear-queue').click();
    assert.equal(messages.children.length, 2);
    assert.doesNotMatch(textOf(messages), /待取消/);
    assert.equal(p.nodes.get('ops-assistant-queue-bar').hidden, false);

    calls[0].resolve({ ok: true, status: 200, json: async () => ({ answer: '当前答复完成' }) });
    await settle();
    assert.equal(calls.length, 1);
    assert.match(textOf(messages), /当前答复完成/);
    assert.equal(p.nodes.get('ops-assistant-queue-bar').hidden, true);
  });

  it('copies complete latest text from both user and assistant bubbles with clipboard fallback', async () => {
    const answer = '汇总如下：\n\n| 时间 | 事项 |\n|---|---|\n| 12/23 | **确认提交** `表格` |';
    const copied = [];
    const p = page('http://127.0.0.1:3000', (uri) => {
      if (uri.endsWith('/rag')) {
        return Promise.resolve({
          ok: true, status: 200, headers: { get: () => 'application/json' },
          json: async () => ({ answer, sources: [{ text: '片段' }] }),
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ overrides: {} }) });
    });
    p.win.navigator = { clipboard: { writeText: async text => { copied.push(text); } } };
    p.run('assistant');
    await settle();
    p.nodes.get('ops-assistant-fab').click();
    const input = p.nodes.get('ops-assistant-input');
    input.value = '问题原文 **不要改**';
    p.nodes.get('ops-assistant-send').click();
    await settle();

    const rows = walk(p.nodes.get('ops-assistant-messages'))
      .filter(n => n.classList.contains('ops-assistant-message'));
    assert.equal(rows.length, 2);
    const userCopy = walk(rows[0]).find(n => n.tag === 'button' && n.classList.contains('ops-assistant-copy'));
    const answerCopy = walk(rows[1]).find(n => n.tag === 'button' && n.classList.contains('ops-assistant-copy'));
    assert.ok(userCopy && answerCopy);

    await answerCopy.click();
    assert.equal(answerCopy.textContent, '✓');
    assert.equal(answerCopy.classList.contains('copied'), true);
    await userCopy.click();
    assert.deepEqual(copied, [answer, '问题原文 **不要改**']);

    let fallbackValue = '';
    p.win.navigator.clipboard = undefined;
    p.win.document.execCommand = cmd => {
      const field = p.win.document.body.children.at(-1);
      fallbackValue = cmd === 'copy' && field?.tag === 'textarea' ? field.value : '';
      return true;
    };
    await answerCopy.click();
    assert.equal(fallbackValue, answer);
    const css = fs.readFileSync(path.join(root, 'css', 'assistant.css'), 'utf8');
    assert.ok(!walk(rows[1]).some(n => n.classList.contains('ops-assistant-bubble-actions')));
    assert.match(css, /\.ops-assistant-bubble:hover \.ops-assistant-copy,/);
    assert.match(css, /button\.ops-assistant-copy\s*\{[^}]*opacity:\s*0;/s);
  });

  it('persists messages, retries offline outbox, and lists, searches, loads and deletes history', async () => {
    const convs = new Map(), messages = new Map();
    let failFirstSave = true;
    const summaries = (query = '') => [...convs.values()]
      .filter(c => !c.deleted)
      .map(c => {
        const list = [...messages.values()].filter(m => m.conversation_id === c.id).sort((a, b) => a.created_at - b.created_at);
        const matched = query ? list.find(m => m.content.includes(query)) : null;
        return { ...c, message_count: list.length, preview: (matched || list[0])?.content || '' };
      })
      .filter(item => !query || item.title.includes(query) || item.preview.includes(query))
      .sort((a, b) => b.updated_at - a.updated_at);

    const p = page('http://127.0.0.1:3000', (uri, opts = {}) => {
      if (uri.endsWith('/chats')) {
        const body = JSON.parse(opts.body);
        if (body.action === 'save') {
          if (failFirstSave) {
            failFirstSave = false;
            return Promise.resolve({ ok: false, status: 503, json: async () => ({ error: '数据库繁忙' }) });
          }
          for (const item of body.items) {
            const oldC = convs.get(item.conversation.id);
            if (!oldC || item.conversation.updated_at >= oldC.updated_at) convs.set(item.conversation.id, { ...item.conversation });
            if (item.message) messages.set(item.message.id, { ...item.message, conversation_id: item.conversation.id });
          }
          return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true, saved: body.items.length }) });
        }
        if (body.action === 'list') {
          return Promise.resolve({ ok: true, status: 200, json: async () => ({ conversations: summaries(body.query) }) });
        }
        if (body.action === 'get') {
          const conv = convs.get(body.id);
          if (!conv || conv.deleted) return Promise.resolve({ ok: false, status: 404, json: async () => ({ error: '未找到' }) });
          return Promise.resolve({ ok: true, status: 200, json: async () => ({
            conversation: conv,
            messages: [...messages.values()].filter(m => m.conversation_id === body.id).sort((a, b) => a.created_at - b.created_at),
          }) });
        }
        if (body.action === 'delete') {
          const conv = convs.get(body.id);
          if (conv) { conv.deleted = 1; conv.updated_at = body.updated_at; }
          return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true }) });
        }
      }
      if (uri.endsWith('/rag')) {
        return Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ answer: '这是一条**有价值**的完整回复', sources: [] }) });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ overrides: {} }) });
    });
    p.run('assistant');
    await settle();
    p.nodes.get('ops-assistant-fab').click();
    p.nodes.get('ops-assistant-input').value = '值得保存的问题';
    p.nodes.get('ops-assistant-send').click();
    await settle();

    assert.equal((await p.win.OpsAssistant.flushHistory()), false, '首次 503 应进入本地待同步箱');
    assert.ok(Object.keys(JSON.parse(p.win.localStorage.getItem('ops_assistant_outbox_v1'))).length >= 1);
    assert.equal((await p.win.OpsAssistant.flushHistory()), true, '网络恢复后重试应写入 SQLite');
    assert.equal(messages.size, 2);
    assert.equal(convs.size, 1);
    assert.equal(p.nodes.get('ops-assistant-save-state').textContent, '已自动保存');
    assert.equal(JSON.parse(p.win.localStorage.getItem('ops_assistant_outbox_v1') || '{}') && Object.keys(JSON.parse(p.win.localStorage.getItem('ops_assistant_outbox_v1'))).length, 0);
    const firstConvId = [...convs.keys()][0];

    p.nodes.get('ops-assistant-new-chat-btn').click();
    assert.equal(walk(p.nodes.get('ops-assistant-messages')).filter(n => n.classList.contains('ops-assistant-message')).length, 0);
    p.nodes.get('ops-assistant-history-btn').click();
    await settle();
    const panel = p.nodes.get('ops-assistant-history-panel');
    assert.equal(panel.hidden, false);
    let openBtn = walk(panel).find(n => n.classList.contains('ops-assistant-history-open'));
    assert.ok(openBtn);
    await openBtn.click();
    await settle();
    assert.equal(panel.hidden, true);
    assert.equal(walk(p.nodes.get('ops-assistant-messages')).filter(n => n.classList.contains('ops-assistant-message')).length, 2,
      JSON.stringify({ historyStatus: p.nodes.get('ops-assistant-history-status').textContent, convs: convs.size, kids: p.nodes.get('ops-assistant-messages').children.map(n => [n.className, n.textContent]) }));

    p.nodes.get('ops-assistant-history-btn').click();
    await settle();
    const search = p.nodes.get('ops-assistant-history-search');
    search.value = '不存在的词';
    await search.keydown({ key: 'Enter', preventDefault() {} });
    await settle();
    assert.match(p.nodes.get('ops-assistant-history-status').textContent, /没有匹配/);
    search.value = '有价值';
    await search.keydown({ key: 'Enter', preventDefault() {} });
    await settle();
    openBtn = walk(panel).find(n => n.classList.contains('ops-assistant-history-open'));
    assert.ok(openBtn, '全文搜索应命中助手回答内容');

    search.value = '';
    await search.keydown({ key: 'Enter', preventDefault() {} });
    await settle();
    const delBtn = walk(panel).find(n => n.classList.contains('ops-assistant-history-delete'));
    await delBtn.click();
    assert.equal(delBtn.textContent, '确认');
    await delBtn.click();
    await settle();
    assert.equal(convs.get(firstConvId).deleted, 1);
  });

  it('marks SSE length truncation and saves the notice with the answer', async () => {
    let savedAssistant = null;
    const sse = 'data: {"choices":[{"delta":{"content":"前半段"}}]}\n\n'
      + 'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n'
      + 'data: [DONE]\n\n';
    const bytes = new TextEncoder().encode(sse);
    const p = page('http://127.0.0.1:3000', (uri, opts = {}) => {
      if (uri.endsWith('/chats')) {
        const body = JSON.parse(opts.body);
        for (const item of body.items) if (item.message?.role === 'assistant') savedAssistant = item.message.content;
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true }) });
      }
      if (uri.endsWith('/rag')) {
        let sent = false;
        return Promise.resolve({
          ok: true, status: 200, headers: { get: () => 'text/event-stream' },
          body: { getReader: () => ({
            read: async () => { if (sent) return { done: true }; sent = true; return { done: false, value: bytes }; },
            cancel: async () => {},
          }) },
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ overrides: {} }) });
    });
    p.run('assistant');
    await settle();
    p.nodes.get('ops-assistant-fab').click();
    p.nodes.get('ops-assistant-input').value = '输出一段长文';
    p.nodes.get('ops-assistant-send').click();
    await settle();
    assert.ok(savedAssistant === null);
    await p.win.OpsAssistant.flushHistory();
    assert.match(savedAssistant, /前半段.*达到单次输出长度上限/s);
  });

  it('never silently truncates pasted long prompts at 4000 chars and preserves over-limit drafts', async () => {
    const sentBodies = [];
    const p = page('http://127.0.0.1:3000', (uri, opts = {}) => {
      if (uri.endsWith('/rag')) {
        sentBodies.push(JSON.parse(opts.body));
        return Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ answer: '收到完整长文' }) });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ overrides: {} }) });
    });
    p.run('assistant');
    await settle();
    p.nodes.get('ops-assistant-fab').click();
    const input = p.nodes.get('ops-assistant-input');
    const longPrompt = '背景\n' + '材料行\n'.repeat(1800) + '\n尾部完整标记END';
    input.value = longPrompt;
    p.nodes.get('ops-assistant-send').click();
    await settle();
    await p.win.OpsAssistant.flushHistory();
    assert.equal(sentBodies.length, 1);
    assert.equal(sentBodies[0].query.length, longPrompt.trim().length);
    assert.ok(sentBodies[0].query.endsWith('尾部完整标记END'));

    input.value = 'X'.repeat(20001);
    p.nodes.get('ops-assistant-send').click();
    await settle();
    assert.equal(input.value.length, 20001, '超过 20000 字时原样保留输入，不静默截断');
    assert.equal(sentBodies.length, 1, '超限输入未发送');
  });
});
