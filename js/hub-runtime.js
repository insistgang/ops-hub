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
  const views = new WeakMap();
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
    const previous = views.get(container);
    let filter = previous?.filter || 'all',
      project = previous?.project || 'all',
      expanded = previous?.expanded || '';
    if (project !== 'all' && !services.some((s) => s.id === project)) project = 'all';
    let selected = previous?.selected || services.find((s) => s.attention)?.id || services[0]?.id || '';
    let selectedEvent = previous?.selectedEvent || null;
    const attentionCount = services.filter((s) => s.attention).length;
    function status(s) {
      if (s.restricted) return '仅本机';
      if (s.future) return '时间待核对';
      if (s.stale) return '数据滞后';
      if (s.status === 'error' || s.events.some((e) => e.status === 'error')) return '异常';
      if (s.status === 'warning' || s.events.some((e) => e.status === 'warning')) return '需核对';
      if (s.status === 'ok' && (s.issues.length || s.events.some((e) => e.status === 'unknown')))
        return '记录待核实';
      return LABELS[s.status];
    }
    function reason(s) {
      if (s.restricted) return '内容未公开，请在本机查看';
      const failed = s.events.find((e) => e.status !== 'ok');
      if (failed) return failed.label || LABELS[failed.status] + '，请查看来源记录';
      if (s.future) return '时间晚于核对时刻';
      if (s.stale) return '数据或记录早于今天';
      return s.summary || s.issues[0] || s.description || '按来源记录展示';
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
    function detailFor(service) {
      if (!service) return '<p class="hub-runtime-empty">选择项目，查看来源与运行记录。</p>';
      const item = selectedEvent && selectedEvent.service === service.id ? selectedEvent : null;
      const event = item && item.index != null ? service.events[item.index] : null;
      return `<div class="hub-runtime-card-heading"><h3>${esc(service.name)}<small>运行详情</small></h3><span class="hub-runtime-badge${service.attention ? ' is-attention' : service.restricted || service.status === 'unknown' ? ' is-neutral' : ''}">${status(service)}</span></div><p class="hub-runtime-description">${esc(service.summary || service.description || '暂无运行摘要')}</p>${service.description && service.description !== service.summary ? `<p class="hub-runtime-context">${esc(service.description)}</p>` : ''}${item ? `<div class="hub-runtime-node-detail"><strong class="hub-runtime-mono">${esc(event ? event.time : item.time)}</strong><span>${event ? esc(LABELS[event.status] + ' · ' + (event.label || '无附加说明')) : '计划时刻 · 执行待核实'}</span></div>` : ''}<dl class="hub-runtime-facts"><div><dt>最近运行记录</dt><dd>${service.events.length ? service.events[service.events.length - 1].time : '未提供'}<small>${esc(eventDate(service))}</small></dd></div><div><dt>数据截至日</dt><dd>${service.asOf || '未提供'}</dd></div></dl><div class="hub-runtime-detail-foot"><p>${esc(service.restricted ? '仅本机可见，未公开不代表异常。' : service.issues.join(' · ') || '按来源记录展示')}</p><small>${service.updated ? '记录更新：' + esc(service.updated.date + ' ' + service.updated.time + ' ' + service.updated.zone) : '记录更新时间未提供'}${service.source ? ' · ' + esc(service.source) : ''}</small><button type="button" class="hub-runtime-action" data-navigate="${service.id}">${esc(service.actionLabel)} <span aria-hidden="true">↗</span></button></div>`;
    }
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
      if (selectedEvent) {
        const current = visible.find((s) => s.id === selectedEvent.service);
        if (
          !current ||
          (selectedEvent.index != null
            ? !current.events[selectedEvent.index]
            : !current.schedule.includes(selectedEvent.time))
        )
          selectedEvent = null;
      }
      views.set(container, { filter, project, selected, selectedEvent, expanded });
      const service = visible.find((s) => s.id === selected);
      const plans = nextPlans(visible);
      const rows = visible
        .map((s) => {
          const recorded = s.events
            .map(
              (e, i) =>
                `<button type="button" class="hub-runtime-node hub-runtime-node--${e.status}" style="left:${minutes(e.time) / 14.4}%;${i > 0 && minutes(e.time) - minutes(s.events[i - 1].time) < 30 ? 'top:30px' : ''}" data-event="${i}" data-service="${s.id}" aria-label="${esc(s.name + ' ' + e.time + ' ' + LABELS[e.status] + ' ' + e.label)}" title="${esc(e.time + ' · ' + LABELS[e.status] + ' · ' + e.label)}"><span></span></button>`
            )
            .join('');
          const planned = s.schedule
            .filter((time) => !s.events.some((e) => e.time === time) || s.observedDay !== today)
            .map(
              (time) =>
                `<button type="button" class="hub-runtime-node hub-runtime-node--plan" style="left:${minutes(time) / 14.4}%" data-plan="${time}" data-service="${s.id}" aria-label="${esc(s.name)} ${time} 计划，执行待核实" title="${time} · 计划，执行待核实"><span></span></button>`
            )
            .join('');
          const next = nextPlans([s])[0];
          const opened = expanded === s.id;
          return `<div class="hub-runtime-row${selected === s.id ? ' is-selected' : ''}" data-runtime-row="${s.id}"><button type="button" class="hub-runtime-service" data-select="${s.id}" aria-pressed="${selected === s.id}"><span class="hub-runtime-service-mark"><i data-lucide="${SYMBOLS[s.id]}" aria-hidden="true"></i></span><span><strong>${esc(s.name)}</strong><small>${esc(s.source || '来源未提供')}</small></span></button><button type="button" class="hub-runtime-row-status${s.attention ? ' is-attention' : s.restricted || s.status === 'unknown' ? ' is-neutral' : ''}" data-select="${s.id}"><span>${status(s)}</span><small>${esc(reason(s))}</small></button><div class="hub-runtime-track">${clock ? `<span class="hub-runtime-nowline" style="left:${clock.seconds / 864}%"></span>` : ''}${planned}${recorded}${s.observedDay && s.observedDay !== today ? `<span class="hub-runtime-track-date">${s.observedDay} 记录</span>` : ''}</div><div class="hub-runtime-row-end"><span>${s.restricted ? '仅本机' : s.asOf ? '数据 ' + s.asOf.slice(5).replace('-', '.') : '数据日期未提供'}</span><button type="button" data-navigate="${s.id}" aria-label="${esc(s.name + ' · ' + s.actionLabel)}">${esc(s.actionLabel)} <span aria-hidden="true">↗</span></button></div><button type="button" class="hub-runtime-expand" data-times="${s.id}" aria-expanded="${opened}" aria-controls="runtime-mobile-${s.id}"><span>${s.events.length ? '运行记录 ' + s.events[s.events.length - 1].time : '运行时刻未提供'}${next ? ' · 下次 ' + (next.tomorrow ? '明天 ' : '') + next.time : ''}</span><span>${opened ? '收起' : '详情 / 时间'} <span aria-hidden="true">${opened ? '−' : '+'}</span></span></button><div class="hub-runtime-mobile-events" id="runtime-mobile-${s.id}"${opened ? '' : ' hidden'}><div class="hub-runtime-inline-detail">${detailFor(s)}</div><p class="hub-runtime-mobile-caption">${esc(eventDate(s))} · 实心为运行记录，虚线为计划</p><div class="hub-runtime-chips">${s.events.map((e, i) => `<button type="button" class="hub-runtime-chip hub-runtime-chip--${e.status}" data-event="${i}" data-service="${s.id}">${e.time}<span>${LABELS[e.status]}</span></button>`).join('')}${s.schedule.map((time) => `<button type="button" class="hub-runtime-chip hub-runtime-chip--plan" data-plan="${time}" data-service="${s.id}">${time}<span>计划</span></button>`).join('')}${!s.events.length && !s.schedule.length ? '<span class="hub-runtime-muted">暂无时间记录</span>' : ''}</div></div></div>`;
        })
        .join('');
      const planContent = plans.length
        ? `<ul>${plans.map((p) => `<li><span class="hub-runtime-next-time">${p.tomorrow ? '<small>明天</small>' : ''}${p.time}</span><button type="button" data-plan="${p.time}" data-service="${p.s.id}">${esc(p.s.name)} <span aria-hidden="true">↗</span></button></li>`).join('')}</ul><p class="hub-runtime-muted">计划用于对照，执行结果以记录为准。</p>`
        : `<p class="hub-runtime-empty">${clock ? '暂无已配置计划' : '缺少当日核对时间，暂不推算计划'}</p>`;
      container.innerHTML = `<section class="hub-runtime" aria-label="运行日历"><div class="hub-runtime-intro"><div><span class="hub-runtime-eyebrow">运行与更新</span><h2>运行日历</h2><p>${today || '运行日期未提供'}<span> · </span>${clock ? '核对于 ' + clock.time + ' ' + esc(clock.zone) : '核对时间待提供'}</p></div>${attentionCount ? `<button type="button" class="hub-runtime-attention" data-attention>需核对 <strong>${attentionCount}</strong> 项 <span aria-hidden="true">↗</span></button>` : `<span class="hub-runtime-muted">${services.length ? services.length + ' 个项目 · 按来源核对' : '等待项目记录'}</span>`}</div><div class="hub-runtime-layout"><div class="hub-runtime-panel hub-runtime-calendar"><div class="hub-runtime-toolbar"><div><h3>全天运行轨迹 <small>${visible.length} 个项目</small></h3><p class="hub-runtime-toolbar-note"><span class="hub-runtime-desktop-label">24 小时 · </span><span class="hub-runtime-mobile-label">今日简表 · </span>先核对原因，再进入项目</p></div><div class="hub-runtime-controls"><div class="hub-runtime-filters" role="group" aria-label="运行筛选">${[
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
        )}</div><select data-project aria-label="筛选项目"><option value="all">所有项目</option>${services.map((s) => `<option value="${s.id}"${project === s.id ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div></div><p class="hub-runtime-filter-result" role="status">${filter === 'attention' ? '需核对' : filter === 'plan' ? '有计划' : '当前显示'} · ${visible.length} 项${project !== 'all' ? ' · ' + esc(services.find((s) => s.id === project)?.name) : ''}</p><div class="hub-runtime-timeline"><div class="hub-runtime-axis"><span>项目 / 来源</span><span>状态与原因</span><div>${[0, 6, 12, 18, 24].map((h) => `<span style="left:${(h / 24) * 100}%">${String(h).padStart(2, '0')}${h === 0 || h === 24 ? ':00' : ''}</span>`).join('')}</div><span>数据 / 入口</span></div>${rows || `<div class="hub-runtime-empty">${services.length ? '没有符合条件的项目' : '暂无运行数据'}${services.length ? '<button type="button" class="hub-runtime-action" data-reset>显示全部</button>' : '<p>接入项目记录后，可在这里核对执行与计划。</p>'}</div>`}</div><div class="hub-runtime-legend"><span><i></i>运行记录</span><span><i class="is-plan"></i>计划</span><span>计划不代表已执行 · 仅本机内容未公开</span></div></div><aside class="hub-runtime-bottom"><section class="hub-runtime-panel hub-runtime-detail" aria-label="项目运行详情" aria-live="polite">${detailFor(service)}</section><section class="hub-runtime-panel hub-runtime-upcoming"><div class="hub-runtime-card-heading"><h3>下一次计划</h3><small>按当前筛选</small></div>${planContent}</section></aside></div></section>`;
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
      let focus = d.filter != null ? '[data-filter="' + d.filter + '"]' : null;
      if (d.filter && ['all', 'attention', 'plan'].includes(d.filter)) {
        filter = d.filter;
        selectedEvent = null;
      } else if (d.attention != null) {
        filter = 'attention';
        project = 'all';
        selectedEvent = null;
        focus = '[data-filter="attention"]';
      } else if (d.reset != null) {
        filter = 'all';
        project = 'all';
        focus = '[data-filter="all"]';
      } else if (d.select && services.some((s) => s.id === d.select)) {
        selected = d.select;
        expanded = selected;
        selectedEvent = null;
        focus = '[data-select="' + selected + '"]';
      } else if (d.times && services.some((s) => s.id === d.times)) {
        selected = d.times;
        expanded = expanded === selected ? '' : selected;
        selectedEvent = null;
        focus = '[data-times="' + selected + '"]';
      } else if (d.event != null && services.some((s) => s.id === d.service && s.events[+d.event])) {
        selected = d.service;
        expanded = selected;
        selectedEvent = { service: selected, index: +d.event };
      } else if (d.plan && services.some((s) => s.id === d.service && s.schedule.includes(d.plan))) {
        selected = d.service;
        expanded = selected;
        selectedEvent = { service: selected, time: d.plan };
      } else return;
      draw();
      const mobile = global.matchMedia?.('(max-width: 760px)').matches;
      const inline = '[data-runtime-row="' + selected + '"] .hub-runtime-inline-detail';
      const focusTarget = focus
        ? container.querySelector(focus)
        : container.querySelector(mobile ? inline : '.hub-runtime-detail');
      if (focusTarget) {
        if (!focus) focusTarget.setAttribute('tabindex', '-1');
        focusTarget.focus({ preventScroll: true });
      }
      if (d.select || d.times || d.event != null || d.plan) {
        const target = mobile
          ? container.querySelector(
              d.event != null || d.plan ? inline : '[data-runtime-row="' + selected + '"]'
            )
          : container.querySelector('.hub-runtime-detail');
        target?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
      }
    };
    container.onchange = function (event) {
      if (event.target.matches('[data-project]')) {
        project = event.target.value;
        selectedEvent = null;
        draw();
        container.querySelector('[data-project]')?.focus({ preventScroll: true });
      }
    };
    // Snapshot refreshes retain the current view and keyboard focus.
    const active = global.document?.activeElement;
    const activeData = active && container.contains(active) ? active.dataset : null;
    draw();
    if (activeData) {
      const key = ['filter', 'select', 'times', 'project', 'navigate', 'event', 'plan'].find(
        (k) => activeData[k] != null
      );
      if (key && /^[a-z0-9:_-]*$/i.test(activeData[key])) {
        const qualifier = activeData.service ? '[data-service="' + activeData.service + '"]' : '';
        container
          .querySelector('[data-' + key + '="' + activeData[key] + '"]' + qualifier)
          ?.focus({ preventScroll: true });
      }
    }
  }
  global.OpsRuntime = Object.freeze({ render });
})(window);
