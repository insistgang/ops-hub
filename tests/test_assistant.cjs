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
