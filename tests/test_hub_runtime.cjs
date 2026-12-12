const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../js/hub-runtime.js'), 'utf8');

function setup(data) {
  const window = {};
  vm.runInNewContext(source, { window, Date, Set, Object });
  const focus = { focus() {}, setAttribute() {} };
  const container = { innerHTML: '', contains: () => true, querySelector: () => focus };
  const navigated = [];
  window.OpsRuntime.render(container, data, (id) => navigated.push(id));
  return {
    get html() {
      return container.innerHTML;
    },
    navigated,
    refresh(next) {
      window.OpsRuntime.render(container, next, (id) => navigated.push(id));
    },
    click(dataset) {
      container.onclick({ target: { closest: () => ({ dataset }) } });
    },
    project(value) {
      container.onchange({ target: { value, matches: (selector) => selector === '[data-project]' } });
    },
  };
}
function service(id, rest = {}) {
  return {
    id,
    name: id,
    source: '定时记录',
    status: 'ok',
    summary: '来自真实来源的摘要',
    asOf: '2026-12-12',
    updatedAt: '2026-12-12T21:00:00+08:00',
    events: [{ time: '09:00', status: 'ok', label: '执行记录' }],
    schedule: [],
    actionLabel: '查看来源',
    ...rest,
  };
}
function data(services, now = '2026-12-12T21:07:00+08:00', today = '2026-12-12') {
  return { today, now, services };
}
function rows(html) {
  return html.split('<div class="hub-runtime-timeline">')[1].split('<div class="hub-runtime-legend">')[0];
}
function upcoming(html) {
  return html.split('aria-label="项目运行详情"')[1].split('hub-runtime-upcoming')[1];
}

test('render exposes the requested browser API and does not require data', () => {
  const page = setup(undefined);
  assert.match(page.html, /暂无运行数据/);
  assert.match(page.html, /缺少当日核对时间/);
  assert.doesNotMatch(page.html, /正常<\/span>/);
});

test('24-hour axis puts 00:00 and 23:59 within day and rejects invalid times', () => {
  const page = setup(
    data([
      service('ops', {
        events: [
          { time: '00:00', status: 'ok', label: '开始' },
          { time: '23:59', status: 'warning', label: '结束' },
          { time: '24:00', status: 'ok' },
          { time: '09:60', status: 'ok' },
        ],
      }),
    ])
  );
  assert.match(page.html, /left:0%/);
  assert.match(page.html, /left:99\.93055555555556%/);
  assert.match(page.html, /24:00<\/span>/);
  assert.doesNotMatch(page.html, /09:60/);
  assert.match(page.html, /23:59 需核对 结束/);
});

test('next plan uses the timezone in now and rolls over after the final slot', () => {
  const page = setup(
    data([service('quota', { schedule: ['00:00', '09:00', '23:59', '99:00'] })], '2026-12-12T23:59:30+08:00')
  );
  const section = upcoming(page.html);
  assert.match(section, /<small>明天<\/small>00:00/);
  assert.match(section, /<small>明天<\/small>09:00/);
  assert.doesNotMatch(page.html, /99:00/);
  const midnight = setup(data([service('quota', { schedule: ['00:00'] })], '2026-12-12T00:00:00+08:00'));
  assert.doesNotMatch(upcoming(midnight.html), /明天/);
  assert.match(midnight.html, /00:00 UTC\+08:00/);
});

test('bad or mismatched dates disable the now line and plan estimate', () => {
  for (const now of [
    '2026-12-12T21:00:00',
    '2026-12-11T21:00:00+08:00',
    '2026-02-30T21:00:00+08:00',
    '2026-12-12T24:00:00+08:00',
  ]) {
    const page = setup(data([service('ops', { schedule: ['23:00'] })], now));
    assert.doesNotMatch(page.html, /class="hub-runtime-nowline"/);
    assert.match(page.html, /缺少当日核对时间/);
  }
});

test('attention filter includes stale, missing, event failures, and explicit unknown states', () => {
  const page = setup(
    data([
      service('ops'),
      service('finance', { asOf: '2026-12-10' }),
      service('news', { asOf: '', updatedAt: '', events: [] }),
      service('english', { events: [{ time: '09:01', status: 'error', label: '来源异常' }] }),
      service('knowledge', { status: 'unknown' }),
      service('quota', { status: 'warning' }),
    ])
  );
  page.click({ filter: 'attention' });
  assert.doesNotMatch(rows(page.html), /data-select="ops"/);
  for (const id of ['finance', 'news', 'english', 'knowledge', 'quota'])
    assert.match(rows(page.html), new RegExp('data-select="' + id + '"'));
  assert.match(page.html, /数据滞后/);
  page.project('ops');
  assert.match(page.html, /没有符合条件的项目/);
  assert.doesNotMatch(page.html, /data-navigate="ops"/);
  page.click({ reset: '' });
  assert.match(rows(page.html), /data-select="ops"/);
});

test('observed date is converted to the reference timezone before marking stale', () => {
  const page = setup(data([service('ops', { updatedAt: '2026-12-11T16:30:00Z' })]));
  page.click({ filter: 'attention' });
  assert.match(page.html, /没有符合条件的项目/);
  const stale = setup(data([service('ops', { updatedAt: '2026-12-11T15:30:00Z' })]));
  assert.match(stale.html, /2026-12-11 记录/);
  assert.match(stale.html, /数据滞后/);
});

