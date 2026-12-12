/* Read-only navigation and disclosure for supporting workspaces. No I/O or storage. */
(() => {
  'use strict';
  const normalize = (value) =>
    String(value || '')
      .normalize('NFKC')
      .toLocaleLowerCase()
      .trim();
  const matching = (text, query) =>
    normalize(query)
      .split(/\s+/)
      .filter(Boolean)
      .every((word) => normalize(text).includes(word));
  const pageSlice = (items, page, size = 8) => {
    const pages = Math.max(1, Math.ceil(items.length / size));
    const current = Math.max(1, Math.min(pages, page));
    return {
      items: items.slice((current - 1) * size, current * size),
      page: current,
      pages,
      total: items.length,
    };
  };
  window.OpsHubSections = { matching, pageSlice };
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const heading = (root, title, description) => {
    const node = el('div', 'hub-section-heading');
    node.append(el('h2', 'hub-section-title', title), el('p', '', description));
    root.prepend(node);
    return node;
  };
  const disclose = (node, label, className = '') => {
    if (!node) return;
    const detail = el('details', className);
    detail.append(el('summary', '', label));
    node.before(detail);
    detail.append(node);
    return detail;
  };
  const watch = (node, refresh) => {
    if (!node || typeof MutationObserver === 'undefined') return;
    new MutationObserver(refresh).observe(node, { childList: true });
  };
  function searchControl(placeholder, label) {
    const wrapper = el('label', 'hub-section-search');
    const input = el('input');
    input.type = 'search';
    input.placeholder = placeholder;
    input.setAttribute('aria-label', label);
    wrapper.append(input);
    return { wrapper, input };
  }
  function career(root) {
    const intro = root.firstElementChild;
    intro?.classList.add('hub-section-heading');
    const title = intro?.querySelector('h3');
    if (title) title.textContent = '求职进展';
    const filters = intro?.querySelector('.career-filter-btn')?.parentElement;
    filters?.classList.add('hub-career-filters');
    const list = document.getElementById('career-records-list');
    if (!list) return;
    let page = 1;
    const tools = el('div', 'hub-section-tools');
    const search = searchControl('搜索公司、职位、状态…', '搜索求职记录');
    const result = el('p', 'hub-section-result');
    result.setAttribute('aria-live', 'polite');
    tools.append(search.wrapper, result);
    list.before(tools);
    const pager = el('nav', 'hub-section-pager');
    pager.setAttribute('aria-label', '求职记录翻页');
    const prev = el('button', '', '上一页'),
      next = el('button', '', '下一页'),
      label = el('span');
    prev.type = next.type = 'button';
    pager.append(prev, label, next);
    list.after(pager);
    const refresh = () => {
      const cards = Array.from(list.children);
      const found = cards.filter((card) => matching(card.textContent, search.input.value));
      const selected = pageSlice(found, page);
      page = selected.page;
      const visible = new Set(selected.items);
      cards.forEach((card) => {
        card.hidden = !visible.has(card);
      });
      const rawCount = window.__OPS_STATUS__?.career_summary?.records?.length;
      const emptySnapshot = cards.length === 1 && !list.querySelector('h4');
      result.textContent = emptySnapshot
        ? '暂无匹配记录'
        : `找到 ${found.length} 条${rawCount ? ` / 共 ${rawCount} 条` : ''} · 每页 8 条`;
      label.textContent = `${page} / ${selected.pages}`;
      prev.disabled = page <= 1;
      next.disabled = page >= selected.pages;
      pager.hidden = selected.pages <= 1;
      let empty = tools.nextElementSibling;
      if (!empty?.classList.contains('hub-section-empty')) {
        empty = el('p', 'hub-section-empty', '没有匹配记录，试试其他关键词或阶段。');
        tools.after(empty);
      }
      empty.hidden = found.length > 0;
      root
        .querySelectorAll('.career-filter-btn')
        .forEach((button) =>
          button.setAttribute('aria-pressed', String(button.classList.contains('bg-indigo-600')))
        );
    };
    search.input.addEventListener('input', () => {
      page = 1;
      refresh();
    });
    prev.addEventListener('click', () => {
      page--;
      refresh();
      tools.scrollIntoView({ block: 'nearest' });
    });
    next.addEventListener('click', () => {
      page++;
      refresh();
      tools.scrollIntoView({ block: 'nearest' });
    });
    watch(list, () => {
      page = 1;
      refresh();
    });
    refresh();
  }
  function projects(root) {
    const intro = root.firstElementChild;
    intro?.classList.add('hub-section-heading');
    const title = intro?.querySelector('h3');
    if (title) title.textContent = '项目动态';
    const description = intro?.querySelector('p');
    const activity = document.getElementById('hub-tool-activity');
    const radar = document.getElementById('projects-radar-list');
    const ledger = document.getElementById('knowledge-projects-list');
    const tools = el('div', 'hub-section-tools');
    const modes = el('div', 'hub-section-modes');
    modes.setAttribute('aria-label', '项目视图');
    const views = [
      ['tools', '个人工具', activity, '查看各个工具的更新情况，点击右侧入口即可打开。'],
      ['radar', '课题与合作', radar, '单独查看论文、合作项目及考试节点的记录。'],
      ['ledger', '资料台账', ledger, '查看知识库归档的项目索引和历史记录。'],
    ];
    const buttons = views.map(([key, name]) => {
      const button = el('button', '', name);
      button.type = 'button';
      button.dataset.view = key;
      modes.append(button);
      return button;
    });
    const search = searchControl('搜索名称、用途或日期', '搜索项目与资料');
    const result = el('p', 'hub-section-result');
    result.setAttribute('aria-live', 'polite');
    tools.append(modes, search.wrapper, result);
    intro.after(tools);
    const empty = el('p', 'hub-section-empty', '此视图没有匹配记录，试试其他关键词或切换视图。');
    tools.after(empty);
    root.dataset.projectView = 'tools';
    const ledgerDescription = document.querySelector('#knowledge-projects > div > div > p');
    if (ledgerDescription)
      ledgerDescription.textContent = '知识库只读资料索引。展开查看来源、摘要与更新日期。';
    const refresh = () => {
      const active = root.dataset.projectView;
      let count = 0;
      for (const [key, name, list, help] of views) {
        if (active === key && description) description.textContent = help;
        let visible = 0;
        Array.from(list?.children || []).forEach((card) => {
          card.hidden = !matching([card.textContent, card.dataset.keywords].join(' '), search.input.value);
          if (!card.hidden) visible++;
        });
        const button = buttons.find((item) => item.dataset.view === key);
        button.textContent = `${name} ${list?.children.length || 0}`;
        button.setAttribute('aria-pressed', String(active === key));
        if (active === key) count = visible;
      }
      result.textContent = `${count} 项结果`;
      empty.hidden = count > 0;
    };
    buttons.forEach((button) =>
      button.addEventListener('click', () => {
        root.dataset.projectView = button.dataset.view;
        search.input.value = '';
        refresh();
      })
    );
    search.input.addEventListener('input', refresh);
    watch(activity, refresh);
    watch(radar, refresh);
    watch(ledger, refresh);
    refresh();
  }
  function memory(root) {
    heading(root, '习惯与秩序', '从今天的四个小动作开始。记录只保存在当前浏览器。');
    const notice = root.querySelector(':scope > p');
    if (notice) notice.hidden = true;
    const scenes = document.getElementById('scenes-container')?.parentElement;
    const principles = document.getElementById('principles-container')?.parentElement?.parentElement;
    const reference = el('details', 'hub-memory-reference');
    reference.append(el('summary', '', '查看场景与专注原则 · 历史参考'));
    const body = el('div');
    body.append(el('p', '', '这些规则来自历史记录，当前安排以最新计划为准。'));
    if (scenes) body.append(scenes);
    if (principles) {
      const health = Array.from(principles.children).find(
        (node) => !node.contains(document.getElementById('principles-container'))
      );
      if (health) health.hidden = true;
      body.append(principles);
    }
    reference.append(body);
    root.append(reference);
  }
  function compute(root) {
    heading(root, '设备与算力', '输入当前任务，找到负责的设备；连接信息与设备状态来自采集快照。');
    const router = document.getElementById('task-route-input')?.closest('.glass-panel');
    router?.classList.add('hub-router');
    const routerTitle = router?.querySelector('h4 span');
    if (routerTitle) routerTitle.textContent = '这件事交给哪台设备？';
    document.getElementById('task-route-input')?.setAttribute('aria-label', '输入任务并查看设备分流建议');
    const alloc = document.getElementById('device-allocation-cards')?.parentElement;
    const allocTitle = alloc?.querySelector('h4');
    if (allocTitle) {
      allocTitle.textContent = '三台设备，各有分工';
      allocTitle.classList.add('hub-device-title');
    }
    const allocDesc = alloc?.querySelector('p');
    if (allocDesc) allocDesc.textContent = '先看主责，按需展开任务清单与使用边界。';
    const workflows = document.getElementById('workflows-table-body')?.closest('.glass-panel');
    if (workflows) {
      workflows.classList.add('hub-workflows');
      const title = workflows.querySelector('h4');
      if (title) title.hidden = true;
      disclose(workflows, '项目如何在设备间交接', 'hub-compute-more');
    }
    const hardware = document.getElementById('mac-ip-text')?.closest('.grid');
    if (hardware) {
      const detail = disclose(hardware, '连接与硬件快照 · SSH / SMB', 'hub-compute-more');
      detail.open = true;
    }
  }
  function boot() {
    for (const [id, setup] of [
      ['career', career],
      ['projects', projects],
      ['memory', memory],
      ['compute', compute],
    ]) {
      const root = document.getElementById(`tab-${id}`);
      if (!root || root.classList.contains('hub-sections')) continue;
      root.classList.add('hub-sections');
      setup(root);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
