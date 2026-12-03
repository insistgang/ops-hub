(function () {
  'use strict';

  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const REPORT_DATE_LIMIT = 8;

  function isStandalonePage(location) {
    return location.pathname === '/daily-reports';
  }

  function isLocalHost(hostname) {
    return hostname === 'localhost' || hostname === '127.0.0.1';
  }

  function canLoadEndpoint(location) {
    if (!location || (location.protocol !== 'http:' && location.protocol !== 'https:')) return false;
    if (isStandalonePage(location)) {
      return isLocalHost(location.hostname) || (location.protocol === 'https:' && location.hostname.endsWith('.ts.net'));
    }
    return isLocalHost(location.hostname);
  }

  function plainInline(value) {
    return String(value || '')
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/\*\*(.*?)\*\*/g, '$1')
      .replace(/__(.*?)__/g, '$1')
      .replace(/~~(.*?)~~/g, '$1')
      .replace(/`([^`]*)`/g, '$1')
      .trim();
  }

  function splitTableRow(line) {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(plainInline);
  }

  function isTableSeparator(line) {
    return splitTableRow(line).every(cell => /^:?-{3,}:?$/.test(cell));
  }

  function parseReportBlocks(source) {
    const lines = String(source || '').split(/\r?\n/);
    const blocks = [];
    let index = 0;

    while (index < lines.length) {
      const line = lines[index];
      const trimmed = line.trim();
      if (!trimmed) {
        index += 1;
        continue;
      }

      const heading = /^(#{1,6})\s+(.+)$/.exec(trimmed);
      if (heading) {
        blocks.push({ type: 'heading', level: heading[1].length, text: plainInline(heading[2]) });
        index += 1;
        continue;
      }

      if (trimmed.startsWith('|')) {
        const tableLines = [];
        while (index < lines.length && lines[index].trim().startsWith('|')) {
          tableLines.push(lines[index]);
          index += 1;
        }
        const rows = tableLines.map(splitTableRow);
        const headers = rows.shift() || [];
        if (rows.length && isTableSeparator(tableLines[1] || '')) rows.shift();
        blocks.push({ type: 'table', headers, rows });
        continue;
      }

      if (trimmed.startsWith('>')) {
        const quoteLines = [];
        while (index < lines.length && /^\s*>/.test(lines[index])) {
          quoteLines.push(plainInline(lines[index].replace(/^\s*>\s?/, '')));
          index += 1;
        }
        blocks.push({ type: 'quote', text: quoteLines.join(' ') });
        continue;
      }

      const listItem = /^\s*([-*+]\s+|\d+[.)]\s+)(.+)$/.exec(line);
      if (listItem) {
        const ordered = /^\s*\d/.test(line);
        const items = [];
        while (index < lines.length) {
          const match = /^\s*([-*+]\s+|\d+[.)]\s+)(.+)$/.exec(lines[index]);
          if (!match || /^\s*\d/.test(lines[index]) !== ordered) break;
          items.push(plainInline(match[2]));
          index += 1;
        }
        blocks.push({ type: 'list', ordered, items });
        continue;
      }

      if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        blocks.push({ type: 'rule' });
        index += 1;
        continue;
      }

      const paragraph = [plainInline(trimmed)];
      index += 1;
      while (index < lines.length && lines[index].trim() &&
        !/^\s*(?:#{1,6}\s|\||>|[-*+]\s|\d+[.)]\s)/.test(lines[index])) {
        paragraph.push(plainInline(lines[index].trim()));
        index += 1;
      }
      blocks.push({ type: 'paragraph', text: paragraph.join(' ') });
    }

    return blocks;
  }

  function createElement(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = String(text);
    return node;
  }

  function renderReport(report, target) {
    target.textContent = '';
    const fragment = document.createDocumentFragment();

    for (const block of parseReportBlocks(report)) {
      if (block.type === 'heading') {
        const level = Math.min(Math.max(block.level + 1, 3), 6);
        fragment.appendChild(createElement('h' + level, 'daily-reports-report-heading', block.text));
      } else if (block.type === 'paragraph') {
        fragment.appendChild(createElement('p', 'daily-reports-report-paragraph', block.text));
      } else if (block.type === 'quote') {
        fragment.appendChild(createElement('blockquote', 'daily-reports-report-quote', block.text));
      } else if (block.type === 'rule') {
        fragment.appendChild(document.createElement('hr'));
      } else if (block.type === 'list') {
        const list = document.createElement(block.ordered ? 'ol' : 'ul');
        list.className = 'daily-reports-report-list';
        for (const item of block.items) list.appendChild(createElement('li', '', item));
        fragment.appendChild(list);
      } else if (block.type === 'table') {
        const table = createElement('div', 'daily-reports-report-table');
        for (const row of block.rows) {
          const card = createElement('dl', 'daily-reports-report-table-row');
          row.forEach((value, cellIndex) => {
            const term = block.headers[cellIndex] || '内容';
            card.appendChild(createElement('dt', '', term));
            card.appendChild(createElement('dd', '', value));
          });
          table.appendChild(card);
        }
        fragment.appendChild(table);
      }
    }

    target.appendChild(fragment);
  }

  function formattedTime(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
    }).format(date);
  }

  function relativeNodeLabel(item) {
    if (item.needs_confirm === true) return '待确认';
    if (item.kind === 'ledger') return '逾期未闭环';
    if (item.date_precision === 'month') return '日期未定';
    if (!Number.isInteger(item.days_left)) return '日期待核实';
    if (item.days_left < 0) return '已逾期 ' + Math.abs(item.days_left) + ' 天';
    if (item.days_left === 0) return '今天';
    return '剩 ' + item.days_left + ' 天';
  }

  function createReportUI(root) {
    const mount = root.querySelector('[data-reports-mount]');
    if (!mount) return null;
    mount.textContent = '';

    const controls = createElement('div', 'daily-reports-controls');
    const dateLabel = createElement('label', 'daily-reports-date-label', '选择日期');
    const dateInput = document.createElement('input');
    dateInput.type = 'date';
    dateInput.className = 'daily-reports-date-input';
    dateInput.setAttribute('aria-label', '选择日报日期');
    dateLabel.appendChild(dateInput);

    const recentLabel = createElement('label', 'daily-reports-recent-label', '已生成日报');
    const recentSelect = document.createElement('select');
    recentSelect.className = 'daily-reports-recent-select';
    recentSelect.setAttribute('aria-label', '选择已生成日报日期');
    recentLabel.appendChild(recentSelect);

    const refresh = createElement('button', 'daily-reports-refresh', '刷新');
    refresh.type = 'button';
    controls.append(dateLabel, recentLabel, refresh);

    const recentList = createElement('nav', 'daily-reports-recent-list');
    recentList.setAttribute('aria-label', '最近生成的日报');
    const status = createElement('p', 'daily-reports-status', '正在读取本机日报…');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');

    const planPanel = createElement('section', 'daily-reports-subpanel');
    const planHeading = createElement('div', 'daily-reports-subheading');
    planHeading.append(createElement('h3', '', '每日三件事 + 个人四象限'), createElement('span', 'daily-reports-badge', ''));
    const planMeta = createElement('p', 'daily-reports-meta', '');
    const planEmpty = createElement('p', 'daily-reports-empty', '');
    const reportDetails = document.createElement('details');
    reportDetails.className = 'daily-reports-report-disclosure';
    const reportSummary = createElement('summary', 'daily-reports-report-summary', '查看完整计划与四象限');
    const reportBody = createElement('article', 'daily-reports-report-body');
    reportDetails.append(reportSummary, reportBody);
    planPanel.append(planHeading, planMeta, planEmpty, reportDetails);

    const radarPanel = createElement('section', 'daily-reports-subpanel');
    const radarHeading = createElement('div', 'daily-reports-subheading');
    radarHeading.append(createElement('h3', '', '当前硬节点雷达'), createElement('span', 'daily-reports-radar-badge', ''));
    const radarNote = createElement('p', 'daily-reports-meta', '');
    const radarList = createElement('ul', 'daily-reports-radar-list');
    const radarEmpty = createElement('p', 'daily-reports-empty', '');
    radarPanel.append(radarHeading, radarNote, radarEmpty, radarList);

    mount.append(controls, recentList, status, planPanel, radarPanel);

    return { dateInput, recentSelect, refresh, recentList, status, planPanel, planHeading, planMeta, planEmpty,
      reportDetails, reportBody, radarPanel, radarHeading, radarNote, radarList, radarEmpty };
  }

  function populateDates(ui, dates, selectedDate) {
    const validDates = Array.isArray(dates) ? [...new Set(dates.filter(date => DATE_RE.test(date)))].sort().reverse() : [];
    const optionDates = validDates.slice(0, REPORT_DATE_LIMIT);
    if (selectedDate && !optionDates.includes(selectedDate)) optionDates.unshift(selectedDate);
    ui.recentSelect.textContent = '';
    ui.recentSelect.appendChild(createElement('option', '', '最近 8 期'));
    ui.recentSelect.options[0].value = '';
    for (const date of optionDates) {
      const option = createElement('option', '', date);
      option.value = date;
      ui.recentSelect.appendChild(option);
    }
    ui.recentSelect.value = selectedDate && optionDates.includes(selectedDate) ? selectedDate : '';
    ui.dateInput.value = selectedDate || '';

    ui.recentList.textContent = '';
    for (const date of validDates.slice(0, REPORT_DATE_LIMIT)) {
      const button = createElement('button', 'daily-reports-date-chip', date);
      button.type = 'button';
      button.dataset.date = date;
      button.setAttribute('aria-pressed', String(date === selectedDate));
      ui.recentList.appendChild(button);
    }
    ui.recentList.hidden = validDates.length === 0;
  }

  function renderPayload(ui, payload, selectedDate) {
    const date = DATE_RE.test(payload.date || '') ? payload.date : selectedDate;
    const today = DATE_RE.test(payload.today || '') ? payload.today : '';
    const historical = Boolean(today && date < today);
    populateDates(ui, payload.available_dates, date);
    ui.status.textContent = payload.error ? '日报数据暂时无法读取。' : '所选日期：' + date;
    ui.status.classList.toggle('daily-reports-status--error', Boolean(payload.error));

    const plan = payload.plan || {};
    ui.planEmpty.hidden = plan.state === 'ready';
    ui.reportDetails.hidden = plan.state !== 'ready';
    ui.reportDetails.open = false;
    ui.reportBody.hidden = plan.state !== 'ready';
    ui.planMeta.textContent = plan.state === 'ready' && plan.modified_at
      ? '最后修改 ' + formattedTime(plan.modified_at)
      : '';
    const planBadge = ui.planHeading.querySelector('.daily-reports-badge');
    if (planBadge) {
      planBadge.textContent = plan.state === 'ready' ? '报告已生成'
        : plan.state === 'missing' ? '当天暂无报告' : '暂时无法读取';
      planBadge.classList.toggle('daily-reports-badge--error', plan.state !== 'ready');
    }
    if (plan.state === 'ready') {
      renderReport(plan.report || '', ui.reportBody);
      ui.planEmpty.textContent = '';
    } else {
      ui.planEmpty.textContent = plan.state === 'missing'
        ? '知识库中没有这一天的日报。' : '现在无法读取这一天的日报，请检查本机服务。';
    }

    const radar = payload.radar || {};
    const currentOnly = historical || radar.state === 'current_only';
    const radarBadge = ui.radarHeading.querySelector('.daily-reports-radar-badge');
    if (radarBadge) radarBadge.textContent = radar.state === 'current_only'
      ? '历史快照缺失' : currentOnly ? '当前台账' : '实时读取';
    const radarUpdated = formattedTime(radar.modified_at);
    if (historical || radar.state === 'current_only') {
      ui.radarNote.textContent = '历史日期暂无雷达快照，切回今天查看当前台账';
    } else if (radar.state === 'unavailable') {
      ui.radarNote.textContent = '当前无法读取台账。';
    } else {
      ui.radarNote.textContent = '按当前台账计算的活跃与临近节点。'
        + (radarUpdated ? ' 更新于 ' + radarUpdated + '。' : '');
    }
    ui.radarList.textContent = '';
    const nodes = currentOnly ? [] : (Array.isArray(radar.items) ? radar.items : []);
    ui.radarList.hidden = radar.state === 'unavailable' || nodes.length === 0;
    ui.radarEmpty.hidden = radar.state !== 'unavailable' && nodes.length > 0;
    if (radar.state === 'unavailable') {
      ui.radarEmpty.textContent = '当前无法读取硬节点台账。';
    } else if (!nodes.length) {
      ui.radarEmpty.textContent = currentOnly
        ? '历史日期暂无雷达快照，切回今天查看当前台账。' : '当前雷达没有可显示的节点。';
    }
    for (const node of nodes) {
      const item = createElement('li', 'daily-reports-radar-item');
      const meta = createElement('span', 'daily-reports-radar-days', relativeNodeLabel(node));
      if (node.needs_confirm === true) {
        meta.classList.add('daily-reports-radar-days--pending');
      } else if (node.kind === 'ledger' || (Number.isInteger(node.days_left) && node.days_left < 0)) {
        meta.classList.add('daily-reports-radar-days--overdue');
      } else if (Number.isInteger(node.days_left) && node.days_left <= 3) {
        meta.classList.add('daily-reports-radar-days--soon');
      }
      const content = createElement('div', 'daily-reports-radar-content');
      content.appendChild(createElement('strong', '', node.title || '（无标题）'));
      const detail = [node.date, node.type].filter(Boolean).join(' · ');
      if (detail) content.appendChild(createElement('span', '', detail));
      if (node.impact) content.appendChild(createElement('p', '', node.impact));
      item.append(meta, content);
      ui.radarList.appendChild(item);
    }
    ui.root.hidden = false;
  }

  function showError(ui, message) {
    ui.status.textContent = message;
    ui.status.classList.add('daily-reports-status--error');
    ui.planMeta.textContent = '';
    const planBadge = ui.planHeading.querySelector('.daily-reports-badge');
    if (planBadge) {
      planBadge.textContent = '暂时无法读取';
      planBadge.classList.add('daily-reports-badge--error');
    }
    ui.planEmpty.textContent = '无法读取所选日期的日报。';
    ui.planEmpty.hidden = false;
    ui.reportDetails.hidden = true;
    ui.reportDetails.open = false;
    ui.reportBody.hidden = true;
    const radarBadge = ui.radarHeading.querySelector('.daily-reports-radar-badge');
    if (radarBadge) radarBadge.textContent = '暂时无法读取';
    ui.radarNote.textContent = '';
    ui.radarList.textContent = '';
    ui.radarList.hidden = true;
    ui.radarEmpty.textContent = '无法读取硬节点台账。';
    ui.radarEmpty.hidden = false;
  }

  function mount(root, location) {
    const ui = createReportUI(root);
    if (!ui) return;
    ui.root = root;

    if (!canLoadEndpoint(location)) {
      if (isStandalonePage(location)) {
        root.hidden = false;
        showError(ui, '此页面需要通过本机或私网地址打开。');
      }
      return;
    }

    let requestId = 0;
    let selectedDate = '';

    async function load(date) {
      const currentRequest = ++requestId;
      selectedDate = DATE_RE.test(date || '') ? date : '';
      if (selectedDate) ui.dateInput.value = selectedDate;
      ui.status.textContent = '正在读取 ' + (selectedDate || '今天') + ' 的日报…';
      ui.status.classList.remove('daily-reports-status--error');
      ui.planMeta.textContent = '';
      const planBadge = ui.planHeading.querySelector('.daily-reports-badge');
      if (planBadge) {
        planBadge.textContent = '正在读取';
        planBadge.classList.remove('daily-reports-badge--error');
      }
      ui.planEmpty.textContent = '正在读取日报…';
      ui.planEmpty.hidden = false;
      ui.reportDetails.hidden = true;
      ui.reportDetails.open = false;
      ui.reportBody.hidden = true;
      const radarBadge = ui.radarHeading.querySelector('.daily-reports-radar-badge');
      if (radarBadge) radarBadge.textContent = '正在读取';
      ui.radarNote.textContent = '';
      ui.radarList.textContent = '';
      ui.radarList.hidden = true;
      ui.radarEmpty.textContent = '正在读取当前台账…';
      ui.radarEmpty.hidden = false;
      ui.refresh.disabled = true;
      const endpoint = new URL('/api/daily-reports', location.origin);
      if (selectedDate) endpoint.searchParams.set('date', selectedDate);
      try {
        const response = await window.fetch(endpoint.href, { cache: 'no-store', credentials: 'same-origin' });
        if (!response.ok) throw new Error('request failed');
        const payload = await response.json();
        if (currentRequest !== requestId) return;
        if (!payload || !DATE_RE.test(payload.date || '') || !payload.plan || !payload.radar) {
          throw new Error('invalid response');
        }
        renderPayload(ui, payload, selectedDate || payload.date);
        selectedDate = payload.date;
      } catch (_) {
        if (currentRequest === requestId) showError(ui, '连接未完成，请检查本机服务后重试。');
      } finally {
        if (currentRequest === requestId) ui.refresh.disabled = false;
      }
    }

    ui.dateInput.addEventListener('change', () => {
      if (DATE_RE.test(ui.dateInput.value)) load(ui.dateInput.value);
    });
    ui.recentSelect.addEventListener('change', () => {
      if (DATE_RE.test(ui.recentSelect.value)) load(ui.recentSelect.value);
    });
    ui.recentList.addEventListener('click', event => {
      const button = event.target.closest('button[data-date]');
      if (button) load(button.dataset.date);
    });
    ui.refresh.addEventListener('click', () => load(selectedDate));
    const localPageLink = root.querySelector('.daily-reports-link');
    if (localPageLink) localPageLink.hidden = !isLocalHost(location.hostname);
    load('');
  }

  window.DailyReports = { canLoadEndpoint, parseReportBlocks, relativeNodeLabel };

  if (typeof document !== 'undefined') {
    const boot = () => {
      for (const root of document.querySelectorAll('[data-daily-reports]')) mount(root, window.location);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();
  }
})();
