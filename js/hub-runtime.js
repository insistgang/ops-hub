/* Ops Hub · read-only runtime calendar. No execution or persistent state. */
(function (global) {
  'use strict';
  const SYMBOLS = {
    news: 'newspaper',
    english: 'graduation-cap',
    knowledge: 'book-marked',
    quota: 'chart-no-axes-column',
    finance: 'wallet-minimal',
    ops: 'panels-top-left',
  };
  const IDS = new Set(['ops', 'finance', 'news', 'english', 'knowledge', 'quota']);
  const LABELS = { ok: '正常', warning: '需核对', unknown: '待核实', error: '异常' };
  const esc = (value) =>
    String(value == null ? '' : value).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
    );
  const text = (value) => (typeof value === 'string' ? value : '');
  function day(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return '';
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : '';
  }
  function stamp(value) {
    if (
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value || '') ||
      !day(value.slice(0, 10))
    )
      return null;
    const epoch = Date.parse(value);
    if (
      !Number.isFinite(epoch) ||
      +value.slice(11, 13) > 23 ||
      +value.slice(14, 16) > 59 ||
      +(value.slice(17, 19).match(/^\d{2}$/) || ['0'])[0] > 59
    )
      return null;
    return {
      epoch,
      date: value.slice(0, 10),
      time: value.slice(11, 16),
      seconds:
        +value.slice(11, 13) * 3600 +
        +value.slice(14, 16) * 60 +
        +(value.slice(17, 19).match(/^\d{2}$/) || ['0'])[0],
      zone: value.endsWith('Z') ? 'UTC' : 'UTC' + value.slice(-6),
    };
  }
  const minutes = (value) =>
    /^([01]\d|2[0-3]):[0-5]\d$/.test(value || '') ? +value.slice(0, 2) * 60 + +value.slice(3) : null;
  function render(container, input, navigate) {
    if (!container || typeof container.innerHTML !== 'string') return;
    const data = input && typeof input === 'object' ? input : {};
    const today = day(data.today);
    const now = stamp(data.now);
    const clock = now && today && now.date === today ? now : null;
    const seen = new Set();
    const services = (Array.isArray(data.services) ? data.services : [])
      .filter((s) => s && IDS.has(s.id) && !seen.has(s.id) && seen.add(s.id))
      .map((s) => {
        const updated = stamp(s.updatedAt);
        // Compare observed instants in the clock's timezone, rather than the browser's timezone.
        let observedDay = updated ? updated.date : '';
        if (updated && now) {
          const offset =
            now.zone === 'UTC'
              ? 0
              : (now.zone[3] === '-' ? -1 : 1) * (+now.zone.slice(4, 6) * 60 + +now.zone.slice(7, 9));
          observedDay = new Date(updated.epoch + offset * 60000).toISOString().slice(0, 10);
        }
        const stale = !!(today && ((day(s.asOf) && s.asOf < today) || (observedDay && observedDay < today)));
        const future =
          !!(today && ((day(s.asOf) && s.asOf > today) || (observedDay && observedDay > today))) ||
          !!(updated && now && updated.epoch > now.epoch);
        const events = (Array.isArray(s.events) ? s.events : [])
          .filter((e) => e && minutes(e.time) !== null)
          .map((e) => ({
            time: e.time,
            status: LABELS[e.status] ? e.status : 'unknown',
            label: text(e.label),
          }))
          .sort((a, b) => minutes(a.time) - minutes(b.time));
        const schedule = [
          ...new Set((Array.isArray(s.schedule) ? s.schedule : []).filter((t) => minutes(t) !== null)),
        ].sort();
        const status = LABELS[s.status] ? s.status : 'unknown';
        const issues = [];
        if (stale) issues.push('数据或记录早于今天');
        if (future) issues.push('时间晚于核对时刻');
        if (!updated && !day(s.asOf)) issues.push('未提供更新时间');
        if (!events.length) issues.push('暂无执行时刻');
        if (
          clock &&
          (!observedDay || observedDay === today) &&
          events.some((e) => minutes(e.time) * 60 > clock.seconds)
        )
          issues.push('记录时刻晚于当前时间');
        const restricted = s.restricted === true;
        const attention =
          !restricted &&
          (status !== 'ok' || stale || future || issues.length > 0 || events.some((e) => e.status !== 'ok'));
        return {
          id: s.id,
          restricted,
          name: text(s.name) || s.id,
          source: text(s.source),
          description: text(s.description),
          summary: text(s.summary),
          actionLabel: text(s.actionLabel) || '打开项目',
          status,
          updated,
          observedDay,
          stale,
          future,
          asOf: day(s.asOf),
          events,
          schedule,
          issues,
          attention,
        };
      });
    let filter = 'all',
      project = 'all';
    let selected = services.find((s) => s.attention)?.id || services[0]?.id || '';
    let selectedEvent = null;
    const attentionCount = services.filter((s) => s.attention).length;
    function status(s) {
      return s.restricted
        ? '本机专属'
        : s.future
          ? '时间待核对'
          : s.stale
            ? '数据滞后'
            : s.status === 'ok' && s.issues.length
              ? '记录待核实'
              : LABELS[s.status];
    }
    function nextPlans(list) {
      if (!clock) return [];
      return list
        .flatMap((s) => s.schedule.map((time) => ({ s, time, tomorrow: minutes(time) * 60 < clock.seconds })))
        .sort(
          (a, b) =>
            +a.tomorrow - +b.tomorrow || minutes(a.time) - minutes(b.time) || a.s.name.localeCompare(b.s.name)
        )
        .slice(0, 4);
    }
    const eventDate = (s) =>
      s.observedDay && s.observedDay !== today
        ? s.observedDay + ' 记录'
        : s.updated
          ? '来源记录'
          : '记录日期未提供';
    function draw() {
      const visible = services.filter(
        (s) =>
          (project === 'all' || s.id === project) &&
          (filter === 'all' ||
            (filter === 'attention' && s.attention) ||
            (filter === 'plan' && s.schedule.length))
      );
      if (!visible.some((s) => s.id === selected)) {
        selected = visible[0]?.id || '';
        selectedEvent = null;
      }
      const service = visible.find((s) => s.id === selected);
      const plans = nextPlans(visible);
      const rows = visible
        .map((s) => {
          const recorded = s.events
            .map(
              (e, i) =>
                `<button type="button" class="hub-runtime-node hub-runtime-node--${e.status}" style="left:${minutes(e.time) / 14.4}%;${i > 0 && minutes(e.time) - minutes(s.events[i - 1].time) < 30 ? 'top:40px' : ''}" data-event="${i}" data-service="${s.id}" aria-label="${esc(s.name + ' ' + e.time + ' ' + LABELS[e.status] + ' ' + e.label)}" title="${esc(e.time + ' · ' + LABELS[e.status] + ' · ' + e.label)}"><span></span></button>`
            )
            .join('');
          const planned = s.schedule
            .filter((time) => !s.events.some((e) => e.time === time) || s.observedDay !== today)
            .map(
              (time) =>
                `<button type="button" class="hub-runtime-node hub-runtime-node--plan" style="left:${minutes(time) / 14.4}%" data-plan="${time}" data-service="${s.id}" aria-label="${esc(s.name)} ${time} 计划，执行待核实" title="${time} · 计划，执行待核实"><span></span></button>`
            )
            .join('');
          return `<div class="hub-runtime-row${selected === s.id ? ' is-selected' : ''}"><button type="button" class="hub-runtime-service" data-select="${s.id}" aria-pressed="${selected === s.id}"><span class="hub-runtime-service-mark"><i data-lucide="${SYMBOLS[s.id]}" aria-hidden="true"></i></span><span><strong>${esc(s.name)}</strong><small>${esc(s.source || '来源未提供')}</small></span></button><div class="hub-runtime-track">${clock ? `<span class="hub-runtime-nowline" style="left:${clock.seconds / 864}%"></span>` : ''}${planned}${recorded}${s.events.length ? `<span class="hub-runtime-track-label" style="left:clamp(20px,${minutes(s.events[s.events.length - 1].time) / 14.4}%,calc(100% - 20px))">${s.events[s.events.length - 1].time}</span>` : ''}${s.observedDay && s.observedDay !== today ? `<span class="hub-runtime-track-date">${s.observedDay} 记录</span>` : ''}</div><button type="button" class="hub-runtime-row-status${s.attention ? ' is-attention' : ''}" data-select="${s.id}"><span>${status(s)}</span><small>${s.restricted ? '未公开' : s.asOf ? '截至 ' + s.asOf.slice(5).replace('-', '.') : s.events.length + ' 个记录时刻'}</small></button><div class="hub-runtime-mobile-events"><span class="hub-runtime-mobile-caption">${eventDate(s)}</span>${s.events.map((e, i) => `<button type="button" class="hub-runtime-chip hub-runtime-chip--${e.status}" data-event="${i}" data-service="${s.id}">${e.time}<span>${LABELS[e.status]}</span></button>`).join('')}${s.schedule.map((time) => `<button type="button" class="hub-runtime-chip hub-runtime-chip--plan" data-plan="${time}" data-service="${s.id}">${time}<span>计划</span></button>`).join('')}${!s.events.length && !s.schedule.length ? '<span class="hub-runtime-muted">暂无时间记录</span>' : ''}</div></div>`;
        })
        .join('');
      let detail = '<p class="hub-runtime-empty">选择项目，查看来源与运行记录。</p>';
      if (service) {
        const item = selectedEvent && selectedEvent.service === service.id ? selectedEvent : null;
        const event = item && item.index != null ? service.events[item.index] : null;
        detail = `<div class="hub-runtime-card-heading"><h3>${esc(service.name)}<small>运行详情</small></h3><span class="hub-runtime-badge${service.attention ? ' is-attention' : ''}">${status(service)}</span></div><p class="hub-runtime-description">${esc(service.summary || service.description || '暂无运行摘要')}</p>${item ? `<div class="hub-runtime-node-detail"><strong class="hub-runtime-mono">${esc(event ? event.time : item.time)}</strong><span>${event ? esc(LABELS[event.status] + ' · ' + (event.label || '无附加说明')) : '计划时刻 · 执行待核实'}</span></div>` : ''}<dl class="hub-runtime-facts"><div><dt>最近记录时刻</dt><dd>${service.events.length ? service.events[service.events.length - 1].time : '未提供'}<small>${esc(eventDate(service))}</small></dd></div><div><dt>数据截至</dt><dd>${service.asOf || '未提供'}</dd></div></dl><div class="hub-runtime-detail-foot"><div><p>${esc(service.issues.join(' · ') || '按来源记录展示')}</p><small>${service.updated ? '更新：' + esc(service.updated.date + ' ' + service.updated.time + ' ' + service.updated.zone) : '更新时间未提供'}${service.source ? ' · ' + esc(service.source) : ''}</small></div><button type="button" class="hub-runtime-action" data-navigate="${service.id}">${esc(service.actionLabel)} <span aria-hidden="true">↗</span></button></div>`;
      }
      container.innerHTML = `<section class="hub-runtime" aria-label="运行日历"><div class="hub-runtime-intro"><div><h2>运行日历</h2><p>${today || '运行日期未提供'}<span> · </span>${clock ? clock.time + ' ' + esc(clock.zone) : '核对时间待提供'}</p></div>${attentionCount ? `<button type="button" class="hub-runtime-attention" data-attention>需核对 <strong>${attentionCount}</strong> 个项目 <span aria-hidden="true">↗</span></button>` : `<span class="hub-runtime-muted">${services.length ? services.length + ' 个项目 · 按来源核对' : '等待项目记录'}</span>`}</div><div class="hub-runtime-panel"><div class="hub-runtime-toolbar"><h3>全天运行轨迹 <small>${visible.length} 个项目</small></h3><div class="hub-runtime-controls"><div class="hub-runtime-filters" role="group" aria-label="运行筛选">${[
        ['all', '全部'],
        ['attention', '需核对 ' + attentionCount],
        ['plan', '有计划'],
      ]
        .map(
          ([id, label]) =>
            `<button type="button" data-filter="${id}" aria-pressed="${filter === id}">${label}</button>`
        )
        .join(
          ''
        )}</div><select data-project aria-label="筛选项目"><option value="all">所有项目</option>${services.map((s) => `<option value="${s.id}"${project === s.id ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div></div><div class="hub-runtime-timeline"><div class="hub-runtime-axis"><span>项目 / 来源</span><div>${[0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) => `<span style="left:${(h / 24) * 100}%">${String(h).padStart(2, '0')}${h === 0 || h === 24 ? ':00' : ''}</span>`).join('')}</div><span>产出状态</span></div>${rows || `<div class="hub-runtime-empty">${services.length ? '没有符合条件的项目' : '暂无运行数据'}${services.length ? '<button type="button" class="hub-runtime-action" data-reset>显示全部</button>' : '<p>接入项目记录后，可在这里核对执行与计划。</p>'}</div>`}</div><div class="hub-runtime-legend"><span><i></i>记录时刻</span><span><i class="is-plan"></i>计划时刻</span><span class="hub-runtime-muted">计划不代表已执行</span></div></div><div class="hub-runtime-bottom"><section class="hub-runtime-panel hub-runtime-detail" aria-label="项目运行详情" aria-live="polite">${detail}</section><section class="hub-runtime-panel hub-runtime-upcoming"><div class="hub-runtime-card-heading"><h3>下一次计划</h3><small>按当前筛选</small></div>${plans.length ? `<ul>${plans.map((p) => `<li><span class="hub-runtime-next-time">${p.tomorrow ? '<small>明天</small>' : ''}${p.time}</span><button type="button" data-navigate="${p.s.id}">${esc(p.s.name)} <span aria-hidden="true">↗</span></button></li>`).join('')}</ul><p class="hub-runtime-muted">计划用于对照，执行结果以记录为准。</p>` : `<p class="hub-runtime-empty">${clock ? '暂无已配置计划' : '缺少当日核对时间，暂不推算计划'}</p>`}</section></div></section>`;
      global.safeCreateIcons?.();
    }
    container.onclick = function (event) {
      const button = event.target.closest('button');
      if (!button || !container.contains(button)) return;
      const d = button.dataset;
      if (d.navigate && services.some((s) => s.id === d.navigate)) {
        if (typeof navigate === 'function') navigate(d.navigate);
        return;
      }
      const focus =
        d.filter != null
          ? '[data-filter="' + d.filter + '"]'
          : d.select
            ? '[data-select="' + d.select + '"]'
            : null;
      if (d.filter) {
        filter = d.filter;
        selectedEvent = null;
      } else if (d.attention != null) {
        filter = 'attention';
        project = 'all';
        selectedEvent = null;
      } else if (d.reset != null) {
        filter = 'all';
        project = 'all';
      } else if (d.select) {
        selected = d.select;
        selectedEvent = null;
      } else if (d.event != null) {
        selected = d.service;
        selectedEvent = { service: selected, index: +d.event };
      } else if (d.plan) {
        selected = d.service;
        selectedEvent = { service: selected, time: d.plan };
      } else return;
      draw();
      const focusTarget = focus
        ? container.querySelector(focus)
        : container.querySelector('.hub-runtime-detail');
      if (focusTarget) {
        if (!focus) focusTarget.setAttribute('tabindex', '-1');
        focusTarget.focus({ preventScroll: true });
      }
    };
    container.onchange = function (event) {
      if (event.target.matches('[data-project]')) {
        project = event.target.value;
        selectedEvent = null;
        draw();
        container.querySelector('[data-project]')?.focus();
      }
    };
    draw();
  }
  global.OpsRuntime = Object.freeze({ render });
})(window);
