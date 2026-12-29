/* Source-aware summaries shared by the home, project library and quota view. */
(function (scope) {
  'use strict';
  const esc = (value) =>
    String(value ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
  const glyph = (name) => `<i data-lucide="${name}" aria-hidden="true"></i>`;
  const hm = (value) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  const number = (n) => Number.isInteger(n) && n >= 0;
  const short = (day) => (/^\d{4}-\d{2}-\d{2}$/.test(day || '') ? day.slice(5).replace('-', '/') : '');
  const features = [
    ['english', '六级英语', 'graduation-cap'],
    ['news', 'AI 资讯', 'newspaper'],
    ['knowledge', '技术知识库', 'book-marked'],
    ['finance', '个人财务', 'wallet-minimal'],
    ['quota', 'AI 额度', 'gauge'],
    ['runtime', '运行日历', 'activity'],
  ];
  const options = features.concat([
    ['plans', '我的安排', 'list-checks', '查看今日重点'],
    ['vitaflow', '日程与状态', 'calendar-days', '打开日程'],
    ['memory', '习惯与秩序', 'circle-check', '记录今日习惯'],
    ['weight', '体重管理', 'chart-no-axes-column', '记录与趋势'],
    ['career', '求职投递', 'briefcase-business', '跟进投递'],
    ['projects', '项目动态', 'layers', '查看工具更新'],
    ['compute', '设备与算力', 'monitor', '查看设备'],
    ['directory', '工具目录', 'layout-grid', '查找工具'],
    ['portfolio', '作品集', 'panels-top-left', '打开网站'],
    ['ui-atlas', 'UI 风格图鉴', 'palette', '打开网站'],
    ['model-probe', '模型探测', 'radar', '打开网站'],
    ['attention-trainer', '专注力训练', 'target', '打开网站'],
  ]);
  const defaults = features.map(([id]) => id);
  const setting = 'ops_hub_shortcuts_v1';
  const valid = (ids) => Array.isArray(ids) && ids.length === defaults.length &&
    new Set(ids).size === ids.length && ids.every((id) => options.some(([key]) => key === id));
  function readShortcuts(storage) {
    try {
      const ids = JSON.parse((storage || scope.localStorage).getItem(setting));
      if (valid(ids)) return ids;
    } catch { /* Private browsing and damaged settings keep the built-in shortcuts. */ }
    return defaults.slice();
  }
  function saveShortcuts(ids, storage) {
    if (!valid(ids)) return false;
    try {
      (storage || scope.localStorage).setItem(setting, JSON.stringify(ids));
      return true;
    } catch { return false; }
  }
  function swap(ids, index, id) {
    const next = ids.slice();
    const previous = ids.indexOf(id);
    if (previous !== -1) next[previous] = ids[index];
    next[index] = id;
    return valid(next) ? next : ids;
  }
  function describe(id, snapshot, data) {
    const s = snapshot?.services.find((v) => v.id === id);
    const d = data[id] || {};
    if (!snapshot) return '打开';
    if (id === 'runtime') return '查看全天记录';
    if (s?.restricted) return data.knowledge?.publicReading?.length ? '公开技术动态' : '仅本机可见';
    if (s?.locked) return '需要授权';
    if (s?.status === 'error') return '来源异常';
    if (!s?.asOf) return '暂无数据';
    if (s.asOf !== snapshot.today) return '截至 ' + short(s.asOf);
    if (id === 'english') return d.words?.length ? d.words.length + ' 个单词' : '打开词表';
    if (id === 'news') return d.items?.length ? d.items.length + ' 条资讯' : '暂无新内容';
    if (id === 'knowledge')
      return number(d.pending) && d.pending > 0
        ? d.pending + ' 条待审'
        : number(d.added)
          ? '收录 ' + d.added + ' 篇'
          : '查看知识库';
    if (id === 'finance') return d.missingCount ? d.missingCount + ' 笔待核对' : '更新至 ' + short(s.asOf);
    if (id === 'quota')
      return d.warningCount
        ? d.warningCount + ' 个提醒'
        : s.updatedAt
          ? s.updatedAt.slice(11, 16) + ' 快照'
          : '查看额度';
    return '';
  }
  function shortcuts(snapshot, data, selected = defaults) {
    return (valid(selected) ? selected : defaults).map((key) => {
      const [id, label, mark, hint] = options.find(([k]) => k === key);
      const inner = `<span class="hq-mark">${glyph(mark)}</span><span class="hq-copy"><b>${label}</b><small>${esc(hint || describe(id, snapshot, data))}</small></span>`;
      if (id === 'ui-atlas')
        return `<a class="hq-button hq-ui-atlas" href="https://ops.insistgang.top/ui-atlas/" target="_blank" rel="noopener noreferrer">${inner}</a>`;
      if (id === 'model-probe')
        return `<a class="hq-button hq-model-probe" href="https://ops.insistgang.top/model-probe/" target="_blank" rel="noopener noreferrer">${inner}</a>`;
      if (id === 'portfolio' || id === 'attention-trainer') {
        return `<a class="hq-button hq-${id}" href="https://insistgang.top/${id}/" target="_blank" rel="noopener noreferrer">${inner}</a>`;
      }
      return `<button type="button" data-hub-launch="${id}" class="hq-button hq-${id}">${inner}</button>`;
    }).join('');
  }
  function histogram(services) {
    const bins = Array(24).fill(0);
    for (const s of services || []) {
      if (s.restricted) continue;
      const times = new Set((s.events || []).map((e) => e.time).filter(hm));
      for (const t of times) bins[+t.slice(0, 2)]++;
    }
    return bins;
  }
  function pulse(snapshot) {
    const bins = histogram(snapshot.services);
    const current = +snapshot.now.slice(11, 13);
    const peak = Math.max(1, ...bins);
    const height = 54;
    const n = bins.reduce((a, b) => a + b, 0);
    if (!n) {
      const next = snapshot.services.filter(s => !s.restricted)
        .flatMap(s => (s.schedule || []).filter(t => hm(t) && t > snapshot.now.slice(11, 16))
          .map(time => ({time, name:s.name}))).sort((a,b) => a.time.localeCompare(b.time))[0];
      if (next) return `<div class="hq-chart-top"><b>今日运行</b><span>暂无记录${glyph('arrow-up-right')}</span></div>
        <div class="hq-upcoming"><b>${esc(next.time)}</b><span><small>下次计划</small>${esc(next.name)}</span></div>`;
    }
    const bars = bins
      .map((count, h) => {
        const hgt = count ? Math.round(10 + (count / peak) * height) : 3;
        return `<g><title>${h} 时，${count} 条记录</title>
        <rect x="${h * 16 + 4}" y="4" width="8" height="64" rx="4" fill="currentColor" opacity="${h > current ? '.04' : '.085'}"/>
        <rect x="${h * 16 + 4}" y="${68 - hgt}" width="8" height="${hgt}" rx="${Math.min(4, hgt / 2)}" fill="${h === current ? '#9cf2df' : 'currentColor'}" opacity="${count ? 0.52 + 0.46 * (count / peak) : 0.16}"/></g>`;
      })
      .join('');
    return `<div class="hq-chart-top"><b>今日运行</b><span>${n ? n + ' 条记录' : '暂无记录'}${glyph('arrow-up-right')}</span></div>
      <svg class="hq-chart" aria-hidden="true" viewBox="0 0 384 72" preserveAspectRatio="none">${bars}</svg>
      <div class="hq-scale"><span>00</span><span>06</span><span>12</span><span>18</span><span>24 时</span></div>`;
  }
  // Keep each source in one group. A missing service never becomes a recorded run.
  function sourceGroups(snapshot, data, postponed) {
    const groups = {attention: [], fresh: [], waiting: [], later: [], other: []};
    for (const key of ['finance', 'knowledge', 'quota', 'english', 'news', 'ops']) {
      const source = snapshot.services.find(s => s.id === key);
      if (!source) continue;
      const check = ['error','warning'].includes(source.status) ||
        (key === 'knowledge' && data.knowledge?.pending > 0);
      if (check) groups[postponed.has(key) ? 'later' : 'attention'].push(source);
      else if (source.waitingUntil) groups.waiting.push(source);
      else if (source.status === 'ok' && !source.restricted) groups.fresh.push(source);
      else groups.other.push(source);
    }
    groups.waiting.sort((a, b) => a.waitingUntil.localeCompare(b.waitingUntil));
    return groups;
  }

  function balance(q) {
    if (number(q.mainRemaining) && q.mainRemaining <= 100)
      return {label: '主窗口平均剩余', value:q.mainRemaining, note:'有效周窗和月窗等权计算，5 小时窗单独统计。'};
    if (number(q.weeklyRemaining) && q.weeklyRemaining <= 100)
      return {label: '平均周剩余', value:q.weeklyRemaining, note:'仅包含提供周用量的来源。'};
    return null;
  }

  function quotaLinks(query, matches) {
    const base = 'https://insistgang.top/ai-quota-monitor/';
    return [
      ['history.html', '每日消耗', 'chart-no-axes-column', '额度 用量 历史 趋势'],
      ['subscriptions.html', '订阅账单', 'credit-card', '额度 续费 月度 冲抵'],
    ].filter(([,label,,terms]) => !query || matches([label,terms],query))
      .map(([path,label,icon]) => `<a class="${query ? 'hub-result' : 'quota-deep-link'}" href="${base}${path}" target="_blank" rel="noopener noreferrer">${glyph(icon)}<span>${label}</span>${glyph('arrow-up-right')}</a>`).join('');
  }

  function quota(container, snap, data) {
    const s = snap.services.find((x) => x.id === 'quota');
    const q = data.quota || {};
    const slots = new Map();
    for (const t of s.schedule) if (hm(t)) slots.set(t, false);
    for (const e of s.events) if (hm(e.time)) slots.set(e.time, true);
    const ordered = [...slots.entries()].sort(([a], [b]) => a.localeCompare(b));
    const last = s.updatedAt ? s.updatedAt.slice(11, 16) : '—';
    const current = snap.now.slice(11, 16);
    const next = ordered.find(([t, ran]) => !ran && t > current);
    const slotHTML = ordered
      .map(([t, ran]) => {
        const text = ran ? '已采集' : t > current ? '计划' : '计划时刻';
        return `<li class="${ran ? 'done' : t > current ? 'pending' : 'unseen'}">${glyph(ran ? 'circle-check' : t > current ? 'clock-3' : 'circle-dashed')}<div><b>${esc(t)}</b><span>${text}</span></div></li>`;
      })
      .join('');
    const metric = balance(q);
    const state = s.status === 'error' ? '暂时无法读取额度快照'
      : s.summary === '额度快照已过期' ? s.summary
      : metric ? `${metric.label} ${metric.value}%`
      : number(q.warningCount) ? `${q.warningCount} 个来源需要留意` : '暂未取得余量';
    const caption = number(q.warningCount) && number(q.accountCount)
      ? `共 ${q.accountCount} 个来源，${q.warningCount} 个需留意${number(q.limitedCount) && q.limitedCount > 0 ? '，其中 ' + q.limitedCount + ' 个限流或耗尽' : ''}。${q.publicOnly ? '来自公开看板。' : '来自本机缓存。'}${metric?.note || ''}`
      : '账号明细保留在额度看板，未取得的余量不会按零处理。';
    container.innerHTML = `<div class="hq-page-head"><div><h2>AI 额度监控</h2><p>查看最近一次采集和今天的执行记录。</p></div><a class="hq-primary" target="_blank" rel="noopener noreferrer" href="https://insistgang.top/ai-quota-monitor/">打开额度看板 ${glyph('arrow-up-right')}</a></div>
    <section class="hq-quota-focus"><span class="hq-quota-orb">${glyph('gauge')}</span><div><h3>${esc(state)}</h3><p>${esc(caption)}</p></div><dl>
    <div><dt>最近快照</dt><dd>${esc(short(s.asOf))} ${esc(last)}</dd></div>
    <div><dt>今天已记录</dt><dd>${s.events.length ? s.events.length + ' 次' : '—'}</dd></div>
    <div><dt>下次计划</dt><dd>${esc(next?.[0] || (s.schedule.length ? '明天 ' + s.schedule[0] : '待核实'))}</dd></div></dl></section>
    <nav class="quota-links" aria-label="额度看板分区">${quotaLinks()}</nav>
    <section class="hq-surface hq-slots"><div><h3>采集时间表</h3><button data-hub-nav="runtime">查看运行日历 ${glyph('chevron-right')}</button></div>
    <ul>${slotHTML || '<li>还没有可用记录</li>'}</ul>
    <p>按北京时间排列，实际采集可能晚于计划。</p></section>`;
  }
  const api = { features, describe, shortcuts, histogram, pulse, quota, balance, quotaLinks, sourceGroups, options, defaults, setting, readShortcuts, saveShortcuts, swap };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else scope.OpsOverview = api;
})(typeof window !== 'undefined' ? window : globalThis);
