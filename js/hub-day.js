/* Today's view joins the existing controllers. No copy of the ledger or task list is stored here. */
(function (scope) {
  'use strict';
  const dates = (s) =>
    typeof s === 'string' &&
    /^\d{4}-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s;
  const names = { english: '去学习', finance: '看流水', news: '读资讯', knowledge: '看文章' };
  function destination(id) {
    if (typeof id !== 'string') return null;
    const m = /^hub-(english|finance|news|knowledge)-(\d{4}-\d\d-\d\d)(?:-(\d{4}-\d\d-\d\d))?$/.exec(id);
    if (!m || !dates(m[2])) return null;
    if (m[1] === 'english' ? !dates(m[3]) || m[3] > m[2] : !!m[3]) return null;
    return { kind: m[1], day: m[2], edition: m[3] || '', label: names[m[1]] };
  }
  function taskFor(items, kind, day, edition) {
    return items.find((task) => {
      const source = destination(task.id);
      return (
        source &&
        source.kind === kind &&
        source.day === day &&
        (kind !== 'english' || source.edition === edition)
      );
    });
  }
  function dailyState(day, focus, planner) {
    const available = focus?.available === true && focus.day === day;
    const targets = available ? focus.items : [];
    const ready = planner && !planner.error && Array.isArray(planner.todos);
    const tasks = ready ? planner.todos : [];
    const rows = [
      ...targets.map((item, i) => ({ ...item, type: 'focus', index: i })),
      ...tasks.map((item, i) => ({ ...item, type: 'task', done: item.completed === true, index: i })),
    ];
    const done = rows.filter((r) => r.done).length;
    return {
      day,
      ready: !!ready,
      available,
      blocked: !ready || !!planner.conflict,
      tasks,
      rows: rows.sort((a, b) => Number(a.done) - Number(b.done)),
      done,
      total: rows.length,
      remaining: rows.length - done,
    };
  }
  function create({ go, getData, getRoute, getSection, now, icons, esc, showDiff, openLesson, showFinance }) {
    const $ = (id) => scope.document.getElementById(id);
    const icon = (id) => `<i data-lucide="${id}" aria-hidden="true"></i>`;
    const short = (d) => (dates(d) ? d.slice(5).replace('-', '/') : '');
    const text = (v) => esc(String(v ?? ''));
    const btn = (action, name, extra = '') =>
      `<button type="button" data-day-action="${action}" ${extra}>${name}</button>`;
    const read = (fn) => {
      try {
        return fn();
      } catch {
        return null;
      }
    };
    let dayState,
      progress,
      expanded = false,
      amounts = false,
      message = '',
      lastDay;
    function period() {
      const ledger = scope.OpsFinanceNative;
      if (read(() => ledger?.getSummary()?.status) !== 'ready') return null;
      return read(() => ledger.getPeriodSummary());
    }
    function controls(kind) {
      if (!Object.hasOwn(names, kind)) return '';
      if (kind === 'english' && !progress?.date) return '';
      const match = taskFor(dayState.tasks, kind, dayState.day, progress?.date);
      if (match)
        return btn(
          'mark',
          icon(match.completed ? 'circle-check' : 'circle') + (match.completed ? '日程已完成' : '完成日程'),
          `data-task-id="${text(match.id)}" aria-pressed="${!!match.completed}" ${dayState.blocked ? 'disabled' : ''}`
        );
      const title = { english: '六级学习', finance: '财务核对', news: '资讯阅读', knowledge: '技术阅读' }[
        kind
      ];
      return btn(
        'plan',
        icon('calendar-plus') + '加入日程',
        `data-kind="${kind}" aria-label="将${title}加入今日日程" ${dayState.blocked ? 'disabled' : ''}`
      );
    }
    function agenda() {
      const s = dayState;
      const empty = !s.ready
        ? '日程暂未就绪，请在日程页核对。'
        : !s.available
          ? '重点暂时无法读取，请在我的安排中核对。'
          : '可以先写下今天的重点，或把学习和财务核对加入日程。';
      const list = s.rows
        .slice(0, expanded ? s.total : 4)
        .map((item) => {
          const source = item.type === 'task' && destination(item.id);
          const flag = item.type === 'focus' ? '重点' : source ? '' : '日程';
          const control = btn(
            'toggle',
            icon(item.done ? 'circle-check' : 'circle'),
            `data-item="${item.type}-${item.index}" aria-label="${item.done ? '撤销完成' : '标为完成'}：${text(item.text)}" aria-pressed="${item.done}" ${item.type === 'task' && s.blocked ? 'disabled' : ''}`
          );
          return `<li class="${item.done ? 'is-done' : ''}">${control}<span>${text(item.text)}</span>
          ${source ? `<button type="button" data-day-open="${text(item.id)}">${source.label}${icon('arrow-up-right')}</button>` : `<small>${flag}</small>`}</li>`;
        })
        .join('');
      const count = s.total ? `完成 ${s.done} / ${s.total}` : s.ready && s.available ? '暂无安排' : '待核对';
      const warning =
        !s.available || !s.ready ? empty : s.blocked ? '日程存在同步冲突，请先在日程页核对。' : '';
      return `<div class="day-heading"><h2>${icon('list-checks')}今日清单</h2><span>${count}</span></div>
        ${list ? `<ul class="day-list">${list}</ul>` : `<p class="day-empty">${empty}</p>`}
        ${list && warning ? `<p class="day-alert">${warning}</p>` : ''}
        <div class="day-links">${btn('schedule', '打开日程' + icon('chevron-right'))}
          ${s.total > 4 ? btn('more', expanded ? '收起' : `查看全部 ${s.total} 项`) : btn('plans', '管理重点')}</div>`;
    }
    function study() {
      const p = progress;
      const headline = `<div class="day-heading"><h2>${icon('graduation-cap')}六级学习</h2><span>${p ? short(p.date) + ' 词表' : ''}</span></div>`;
      if (!p)
        return (
          headline +
          '<p class="day-empty">暂未取得词表。进入学习区查看来源。</p><div class="day-links">' +
          btn('study', '打开学习区') +
          '</div>'
        );
      const complete = p.learned === p.total;
      return (
        headline +
        `<p class="day-keyword" lang="en">${text(p.word)}</p>
        <div class="day-track"><span>第 ${p.index + 1} / ${p.total} 词</span><span>已学 ${p.learned} / ${p.total}</span></div>
        <progress max="${p.total}" value="${p.learned}" aria-label="本期已学单词"></progress>
        <div class="day-links">${btn('study', (complete ? '回顾本期' : '继续学习') + icon('chevron-right'))}${controls('english')}</div>`
      );
    }
    function money(v) {
      if (!Number.isFinite(v)) return '—';
      return amounts
        ? '¥' + v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : '••••';
    }
    function finance() {
      const f = period();
      if (!f) amounts = false;
      const status = read(() => scope.OpsFinanceNative?.getSummary()?.status);
      const hint =
        status === 'locked'
          ? '账本需要授权，金额已隐藏。'
          : status === 'error'
            ? '账本读取失败，请进入财务页重试。'
            : status === 'ready'
              ? '当前期间没有可核对的汇总。'
              : '正在读取已发布账本…';
      const review = getData().finance;
      const alert = f && review?.missingCount > 0 ? btn('review', `${review.missingCount} 笔待核对`) : '';
      return `<div class="day-heading"><h2>${icon('wallet-minimal')}个人财务</h2>
        ${f ? btn('reveal', icon(amounts ? 'eye-off' : 'eye'), `aria-label="${amounts ? '隐藏金额' : '查看金额'}" aria-pressed="${amounts}"`) : ''}</div>
        ${
          f
            ? `<p class="day-period">${text(f.label)} · ${f.count > 0 ? '支出明细 ' + f.count + ' 笔' : f.expense > 0 ? '仅有汇总' : '暂无逐笔记录'}</p>
          <dl class="day-balance"><div><dt>支出</dt><dd>${money(f.expense)}</dd></div>
          <div><dt>收入</dt><dd>${money(f.income)}</dd></div></dl>`
            : `<p class="day-empty">${hint}</p>`
        }
        <div class="day-links">${btn('spend', '查看流水' + icon('chevron-right'))}${alert}${controls('finance')}</div>`;
    }
    function refresh() {
      const day = now();
      if (day !== lastDay) {
        expanded = false;
        amounts = false;
        message = '';
        lastDay = day;
      }
      const planner = read(
        () => scope.OpsVitaFlowNative?.isReady() && scope.OpsVitaFlowNative.getSummary(day)
      );
      dayState = dailyState(
        day,
        read(() => scope.OpsFocus?.getSummary()),
        planner
      );
      progress = read(() => scope.OpsReader?.getProgress(getData()));
      const route = getRoute();
      const bar = $('day-context');
      const isReader = route === 'reader';
      const show = isReader || route === 'finance' || route === 'vitaflow';
      bar.hidden = !show;
      if (show) {
        const kind = isReader ? getSection() : route;
        const label =
          kind === 'english' && progress
            ? short(progress.date) + ' 词表 · 已学 ' + progress.learned + '/' + progress.total
            : {
                english: '六级学习',
                finance: '核对财务流水',
                news: '阅读 AI 资讯',
                knowledge: '查看技术知识库',
                vitaflow: '日程与精力',
              }[kind];
        bar.innerHTML =
          btn('home', icon('arrow-left') + '回到今天') +
          `<span>${text(label)}</span>` +
          controls(kind) +
          (kind === 'vitaflow'
            ? btn('plans', '管理今日重点')
            : btn('schedule', '今日日程' + icon('chevron-right')));
      } else bar.replaceChildren();
      if (route !== 'today') {
        amounts = false;
        $('day-money').replaceChildren();
      } else {
        $('day-list').innerHTML = agenda();
        $('day-study').innerHTML = study();
        $('day-money').innerHTML = finance();
        const s = dayState;
        scope.OpsMotion?.update(s, progress);
        $('hub-summary').textContent = s.total
          ? s.remaining
            ? `今天还有 ${s.remaining} 项安排`
            : s.ready && s.available
              ? '今天的安排已完成'
              : '今天的安排'
          : '今天的安排';
      }
      $('day-feedback').textContent = message;
      icons();
    }
    function toggleTask(item) {
      const api = scope.OpsVitaFlowNative;
      const current = api?.getSummary(dayState.day);
      const matches = current?.todos?.filter((r) => r.id === item?.id) || [];
      if (
        current?.conflict ||
        current?.error ||
        matches.length !== 1 ||
        matches[0].text !== item.text ||
        matches[0].completed !== item.completed
      )
        throw Error('stale');
      api.toggleTodo(item.id);
    }
    function handle(button) {
      const { dayAction: action, dayOpen: id, kind } = button.dataset;
      if (!id && !action) return false;
      if (button.disabled) return true;
      message = '';
      if (id) {
        const target = destination(id);
        if (target?.kind === 'finance') showFinance('spend');
        else if (target?.kind === 'english') openLesson(target.edition);
        else if (target) go('reader', target.kind);
        return true;
      }
      if (action === 'home') go('today');
      else if (action === 'plans') go('plans');
      else if (action === 'schedule') scope.OpsVitaFlow?.open('dailyPlan');
      else if (action === 'study') go('reader', 'english');
      else if (action === 'spend') showFinance('spend');
      else if (action === 'review') showDiff();
      else {
        if (dayState.day !== now()) {
          refresh();
          $('day-feedback').textContent = '日期已变化，请核对后再操作。';
          return true;
        }
        const parent = button.closest('#day-context, #day-board .day-panel');
        let accepted = false;
        try {
          if (action === 'plan') {
            const res = scope.OpsVitaFlowNative.addWorkspaceTask(kind, dayState.day, progress?.date);
            accepted = res.added;
            message = res.added ? '已加入今日日程。' : '今日日程中已有这项安排。';
          } else if (action === 'toggle') {
            const item = dayState.rows.find((r) => r.type + '-' + r.index === button.dataset.item);
            if (!item) throw Error('stale');
            if (item.type === 'focus') {
              if (!scope.OpsFocus.toggle(dayState.day, item.index, item)) throw Error('stale');
            } else toggleTask(item);
          } else if (action === 'mark') {
            toggleTask(dayState.tasks.find((r) => r.id === button.dataset.taskId));
          } else if (action === 'more') expanded = !expanded;
          else if (action === 'reveal') amounts = !amounts;
        } catch {
          message = '未能保存。请核对日程、同步状态或浏览器存储。';
        }
        refresh();
        const target =
          parent &&
          [...parent.querySelectorAll('button')].find((next) =>
            action === 'toggle'
              ? next.dataset.item === button.dataset.item
              : action === 'plan'
                ? next.dataset.dayAction === 'mark'
                : next.dataset.dayAction === action
          );
        target?.focus({ preventScroll: true });
        if (accepted || (['mark', 'toggle'].includes(action) && !message && target?.getAttribute('aria-pressed') === 'true')) {
          scope.OpsMotion?.confirm(target);
        }
      }
      return true;
    }
    return {
      refresh,
      handle,
      reset() {
        message = '';
        amounts = false;
      },
      conceal() {
        if (amounts) {
          amounts = false;
          refresh();
        }
      },
    };
  }
  const api = { create, dailyState, destination, taskFor };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else scope.OpsDay = api;
})(typeof window === 'object' ? window : globalThis);
