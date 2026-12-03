const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'js/daily-reports.js'), 'utf8');

function loadModule() {
  const window = {};
  vm.runInNewContext(source, { window, console, URL, URLSearchParams });
  return window.DailyReports;
}

test('private API is only requested by the local dashboard or standalone report page', () => {
  const { canLoadEndpoint, relativeNodeLabel } = loadModule();
  assert.equal(canLoadEndpoint({ protocol: 'http:', hostname: 'localhost', pathname: '/' }), true);
  assert.equal(canLoadEndpoint({ protocol: 'http:', hostname: '127.0.0.1', pathname: '/' }), true);
  assert.equal(canLoadEndpoint({ protocol: 'https:', hostname: 'ops.example.ts.net', pathname: '/daily-reports' }, false), true);
  assert.equal(canLoadEndpoint({ protocol: 'file:', hostname: '', pathname: '/index.html' }, true), false);
  assert.equal(canLoadEndpoint({ protocol: 'https:', hostname: 'opshub.example.com', pathname: '/' }), false);
  assert.equal(canLoadEndpoint({ protocol: 'https:', hostname: 'ops.example.ts.net', pathname: '/' }), false);
  assert.equal(canLoadEndpoint({ protocol: 'https:', hostname: 'opshub.example.com', pathname: '/daily-reports' }, false), false);
  assert.equal(canLoadEndpoint({ protocol: 'https:', hostname: 'ops.example.ts.net', pathname: '/daily-reports.html' }, false), false);
  assert.equal(canLoadEndpoint({ protocol: 'https:', hostname: 'ops.example.ts.net', pathname: '/ops-hub/daily-reports' }, false), false);
  assert.equal(canLoadEndpoint({ protocol: 'https:', hostname: 'localhost', pathname: '/' }), true);
  assert.equal(relativeNodeLabel({ needs_confirm: true, kind: 'node', days_left: -3 }), '待确认');
  assert.equal(relativeNodeLabel({ kind: 'node', days_left: -3 }), '已逾期 3 天');
});

test('Markdown report parser preserves headings, table labels and hostile text as plain data', () => {
  const { parseReportBlocks } = loadModule();
  const blocks = parseReportBlocks('# 今日必做\n| 项目 | 状态 |\n| --- | --- |\n| 写报告 | 已完成 |\n\n<script>alert(1)</script>');
  assert.deepEqual(JSON.parse(JSON.stringify(blocks)), [
    { type: 'heading', level: 1, text: '今日必做' },
    { type: 'table', headers: ['项目', '状态'], rows: [['写报告', '已完成']] },
    { type: 'paragraph', text: '<script>alert(1)</script>' },
  ]);
});

test('H5 and main dashboard mount the same versioned report component', () => {
  const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const h5 = fs.readFileSync(path.join(root, 'daily-reports.html'), 'utf8');
  assert.match(index, /id="daily-reports-widget"/);
  assert.match(index, /js\/daily-reports\.js\?v=1\.0\.0/);
  assert.match(index, /css\/daily-reports\.css\?v=1\.0\.0/);
  assert.match(h5, /id="daily-reports-app"/);
  assert.match(h5, /js\/daily-reports\.js\?v=1\.0\.0/);
  assert.match(h5, /css\/daily-reports\.css\?v=1\.0\.0/);
  assert.doesNotMatch(h5, /href="\.\/#tab-today"/);
  assert.match(fs.readFileSync(path.join(root, 'js/daily-reports.js'), 'utf8'), /daily-reports-report-disclosure/);
  assert.match(fs.readFileSync(path.join(root, 'css/daily-reports.css'), 'utf8'), /@media \(max-width: 600px\)/);
});
