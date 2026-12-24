const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup(style = null, dark = false) {
  const source = fs.readFileSync(path.join(__dirname, '../vitaflow/src/app.js'), 'utf8');
  const start = source.indexOf('// VITAFLOW_CHART_THEME_START');
  const end = source.indexOf('// VITAFLOW_CHART_THEME_END');
  assert.ok(start >= 0 && end > start, 'chart theme adapter must be present');
  let observer;
  const root = { getAttribute: () => style, classList: { contains: name => name === 'dark' && dark } };
  class Chart {
    constructor(ctx, config) { this.config = config; this.data = config.data; this.options = config.options; this.updates = 0; }
    update() { this.updates += 1; }
    destroy() { for (const plugin of this.config.plugins || []) plugin.afterDestroy?.(this); }
  }
  const window = {
    document: { documentElement: root },
    addEventListener() {},
    MutationObserver: class { constructor(callback) { observer = callback; } observe() {} },
  };
  const context = vm.createContext({ window, document: window.document, Chart, console });
  vm.runInContext(source.slice(start, end), context);
  return {
    create(config) { return context.createVitaFlowChart({}, config); },
    switchStyle(value, isDark = false) { style = value; dark = isDark; observer?.(); },
  };
}

function config() {
  return { type: 'line', data: { datasets: [{
    data: [1, 2, null, 4],
    borderColor: ['#2563eb', '#0ea5e9', '#10b981', '#6366f1'],
    backgroundColor: 'rgba(37, 99, 235, 0.2)',
    pointBackgroundColor: ['#ef4444', '#22c55e'],
  }] }, options: { scales: { x: { ticks: { color: '#5c6878' }, grid: { color: 'rgba(148, 163, 184, 0.2)' } } } } };
}

test('standalone chart palette stays intact without an Ops-Hub style', () => {
  const original = config();
  const chart = setup().create(original);
  assert.deepEqual(chart.data.datasets[0].borderColor, ['#2563eb', '#0ea5e9', '#10b981', '#6366f1']);
  assert.equal(chart.data.datasets[0].backgroundColor, 'rgba(37, 99, 235, 0.2)');
});

test('host palette keeps four series distinct and preserves data and semantic colors', () => {
  for (const style of ['classic', 'ocean', 'forest']) {
    const chart = setup(style).create(config());
    const series = chart.data.datasets[0];
    assert.equal(new Set(series.borderColor).size, 4, `${style} series must be distinct`);
    assert.ok(series.borderColor.every(value => !['#2563eb', '#0ea5e9', '#10b981', '#6366f1'].includes(value)));
    assert.deepEqual(series.data, [1, 2, null, 4]);
    assert.deepEqual(series.pointBackgroundColor, ['#ef4444', '#22c55e']);
    assert.match(series.backgroundColor, /^rgba\(.+, 0\.2\)$/);
    assert.notEqual(chart.options.scales.x.ticks.color, '#5c6878');
  }
});

test('streak amber role and rgba alpha map to series slot 4', () => {
  const chart = setup('forest').create({ type: 'bar', data: { datasets: [{
    borderColor: '#d97706', backgroundColor: 'rgba(217, 119, 6, 0.3)',
  }] }, options: {} });
  const themeLight = ['#326844', '#387a8a', '#81703d', '#70628f', '#906344'];
  assert.equal(chart.data.datasets[0].borderColor, themeLight[4]);
  assert.match(chart.data.datasets[0].backgroundColor, /^rgba\(.+, 0\.3\)$/);
});

test('live style switches use original color roles and destroyed charts stop updating', () => {
  const app = setup('ocean');
  const chart = app.create(config());
  const original = [...chart.data.datasets[0].borderColor];
  app.switchStyle('forest', true);
  assert.notDeepEqual(chart.data.datasets[0].borderColor, original);
  assert.equal(new Set(chart.data.datasets[0].borderColor).size, 4);
  assert.equal(chart.updates, 1);
  chart.destroy();
  app.switchStyle('paper');
  assert.equal(chart.updates, 1);
});

