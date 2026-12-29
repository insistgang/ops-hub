/* Local and public diary progress card. Read-only and safe for untrusted text. */
(() => {
  'use strict';

  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const SLOTS = new Set(['10:00', '15:00', '20:00', '24:00', 'manual', 'start']);
  const STATUSES = new Set(['done', 'doing', 'todo', 'unknown']);

  function validDate(value) {
    if (typeof value !== 'string' || !DATE_RE.test(value)) return '';
    const parsed = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : '';
  }

  function previousDate(value) {
    const date = validDate(value);
    if (!date) return '';
    const parsed = new Date(`${date}T00:00:00Z`);
    parsed.setUTCDate(parsed.getUTCDate() - 1);
    return parsed.toISOString().slice(0, 10);
  }

  function text(value, limit = 1200) {
    return typeof value === 'string' ? value.trim().slice(0, limit) : '';
  }

  function normalizeRecord(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const date = validDate(value.date);
    if (!date) return null;
    const mode = ['minimax', 'rules', 'empty'].includes(value.mode) ? value.mode : 'empty';
    const tasks = Array.isArray(value.tasks)
      ? value.tasks.slice(0, 40).flatMap(item => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
          const taskText = text(item.text, 360);
          if (!taskText) return [];
          return [{
            text: taskText,
            status: STATUSES.has(item.status) ? item.status : 'unknown',
            evidence: text(item.evidence, 900),
          }];
        })
      : [];
    return {
      date,
      slot: SLOTS.has(value.slot) ? value.slot : '',
      updatedAt: text(value.updatedAt, 80),
      mode,
      model: text(value.model, 100),
      summary: text(value.summary, 1800),
      tasks,
      next: text(value.next, 700),
      note: text(value.note, 1200),
      nextAt: text(value.nextAt, 80),
    };
  }

  function append(parent, tag, className, content) {
    const ownerDocument = parent.ownerDocument || document;
    const node = ownerDocument.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = content;
    parent.appendChild(node);
    return node;
  }

  function formatBeijing(iso) {
    if (!iso) return '';
    const date = new Date(iso);
    if (!Number.isFinite(date.getTime())) return '';
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}`;
  }

  function addTime(parent, iso, label) {
    const formatted = formatBeijing(iso);
    if (!formatted) return;
    const line = append(parent, 'p', 'diary-progress__meta');
    append(line, 'span', '', `${label}：`);
    const time = append(line, 'time', '', `${formatted} 北京时间`);
    time.dateTime = iso;
  }

  const statusLabels = {
    done: '已完成',
    doing: '进行中',
    todo: '待做',
    unknown: '待核实',
  };

  function modeCopy(record) {
    if (record.mode === 'minimax') {
      const model = record.model || 'MiniMax';
      return {
        badge: 'AI 推断进度',
        detail: `${model} · 状态由 AI 推断，尚未人工确认。`,
        taskPrefix: 'AI 推断',
      };
    }
    if (record.mode === 'rules') {
      return {
        badge: '规则整理计划',
        detail: '按计划与勾选记录整理，列入计划不代表已完成。',
        taskPrefix: '计划状态',
      };
    }
    return {
      badge: '进度暂缺',
      detail: '等待新的日记记录。',
      taskPrefix: '待核实',
    };
  }

  function renderRecord(parent, record, heading, isPrevious, isPublic) {
    const section = append(parent, 'section', 'diary-progress__record');
    if (heading) append(section, 'h4', 'diary-progress__record-title', heading);

    const copy = modeCopy(record);
    const top = append(section, 'div', 'diary-progress__record-head');
    append(top, 'span', `diary-progress__badge diary-progress__badge--${record.mode}`, copy.badge);
    if (record.slot) {
      const slotLabel = record.slot === 'start' ? '今日计划' : record.slot === 'manual' ? '即时更新' : `${record.slot}${record.slot === '24:00' ? ' · 当日日记收尾' : ''}`;
      append(top, 'span', 'diary-progress__slot', slotLabel);
    }
    if (isPrevious) append(top, 'span', 'diary-progress__date', record.date);

    append(top, 'span', 'diary-progress__mode-note', copy.detail);
    if (record.summary) append(section, 'p', 'diary-progress__summary', record.summary);
    else if (record.mode === 'empty') append(section, 'p', 'diary-progress__summary diary-progress__summary--empty', '当前没有可显示的进度摘要。');

    if (record.tasks.length) {
      const list = append(section, 'ul', 'diary-progress__tasks');
      for (const task of record.tasks) {
        const item = append(list, 'li', `diary-progress__task diary-progress__task--${task.status}`);
        const row = append(item, 'div', 'diary-progress__task-row');
        append(row, 'span', 'diary-progress__task-text', task.text);
        const label = isPublic ? statusLabels[task.status] : `${copy.taskPrefix} · ${statusLabels[task.status]}`;
        append(row, 'span', `diary-progress__status diary-progress__status--${task.status}`, label);
        if (!isPublic) {
          const evidence = append(item, 'details', 'diary-progress__source');
          append(evidence, 'summary', '', '查看依据');
          append(evidence, 'p', `diary-progress__evidence${task.evidence ? '' : ' diary-progress__evidence--missing'}`,
            task.evidence ? `依据：${task.evidence}` : '暂无可核验证据');
        }
      }
    }

    const next = append(section, 'div', 'diary-progress__next');
    append(next, 'span', 'diary-progress__next-label', '下一步');
    append(next, 'p', 'diary-progress__next-text', record.next || '暂无明确的下一步。');
    if (!isPrevious) addTime(next, record.nextAt,
      Date.parse(record.nextAt) < Date.now() ? '原定刷新' : '下次刷新');

    const footer = append(section, 'div', 'diary-progress__footer');
    if (record.note && !(isPrevious && isPublic)) append(footer, 'p', 'diary-progress__note', record.note);
    addTime(footer, record.updatedAt, '记录更新');
  }

  function render(container, payload, today) {
    if (!container) return false;
    container.replaceChildren?.();
    while (container.firstChild) container.removeChild(container.firstChild);
    container.hidden = true;

    const data = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : null;
    const currentDate = validDate(today);
    const current = normalizeRecord(data);
    const yesterday = previousDate(currentDate);
    const isPublic = data?.public === true;
    let hasContent = false;

    if (current && currentDate && current.date === currentDate) {
      const header = append(container, 'header', 'diary-progress__header');
      const title = append(header, 'div', 'diary-progress__title');
      append(title, 'p', 'diary-progress__kicker', isPublic ? '公开进度 · 只读' : '本机详情 · 只读');
      append(title, 'h3', '', '日记进度');
      append(header, 'span', 'diary-progress__date', `${current.date} · 北京时间`);
      renderRecord(container, current, '', false, isPublic);
      hasContent = true;
    } else if (current && currentDate && current.date === yesterday) {
      const details = append(container, 'details', 'diary-progress__previous');
      const summary = append(details, 'summary', '', `查看昨日记录 · ${current.date}`);
      summary.setAttribute?.('aria-label', `查看昨日记录，${current.date}`);
      renderRecord(details, current, `昨日 · ${current.date}`, true, isPublic);
      hasContent = true;
    }

    const previous = normalizeRecord(data?.previous);
    const previousIsAllowed = previous && (!currentDate || previous.date === yesterday);
    if (previousIsAllowed) {
      const details = append(container, 'details', 'diary-progress__previous');
      const dateLabel = previous.date ? `昨日 · ${previous.date}` : '昨日记录';
      const summaryText = `查看昨日记录 · ${previous.date}`;
      const summary = append(details, 'summary', '', summaryText);
      summary.setAttribute?.('aria-label', `查看昨日记录，${previous.date}`);
      renderRecord(details, previous, dateLabel, true, isPublic);
      hasContent = true;
    }

    if (!hasContent) {
      container.replaceChildren?.();
      container.hidden = true;
      return false;
    }
    container.hidden = false;
    return true;
  }

  const api = Object.freeze({ render });
  if (typeof window !== 'undefined') window.OpsDiaryProgress = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
