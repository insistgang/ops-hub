/* Presentation-only enhancements for the three native workspaces. */
(function (global) {
  'use strict';
  const document = global.document;
  if (!document || global.OpsHubNativeUI) return;

  const get = (id) => document.getElementById(id);
  const observers = [];
  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }
  function watch(node, callback, options) {
    if (typeof global.MutationObserver !== 'function') return;
    const observer = new global.MutationObserver(callback);
    observer.observe(node, options);
    observers.push(observer);
  }
  function disclosure(node, id, title, note) {
    if (!node?.parentNode) return null;
    const existing = get(id);
    if (existing) {
      // A native controller may relocate a reference box after its ready event.
      if (node.parentNode !== existing) existing.appendChild(node);
      return existing;
    }
    const details = make('details', 'hub-native-disclosure');
    details.id = id;
    const summary = make('summary');
    summary.appendChild(make('span', 'hub-native-disclosure-title', title));
    summary.appendChild(make('span', 'hub-native-disclosure-note', note));
    details.appendChild(summary);
    node.parentNode.insertBefore(details, node);
    details.appendChild(node);
    node.classList.add('hub-native-disclosure-body');
    const reflect = () => {
      details.hidden = node.hidden;
    };
    reflect();
    watch(node, reflect, { attributes: true, attributeFilter: ['hidden'] });
    return details;
  }
  function after(node, reference) {
    if (node && reference?.parentNode && reference.nextElementSibling !== node) {
      reference.parentNode.insertBefore(node, reference.nextSibling);
    }
  }

  function finance() {
    const root = get('finance-native');
    const workspace = get('tab-finance');
    if (!root || !workspace) return;
    workspace.classList.add('hub-native-workspace');
    if (!root.querySelector('.finance-heading')) return;
    root.classList.add('hub-native-enhanced');
    const heading = get('finance-app-heading');
    if (heading?.textContent === '财务工作区') heading.textContent = '财务账本';
    workspace.setAttribute('aria-labelledby', 'finance-app-heading');
    const overview = get('finance-panel-overview');
    const kpis = overview?.querySelector('.finance-overview-kpis');
    const balance = overview?.querySelector('.finance-balance');
    if (kpis && balance && kpis.nextElementSibling !== balance) overview.insertBefore(kpis, balance);
    if (kpis && !kpis.dataset.hubPrioritized) {
      const expense = get('finance-kpi-expense')?.closest('article');
      if (expense?.parentNode === kpis) kpis.insertBefore(expense, kpis.firstChild);
      kpis.dataset.hubPrioritized = 'true';
    }
    const access = disclosure(
      get('finance-access-note'),
      'hub-native-finance-access',
      '账本访问说明',
      '只读 · 授权沿用财务站'
    );
    if (access && root.lastElementChild !== access) root.appendChild(access);
    const history = get('knowledge-finance');
    if (!history) return;
    const details = disclosure(history, 'knowledge-finance-card', '历史月度复盘', '只读参考 · 展开查看');
    after(details, root);
    function dateLabel() {
      const title = get('knowledge-finance-head')?.textContent || '';
      const asOf = get('knowledge-finance-asof')?.textContent?.trim() || '';
      const month = title.match(/\d{4}-\d{2}/)?.[0];
      const note = details?.querySelector('.hub-native-disclosure-note');
      const date = asOf.match(/\d{4}-\d{2}-\d{2}/)?.[0];
      const label = [month, date ? '截至 ' + date : '截至日期未提供'].filter(Boolean).join(' · ');
      if (note) note.textContent = (label || '日期未提供') + ' · 历史参考';
    }
    dateLabel();
    if (!history.dataset.hubHistoryObserved) {
      history.dataset.hubHistoryObserved = 'true';
      watch(history, dateLabel, { childList: true, subtree: true, characterData: true });
      global.addEventListener('ops:knowledge-updated', dateLabel);
    }
  }

  function foldContent(section, id, title, note) {
    if (!section || get(id)) return get(id);
    const details = make('details', 'hub-native-disclosure hub-native-tool');
    details.id = id;
    const summary = make('summary');
    summary.appendChild(make('span', 'hub-native-disclosure-title', title));
    summary.appendChild(make('span', 'hub-native-disclosure-note', note || '按需展开'));
    details.appendChild(summary);
    // Keep the section and all original descendants: native navigation still targets its ID.
    for (const child of Array.from(section.childNodes)) details.appendChild(child);
    section.appendChild(details);
    section.classList.add('hub-native-folded-section');
    return details;
  }

  function vitaMode() {
    const badge = get('hub-native-vita-mode');
    if (!badge) return;
    let summary;
    try {
      summary = global.OpsVitaFlowNative?.getSummary();
    } catch (_) {
      /* Original status owns errors. */
    }
    const label = badge.querySelector('strong');
    const text = badge.querySelector('span');
    const pending = !global.OpsVitaFlowNative?.isReady();
    const mode = pending
      ? 'pending'
      : summary?.conflict
        ? 'conflict'
        : summary?.error
          ? 'error'
          : summary?.storage === 'server'
            ? 'private'
            : 'browser';
    badge.dataset.mode = mode;
    if (label)
      label.textContent = {
        pending: '正在准备操作区',
        conflict: '同步差异待核对',
        error: '记录读取待核对',
        private: '私有同步记录',
        browser: '本浏览器记录',
      }[mode];
    if (text)
      text.textContent = {
        pending: '当前状态见下方提示。',
        conflict: '请先在原工作区核对差异，再继续操作。',
        error: '原记录已保留，详情见工作区提示。',
        private: '可操作 · 公开快照在下方单独查看',
        browser: '可操作 · 保存在此浏览器，公开快照独立展示',
      }[mode];
  }

  function vita() {
    const workspace = get('tab-vitaflow');
    const root = get('vitaflow-native');
    if (!workspace || !root) return;
    workspace.classList.add('hub-native-workspace');
    const main = root.querySelector('#mainPage');
    if (!main) return;
    root.classList.add('hub-native-enhanced');

    if (!get('hub-native-vita-mode')) {
      const badge = make('div', 'hub-native-mode');
      badge.id = 'hub-native-vita-mode';
      badge.setAttribute('role', 'status');
      badge.setAttribute('aria-live', 'polite');
      badge.appendChild(make('strong'));
      badge.appendChild(make('span'));
      const status = get('vitaflow-status');
      workspace.insertBefore(badge, status || root);
    }
    // Put the operational workspace ahead of all independent reference projections.
    after(root, get('vitaflow-status') || get('hub-native-vita-mode'));
    let referenceAnchor = root;
    for (const [id, wrapper, title, note] of [
      ['public-vita', 'hub-native-public-vita', '公开快照', '只读 · 与操作区记录分开'],
      ['diary-todos', 'hub-native-diary-todos', '日记待办参考', '展开查看与逐项导入'],
      ['knowledge-energy', 'hub-native-energy-reference', '日记精力参考', '只读 · 不覆盖手动评分'],
    ]) {
      const details = disclosure(get(id), wrapper, title, note);
      if (details) {
        after(details, referenceAnchor);
        referenceAnchor = details;
      }
    }
    const connection = workspace.querySelector('.vitaflow-connection');
    if (connection && connection !== workspace.lastElementChild) workspace.appendChild(connection);
    const source = get('vitaflow-source');
    if (connection && source && source.parentNode !== connection) {
      source.classList.add('hub-native-source-detail');
      connection.insertBefore(
        source,
        connection.querySelector('summary')?.nextSibling || connection.firstChild
      );
    }

    if (!main.dataset.hubOrganized) {
      main.dataset.hubOrganized = 'true';
      const daily = root.querySelector('#dailyPlan');
      const dailyRow = daily?.nextElementSibling;
      const calendar = dailyRow?.querySelector('.calendar-panel');
      if (calendar) {
        const calendarDetails = disclosure(
          calendar,
          'hub-native-vita-calendar',
          '日期与月历',
          '展开选择日期'
        );
        calendarDetails.classList.add('hub-native-calendar');
        calendarDetails.open = global.matchMedia?.('(min-width: 1101px)')?.matches ?? true;
      }
      const energy = root.querySelector('#energyOverview');
      const accounts = energy?.nextElementSibling;
      const creative = root.querySelector('#creativeSpace');
      const first = main.firstChild;
      for (const node of [daily, dailyRow, energy, accounts, creative]) {
        if (node?.parentNode === main) main.insertBefore(node, first);
      }
      root.querySelector('.app-header')?.classList.add('hub-native-duplicate-heading');
      const stats = main.querySelector('.stats-grid');
      if (stats) foldContent(stats, 'hub-native-vita-statistics', '累计记录与打卡', '历史统计');
      const kanban = root.querySelector('#todoKanbanPending')?.closest('.responsive-grid')?.parentNode;
      if (kanban) foldContent(kanban, 'hub-native-vita-kanban', '全部待办看板', '未完成与已完成');
      const trends = root.querySelector('#energyTrends');
      if (trends) foldContent(trends, 'hub-native-vita-trends', '精力趋势分析', '按日期回看');
      const emotions = root.querySelector('#emotionBoard')?.closest('.emotion-layout')?.parentNode;
      if (emotions) foldContent(emotions, 'hub-native-vita-emotions', '情绪状态与波动记录');
      const goals = main.querySelector('.goal-section');
      if (goals) foldContent(goals, 'hub-native-vita-goals', '目标拆解');
      for (const [index, section] of Array.from(main.querySelectorAll(':scope > .media-section'))
        .filter((node) => node !== creative)
        .entries()) {
        const title = section.querySelector('.panel-title')?.textContent?.trim() || '创作工具';
        foldContent(section, 'hub-native-vita-media-' + index, title);
      }
      const pomodoro = root.querySelector('#pomodoroGrid')?.parentNode;
      if (pomodoro) foldContent(pomodoro, 'hub-native-vita-pomodoro', '番茄钟与专注记录');
      const review = root.querySelector('#reviewList')?.parentNode;
      if (review) foldContent(review, 'hub-native-vita-review', '每周复盘');
      main.addEventListener(
        'toggle',
        (event) => {
          if (event.target.tagName !== 'DETAILS' || !event.target.open) return;
          // Chart.js already listens for the window resize event; only geometry changes here.
          if (typeof global.Event === 'function') global.dispatchEvent(new global.Event('resize'));
        },
        true
      );
    }
    vitaMode();
  }

  function weight() {
    const workspace = get('tab-weight');
    const root = get('weight-native');
    if (!workspace || !root) return;
    workspace.classList.add('hub-native-workspace');
    if (!root.querySelector('.weight-native-content')) return;
    root.classList.add('hub-native-enhanced');
    const title = get('weight-title');
    if (title) title.textContent = '体重记录';
    const groups = get('weight-groups');
    disclosure(groups, 'hub-native-weight-groups', '本机小组', '仅在此浏览器体验');
    const nav = workspace.querySelector('[data-weight-view="groups"]');
    if (nav && !nav.dataset.hubRevealBound) {
      nav.dataset.hubRevealBound = 'true';
      nav.addEventListener(
        'click',
        () => {
          const details = get('hub-native-weight-groups');
          if (details) details.open = true;
        },
        true
      );
    }
  }

  function refresh() {
    finance();
    vita();
    weight();
  }
  global.OpsHubNativeUI = Object.freeze({ refresh });
  for (const name of ['ops:finance-data', 'ops:vitaflow-ready', 'ops:weight-ready'])
    global.addEventListener(name, refresh);
  global.addEventListener('ops:vitaflow-data', vitaMode);
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', refresh, { once: true });
  else refresh();
})(window);