test('styles.css uses engineering palette and drops legacy pink-purple hex values', () => {
  const styles = fs.readFileSync(path.join(__dirname, '../vitaflow/src/styles.css'), 'utf8').toLowerCase();
  for (const hex of ['#ffe2f0', '#f0e0ff', '#fff5f8', '#fffbfe', '#c4679c', '#8b5e9e', '#6a4a7a', '#f093fb', '#f5576c', '#aa9a9a', '#bc8fcf', '#fbe0f0', '#bca4d0']) {
    assert.ok(!styles.includes(hex), `styles.css must not contain legacy color ${hex}`);
  }
  assert.ok(styles.includes('--accent: #4338ca'));
  assert.ok(styles.includes('--accent: #818cf8'));
  assert.ok(styles.includes('.cal-status-dot'));
});

// ---------- WCAG AA contrast for semantic text tokens and badges ----------

function parseCssRules(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let match;
  while ((match = re.exec(clean))) {
    const selectors = match[1].split(',').map(s => s.trim().replace(/\s+/g, ' '));
    rules.push({ selectors, body: match[2] });
  }
  return rules;
}

function declarations(body) {
  const out = {};
  for (const decl of body.split(';')) {
    const idx = decl.indexOf(':');
    if (idx < 0) continue;
    out[decl.slice(0, idx).trim()] = decl.slice(idx + 1).trim();
  }
  return out;
}

function ruleVars(rules, selector) {
  const out = {};
  for (const rule of rules) {
    if (rule.selectors.includes(selector)) Object.assign(out, declarations(rule.body));
  }
  return out;
}

function ruleDecls(rules, selector) {
  const decls = {};
  for (const rule of rules) {
    if (rule.selectors.includes(selector)) Object.assign(decls, declarations(rule.body));
  }
  return decls;
}

function toRgba(color) {
  const value = color.trim();
  if (value.startsWith('#')) {
    const hex = value.slice(1);
    const full = hex.length === 3 ? [...hex].map(c => c + c).join('') : hex;
    return { r: parseInt(full.slice(0, 2), 16), g: parseInt(full.slice(2, 4), 16), b: parseInt(full.slice(4, 6), 16), a: 1 };
  }
  const rgb = value.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  assert.ok(rgb, `unsupported color format: ${color}`);
  return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]), a: rgb[4] === undefined ? 1 : Number(rgb[4]) };
}

function over(bg, surface) {
  const a = bg.a === undefined ? 1 : bg.a;
  return {
    r: bg.r * a + surface.r * (1 - a),
    g: bg.g * a + surface.g * (1 - a),
    b: bg.b * a + surface.b * (1 - a),
  };
}

function luminance(rgb) {
  const lin = c => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(rgb.r) + 0.7152 * lin(rgb.g) + 0.0722 * lin(rgb.b);
}