test('future timestamps require attention and do not silently become normal', () => {
  const page = setup(data([service('ops', { updatedAt: '2026-12-12T23:00:00+08:00' })]));
  assert.match(page.html, /时间待核对/);
  assert.match(page.html, /时间晚于核对时刻/);
});

test('project and plan filters compose and zero schedules give an honest empty state', () => {
  const page = setup(data([service('ops'), service('quota', { schedule: ['21:30', '22:30', '21:30'] })]));
  page.click({ filter: 'plan' });
  assert.doesNotMatch(rows(page.html), /data-select="ops"/);
  assert.match(rows(page.html), /data-select="quota"/);
  page.project('ops');
  assert.match(page.html, /没有符合条件的项目/);
  assert.match(page.html, /暂无已配置计划/);
});

test('event details preserve per-event status; plans never claim execution', () => {
  const page = setup(
    data([
      service('quota', {
        events: [{ time: '20:30', status: 'warning', label: '需重新核对' }],
        schedule: ['21:30'],
      }),
    ])
  );
  page.click({ event: '0', service: 'quota' });
  assert.match(page.html, /需核对 · 需重新核对/);
  page.click({ plan: '21:30', service: 'quota' });
  assert.match(page.html, /计划时刻 · 执行待核实/);
  assert.doesNotMatch(page.html, /尚未执行|已执行成功/);
  page.click({ navigate: 'quota' });
  assert.deepEqual(page.navigated, ['quota']);
  page.click({ navigate: 'invalid' });
  assert.deepEqual(page.navigated, ['quota']);
});

test('escapes untrusted fields and rejects duplicate and unknown service ids', () => {
  const danger = '<img src=x onerror="boom()">&\'';
  const page = setup(
    data([
      service('ops', {
        name: danger,
        source: danger,
        summary: danger,
        description: danger,
        actionLabel: danger,
        events: [{ time: '09:00', label: danger, status: '\" onclick="bad' }],
      }),
      service('ops'),
      service('invalid'),
    ])
  );
  assert.doesNotMatch(page.html, /<img|onclick="bad|data-select="invalid"/);
  assert.match(page.html, /&lt;img src=x onerror=&quot;boom\(\)&quot;&gt;&amp;&#39;/);
  assert.match(page.html, /全天运行轨迹 <small>1 个项目/);
  assert.match(page.html, /09:00 待核实/);
});

test('event times later than the reference clock require review even if source status is ok', () => {
  const page = setup(
    data([service('ops', { events: [{ time: '23:00', status: 'ok', label: '来源记录' }] })])
  );
  page.click({ filter: 'attention' });
  assert.match(rows(page.html), /data-select="ops"/);
  assert.match(page.html, /记录时刻晚于当前时间/);
});

test('row exposes the reason and direct navigation before the timeline', () => {
  const page = setup(
    data([
      service('finance', {
        status: 'warning',
        summary: '有记录需要核对',
        actionLabel: '核对账本',
        events: [{ time: '09:00', status: 'error', label: '同步连接中断' }],
      }),
    ])
  );
  const row = rows(page.html);
  assert.ok(row.indexOf('同步连接中断') < row.indexOf('hub-runtime-track'));
  assert.match(row, /data-navigate="finance"/);
  assert.match(row, />异常<\/span>/);
  page.click({ navigate: 'finance' });
  assert.deepEqual(page.navigated, ['finance']);
});

test('restricted sources remain neutral and stay out of attention filter', () => {
  const page = setup(
    data([service('news', { restricted: true, status: 'unknown', asOf: '', updatedAt: '', events: [] })])
  );
  assert.match(page.html, /仅本机/);
  assert.match(page.html, /内容未公开，请在本机查看/);
  page.click({ filter: 'attention' });
  assert.match(page.html, /没有符合条件的项目/);
});

test('mobile rows start compact and expand only the selected project', () => {
  const page = setup(data([service('ops'), service('quota', { schedule: ['21:30'] })]));
  assert.match(page.html, /id="runtime-mobile-ops" hidden/);
  assert.match(page.html, /id="runtime-mobile-quota" hidden/);
  page.click({ times: 'quota' });
  assert.match(page.html, /data-times="quota" aria-expanded="true"/);
  assert.match(page.html, /id="runtime-mobile-ops" hidden/);
  assert.doesNotMatch(page.html, /id="runtime-mobile-quota" hidden/);
  page.click({ times: 'quota' });
  assert.match(page.html, /id="runtime-mobile-quota" hidden/);
});

test('snapshot refresh keeps filters, project selection and expanded node detail', () => {
  const snapshot = data([service('ops'), service('quota', { status: 'warning', schedule: ['21:30'] })]);
  const page = setup(snapshot);
  page.click({ filter: 'attention' });
  page.project('quota');
  page.click({ plan: '21:30', service: 'quota' });
  page.refresh(snapshot);
  assert.match(page.html, /data-filter="attention" aria-pressed="true"/);
  assert.match(page.html, /value="quota" selected/);
  assert.match(page.html, /data-times="quota" aria-expanded="true"/);
  assert.match(page.html, /计划时刻 · 执行待核实/);
  assert.doesNotMatch(rows(page.html), /data-select="ops"/);
});

test('invalid event and plan commands leave selection unchanged', () => {
  const page = setup(data([service('ops'), service('quota')]));
  const before = page.html;
  page.click({ event: '7', service: 'quota' });
  assert.equal(page.html, before);
  page.click({ plan: '20:00', service: 'quota' });
  assert.equal(page.html, before);
});
