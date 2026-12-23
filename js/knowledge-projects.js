/* 知识库项目台账只读投影。
 *
 * 数据来源：window.__OPS_KNOWLEDGE__.projects（本机优先读 data/private/knowledge.js，
 * 公开站回退 data/public/knowledge.{js,json}）。
 * 设计边界：单向只读、无数据整块隐藏、只报事实不推断进度。
 */
(() => {
  'use strict';

  const box = document.getElementById('knowledge-projects');
  if (!box) return;

  const list = document.getElementById('knowledge-projects-list');
  const meta = document.getElementById('knowledge-projects-meta');
  if (!list) return;

  const element = window.OpsCore?.el || ((tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  });

  const dayOf = item => (item.date_hint || (item.updated || '').slice(0, 10) || '日期未知');

  function render(data) {
    const section = data && data.available === true ? data.projects : null;
    const items = section && Array.isArray(section.items) ? section.items : [];
    if (!items.length) {
      list.textContent = '';
      box.hidden = true;
      return;
    }

    list.textContent = '';
    for (const item of items) {
      const card = element('div', 'glass-panel p-4 rounded-xl flex flex-col gap-2');

      const details = element('details', 'hub-ledger-detail');
      const title = element('summary', 'hub-ledger-summary', item.name || '（未命名）');
      title.title = item.relative ? item.relative : (item.name || '');
      details.appendChild(title);
      const facts = [];
      if (item.relative) facts.push(item.relative);
      facts.push('状态日期 ' + dayOf(item));
      if (typeof item.file_count === 'number') facts.push(item.file_count + ' 个文件');
      if (item.updated_source === 'synced') facts.push('时间戳疑似批量刷新');
      details.appendChild(element('p', 'text-zinc-500 mt-3', facts.join(' · ')));
      if (item.summary) {
        details.appendChild(element('p', 'text-zinc-400 leading-relaxed break-words mt-3', item.summary));
      }
      card.appendChild(details);

      list.appendChild(card);
    }

    box.hidden = false;
    if (meta) {
      const total = typeof section.total === 'number' ? section.total : items.length;
      const todoNote = section.todo_ledger ? ` · 含 TODO 非论文状态台账（文件更新 ${(section.todo_ledger.updated || '').slice(0, 10)}）` : '';
      meta.textContent = (section.truncated
        ? `共 ${total} 项，按最近活动展示 ${items.length} 项`
        : `共 ${total} 项`) + todoNote;
    }
  }

  render(window.__OPS_KNOWLEDGE__);
  window.addEventListener?.('ops:knowledge-updated', event => {
    render(event?.detail || window.__OPS_KNOWLEDGE__);
  });
})();