function contrast(fg, bg) {
  const l1 = luminance(fg), l2 = luminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function resolveVar(value, vars) {
  const match = value && value.match(/^var\(\s*(--[\w-]+)\s*\)$/);
  assert.ok(match, `expected a var(--token) reference, got: ${value}`);
  assert.ok(vars[match[1]], `missing CSS variable ${match[1]}`);
  return vars[match[1]];
}

const vfStylesCss = fs.readFileSync(path.join(__dirname, '../vitaflow/src/styles.css'), 'utf8');
const hostStylesCss = fs.readFileSync(path.join(__dirname, '../css/site-styles.css'), 'utf8');
const templateHtml = fs.readFileSync(path.join(__dirname, '../vitaflow/src/schedule-template.html'), 'utf8');
const appJsSource = fs.readFileSync(path.join(__dirname, '../vitaflow/src/app.js'), 'utf8');
const vfRules = parseCssRules(vfStylesCss);
const hostRules = parseCssRules(hostStylesCss);

const lightVars = ruleVars(vfRules, ':root');
const embedDarkVars = ruleVars(vfRules, 'body.ops-hub-embed[data-ops-theme="dark"]');
const hostLightVars = ruleVars(hostRules, 'html[data-ops-style]:not(.dark) #vitaflow-native');
const hostDarkVars = { ...lightVars, ...ruleVars(hostRules, 'html.dark #vitaflow-native') };

const expectedLightText = {
  '--physical-text': '#1d4ed8',
  '--emotional-text': '#0369a1',
  '--focus-text': '#047857',
  '--meaning-text': '#4338ca',
  '--danger-text': '#b91c1c',
  '--success-text': '#047857',
  '--pending-text': '#b45309',
};
const expectedDarkText = {
  '--physical-text': '#93c5fd',
  '--emotional-text': '#7dd3fc',
  '--focus-text': '#6ee7b7',
  '--meaning-text': '#c4b5fd',
  '--danger-text': '#fca5a5',
  '--warn-text': '#fdba74',
  '--success-text': '#6ee7b7',
  '--pending-text': '#fcd34d',
};

const hostLightSurfaces = [];
const hostDarkSurfaces = [];
for (const style of ['classic', 'paper', 'forest', 'ocean']) {
  const l = ruleVars(hostRules, `html[data-ops-style="${style}"]`);
  const d = ruleVars(hostRules, `html.dark[data-ops-style="${style}"]`);
  hostLightSurfaces.push({ name: `${style} light --ops-surface`, rgb: over(toRgba(l['--ops-surface']), toRgba(l['--ops-page'])) });
  hostDarkSurfaces.push({ name: `${style} dark --ops-surface`, rgb: over(toRgba(d['--ops-surface']), toRgba(d['--ops-page'])) });
}
const lightSurface = toRgba(lightVars['--surface']);
const darkSurface = toRgba(embedDarkVars['--surface']);
assert.equal(lightVars['--surface'], '#ffffff');
assert.ok(darkSurface.r < 60 && darkSurface.g < 60 && darkSurface.b < 70);

test('semantic text tokens meet WCAG AA >= 4.5:1 on light and dark surfaces across all four styles', () => {
  for (const [token, hex] of Object.entries(expectedLightText)) {
    assert.equal(lightVars[token], hex, `:root ${token}`);
    assert.equal(hostLightVars[token], hex, `host light ${token}`);
  }
  assert.ok(['#b45309', '#9a3412'].includes(lightVars['--warn-text']), `:root --warn-text high-contrast amber`);
  assert.equal(hostLightVars['--warn-text'], lightVars['--warn-text']);

  for (const [token, hex] of Object.entries(expectedDarkText)) {
    assert.equal(embedDarkVars[token], hex, `embed dark ${token}`);
    assert.equal(hostDarkVars[token], hex, `host dark ${token}`);
  }

  const lightSurfaces = [{ name: 'standalone light --surface', rgb: lightSurface }, ...hostLightSurfaces];
  const darkSurfaces = [{ name: 'embed dark --surface', rgb: darkSurface }, ...hostDarkSurfaces];
  for (const token of [...Object.keys(expectedLightText), '--warn-text']) {
    for (const surface of lightSurfaces) {
      const ratio = contrast(toRgba(lightVars[token]), surface.rgb);
      assert.ok(ratio >= 4.5, `light ${token} on ${surface.name} must be >= 4.5, got ${ratio.toFixed(3)}`);
    }
    for (const surface of darkSurfaces) {
      const ratio = contrast(toRgba(embedDarkVars[token]), surface.rgb);
      assert.ok(ratio >= 4.5, `dark ${token} on ${surface.name} must be >= 4.5, got ${ratio.toFixed(3)}`);
    }
  }
});

function renderEmotionSamples() {
  const scores = { '2026-07-01': 1, '2026-07-02': 3, '2026-07-03': 5, '2026-07-04': 7, '2026-07-05': 9, '2026-07-06': 10 };
  const board = { innerHTML: '' };
  let popup = null;
  const context = vm.createContext({
    localStorage: { getItem: k => k === 'vitaflow_happiness' ? JSON.stringify(scores) : null },
    document: {
      getElementById: id => id === 'emotionBoard' ? board : id === 'emotionYear' ? { value: '2026' } : id === 'emotionMonth' ? { value: '6' } : null,
      createElement: () => (popup = { innerHTML: '', style: {}, setAttribute() {} }),
      body: { appendChild() {} },
    },
    escapeHtml: value => String(value ?? ''),
    inlineHandlerArg: value => JSON.stringify(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    formatLocalDate: date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`,
    renderDefaultEmotionChart() {},
  });
  const start = appJsSource.indexOf('        function renderEmotionBoard()');
  const end = appJsSource.indexOf('        function setHappiness(', start);
  assert.ok(start >= 0 && end > start);
  vm.runInContext(appJsSource.slice(start, end), context);
  vm.runInContext('renderEmotionBoard()', context);
  vm.runInContext("showEmojiSelector('2026-07-06', 6, null)", context);
  return { boardHtml: board.innerHTML, selectorHtml: popup.innerHTML };
}

test('emotion calendar cells and selector buttons reach >= 4.5:1 on their translucent backgrounds', () => {
  const { boardHtml, selectorHtml } = renderEmotionSamples();
  const cellRe = /style="background: (rgba?\([^)]+\));[^"]*"[\s\S]*?font-weight: 600; color: (var\(--[\w-]+\));[^"]*">([^<]+)</g;
  const cells = [...boardHtml.matchAll(cellRe)].map(m => ({ bg: m[1], color: m[2], label: m[3] }));
  const expectedLabels = ['低落 1', '偏低 3', '平稳 5', '良好 7', '积极 9', '极佳 10'];
  assert.deepEqual(cells.map(c => c.label), expectedLabels, 'emotion board must render the six canonical labels');

  const buttonRe = /<button onclick="setHappiness\([^"]*" style="([^"]+)">([^<]+)<\/button>/g;
  const buttons = [...selectorHtml.matchAll(buttonRe)].map(m => ({ style: m[1], label: m[2] }));
  assert.deepEqual(buttons.map(b => b.label), expectedLabels, 'emoji selector labels must match emotion board labels');

  const lightSurfaces = [{ name: 'standalone light --surface', rgb: lightSurface }, ...hostLightSurfaces];
  const darkSurfaces = [{ name: 'embed dark --surface', rgb: darkSurface }, ...hostDarkSurfaces];
  for (let i = 0; i < 6; i++) {
    const bgRgba = toRgba(cells[i].bg);
    for (const surface of lightSurfaces) {
      const fg = toRgba(resolveVar(cells[i].color, lightVars));
      const bg = over(bgRgba, surface.rgb);
      const ratio = contrast(fg, bg);
      assert.ok(ratio >= 4.5, `light emotion cell "${cells[i].label}" on ${surface.name} must be >= 4.5, got ${ratio.toFixed(3)}`);
    }
    for (const surface of darkSurfaces) {
      const fg = toRgba(resolveVar(cells[i].color, embedDarkVars));
      const bg = over(bgRgba, surface.rgb);
      const ratio = contrast(fg, bg);
      assert.ok(ratio >= 4.5, `dark emotion cell "${cells[i].label}" on ${surface.name} must be >= 4.5, got ${ratio.toFixed(3)}`);
    }

    const btnDecls = declarations(buttons[i].style.replace(/;\s*/g, ';'));
    for (const surface of lightSurfaces) {
      const fg = toRgba(resolveVar(btnDecls.color, lightVars));
      const bg = over(toRgba(btnDecls.background), surface.rgb);
      const ratio = contrast(fg, bg);
      assert.ok(ratio >= 4.5, `light selector button "${buttons[i].label}" on ${surface.name} must be >= 4.5, got ${ratio.toFixed(3)}`);
    }
    for (const surface of darkSurfaces) {
      const fg = toRgba(resolveVar(btnDecls.color, embedDarkVars));
      const bg = over(toRgba(btnDecls.background), surface.rgb);
      const ratio = contrast(fg, bg);
      assert.ok(ratio >= 4.5, `dark selector button "${buttons[i].label}" on ${surface.name} must be >= 4.5, got ${ratio.toFixed(3)}`);
    }
  }
});

test('status badges, history trends and role themes use semantic text variables with AA contrast', () => {
  const expectations = {
    '.physical-theme': '--physical-text',
    '.emotional-theme': '--emotional-text',
    '.focus-theme': '--focus-text',
    '.meaning-theme': '--meaning-text',
    '.history-trend.up': '--success-text',
    '.history-trend.down': '--danger-text',
    '.doc-status.active': '--success-text',
    '.doc-status.pending': '--pending-text',
  };
  const lightSurfaces = [{ name: 'standalone light --surface', rgb: lightSurface }, ...hostLightSurfaces];
  const darkSurfaces = [{ name: 'embed dark --surface', rgb: darkSurface }, ...hostDarkSurfaces];
  for (const [selector, token] of Object.entries(expectations)) {
    const decls = ruleDecls(vfRules, selector);
    assert.equal(decls.color, `var(${token})`, `${selector} must use var(${token})`);
    for (const surface of lightSurfaces) {
      const bg = decls.background ? over(toRgba(decls.background), surface.rgb) : surface.rgb;
      const ratio = contrast(toRgba(lightVars[token]), bg);
      assert.ok(ratio >= 4.5, `${selector} light on ${surface.name} must be >= 4.5, got ${ratio.toFixed(3)}`);
    }
    for (const surface of darkSurfaces) {
      const bg = decls.background ? over(toRgba(decls.background), surface.rgb) : surface.rgb;
      const ratio = contrast(toRgba(embedDarkVars[token]), bg);
      assert.ok(ratio >= 4.5, `${selector} dark on ${surface.name} must be >= 4.5, got ${ratio.toFixed(3)}`);
    }
  }
});

test('HTML headings, score previews and history scores no longer inline low-contrast text hex colors', () => {
  assert.ok(!templateHtml.includes('color: #0ea5e9'), 'template must not inline #0ea5e9 text');
  assert.ok(!templateHtml.includes('color: #10b981'), 'template must not inline #10b981 text');
  for (const [id, token] of [['physicalPreview', '--physical-text'], ['emotionalPreview', '--emotional-text'], ['focusPreview', '--focus-text'], ['meaningPreview', '--meaning-text']]) {
    const match = templateHtml.match(new RegExp(`id="${id}"[^>]*|style="([^"]*)"[^>]*id="${id}"`));
    assert.ok(match, `${id} must exist`);
    const tag = templateHtml.slice(templateHtml.lastIndexOf('<', templateHtml.indexOf(`id="${id}"`)), templateHtml.indexOf('>', templateHtml.indexOf(`id="${id}"`)) + 1);
    assert.ok(tag.includes(`color: var(${token})`), `${id} must use var(${token}), got ${tag}`);
  }
  for (const title of ['精力趋势', '情绪趋势', '专注趋势', '推进趋势']) {
    const h4 = templateHtml.match(new RegExp(`<h4[^>]*>${title}</h4>`));
    assert.ok(h4 && h4[0].includes('color: var(--'), `${title} heading must use semantic text var`);
  }
  const historySection = appJsSource.slice(appJsSource.indexOf('        function renderHistory('), appJsSource.indexOf('        function updateMainScores()'));
  assert.ok(!historySection.includes('color: ${accountColors[account]}'), 'renderHistory must not use raw accountColors for text');
  assert.ok(historySection.includes('var(--${account}-text)'), 'renderHistory must use per-account text var');
  assert.ok(!appJsSource.includes('color: #0ea5e9') && !appJsSource.includes('color: #10b981'), 'app.js must not inline #0ea5e9/#10b981 text colors');
});
