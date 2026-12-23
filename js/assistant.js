/* Full-workbench OPS Assistant: whole-workbench retrieval (检索) + confirmed page updates (更新). */
(() => {
  'use strict';
  const { location } = window;
  const hosted = location.origin === 'https://ops.insistgang.top';
  const loopback = location.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(location.hostname);
  if (!hosted && !loopback) return;

  const headers = { 'X-Ops-Workbench': '1' };
  const historyKey = 'ops_assistant_history';
  const maxHistory = 20;
  const modelOptions = [
    ['gpt-6.3-astra', '6.3 Astra'],
    ['gpt-6.1-sol', '6.1 Sol'],
    ['gpt-6.1-terra', '6.1 Terra'],
    ['k3.1-pro', 'Kimi K3.1', 'Kimi K3.1 Pro（k3.1-pro）'],
    ['k3.2-flash', 'Kimi 3.2 Flash', 'Kimi 3.2 Flash（k3.2-flash）'],
    ['MiniMax-M3.1-Flash', 'M3.1 Flash', 'MiniMax M3.1 Flash（MiniMax-M3.1-Flash）'],
    ['DeepSeek-Flash', 'DS 1214 Flash', 'DeepSeek V4.1 1214 Flash（API ID：DeepSeek-Flash）'],
  ];
  const api = (route, body, signal) => fetch('/api/assistant/' + route, {
    method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
    headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  function el(tag, id, text, cls) {
    const node = document.createElement(tag);
    if (id) node.setAttribute('id', 'ops-assistant-' + id);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function button(id, title, text, action, cls) {
    const node = el('button', id, text, cls);
    node.type = 'button';
    node.title = title;
    node.setAttribute('aria-label', title);
    node.addEventListener('click', action);
    return node;
  }

  const inlinePattern = /(`[^`\n]+`|\*\*[\s\S]+?\*\*|__[\s\S]+?__|~~[\s\S]+?~~|\[[^\]\n]+\]\([^\n)]+\)|\*[^*\n]+\*)/g;

  function appendInline(target, text) {
    const value = String(text || '');
    let last = 0;
    for (const match of value.matchAll(inlinePattern)) {
      const token = match[0], at = match.index;
      if (at > last) target.appendChild(el('span', '', value.slice(last, at)));
      if (token.startsWith('`')) {
        target.appendChild(el('code', '', token.slice(1, -1), 'ops-assistant-inline-code'));
      } else if (token.startsWith('**') || token.startsWith('__')) {
        const strong = el('strong');
        appendInline(strong, token.slice(2, -2));
        target.appendChild(strong);
      } else if (token.startsWith('~~')) {
        const del = el('del');
        appendInline(del, token.slice(2, -2));
        target.appendChild(del);
      } else if (token.startsWith('[')) {
        const close = token.indexOf(']');
        const label = token.slice(1, close);
        const href = token.slice(close + 2, -1).trim();
        if (/^https?:\/\/|^mailto:/i.test(href)) {
          const link = el('a', '', null, 'ops-assistant-link');
          appendInline(link, label);
          link.setAttribute('href', href);
          if (/^https?:/i.test(href)) {
            link.setAttribute('target', '_blank');
            link.setAttribute('rel', 'noopener noreferrer');
          }
          target.appendChild(link);
        } else {
          target.appendChild(el('span', '', token));
        }
      } else {
        const em = el('em');
        appendInline(em, token.slice(1, -1));
        target.appendChild(em);
      }
      last = at + token.length;
    }
    if (last < value.length) target.appendChild(el('span', '', value.slice(last)));
  }

  function splitTableRow(line) {
    let row = String(line || '').trim();
    if (!row.includes('|')) return null;
    if (row.startsWith('|')) row = row.slice(1);
    if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
    const cells = [];
    let current = '';
    for (let i = 0; i < row.length; i++) {
      if (row[i] === '\\' && row[i + 1] === '|') {
        current += '|';
        i++;
      } else if (row[i] === '|') {
        cells.push(current.trim());
        current = '';
      } else {
        current += row[i];
      }
    }
    cells.push(current.trim());
    return cells;
  }

  function tableAlignments(line, columns) {
    const cells = splitTableRow(line);
    if (!cells || cells.length !== columns || !columns) return null;
    const alignments = [];
    for (const cell of cells) {
      if (!/^:?-{2,}:?$/.test(cell)) return null;
      alignments.push(cell.startsWith(':') && cell.endsWith(':') ? 'center' : cell.endsWith(':') ? 'right' : 'left');
    }
    return alignments;
  }

  function appendTable(parent, header, alignments, rows) {
    const wrap = el('div', '', null, 'ops-assistant-table-wrap');
    const table = el('table', '', null, 'ops-assistant-table');
    const thead = el('thead'), headRow = el('tr');
    header.forEach((cellText, index) => {
      const th = el('th');
      th.setAttribute('scope', 'col');
      th.style.textAlign = alignments[index];
      appendInline(th, cellText);
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    table.appendChild(thead);
    if (rows.length) {
      const tbody = el('tbody');
      for (const row of rows) {
        const tr = el('tr');
        header.forEach((_, index) => {
          const td = el('td');
          td.style.textAlign = alignments[index];
          appendInline(td, row[index] || '');
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
    }
    wrap.appendChild(table);
    parent.appendChild(wrap);
  }

  function isBlockStart(lines, index) {
    const line = lines[index] || '';
    if (/^\s*```/.test(line) || /^\s*#{1,6}\s+/.test(line) || /^\s*>/.test(line)) return true;
    if (/^\s*(?:[-+*]|\d+[.)])\s+/.test(line)) return true;
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) return true;
    return Boolean(splitTableRow(line)?.length && index + 1 < lines.length && tableAlignments(lines[index + 1], splitTableRow(line).length));
  }

  function renderBlocks(target, lines) {
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      const fence = line.match(/^\s*```([\w+-]*)\s*$/);
      if (fence) {
        const codeLines = [];
        i++;
        while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) codeLines.push(lines[i++]);
        if (i < lines.length) i++;
        const box = el('div', '', null, 'ops-assistant-code-block');
        if (fence[1]) box.appendChild(el('div', '', fence[1], 'ops-assistant-code-lang'));
        const pre = el('pre'), code = el('code', '', codeLines.join('\n'));
        pre.appendChild(code);
        box.appendChild(pre);
        target.appendChild(box);
        continue;
      }
      const heading = line.match(/^\s*(#{1,6})\s+(.+?)\s*#*$/);
      if (heading) {
        const h = el('h' + Math.min(6, Math.max(2, heading[1].length + 1)));
        appendInline(h, heading[2]);
        target.appendChild(h);
        i++;
        continue;
      }
      if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
        target.appendChild(el('hr'));
        i++;
        continue;
      }
      const headerCells = splitTableRow(line);
      const alignments = headerCells && i + 1 < lines.length ? tableAlignments(lines[i + 1], headerCells.length) : null;
      if (alignments) {
        const rows = [];
        i += 2;
        while (i < lines.length && lines[i].trim()) {
          const cells = splitTableRow(lines[i]);
          if (!cells || /^\s*(?:```|#{1,6}\s|>)/.test(lines[i])) break;
          rows.push(cells);
          i++;
        }
        appendTable(target, headerCells, alignments, rows);
        continue;
      }
      if (/^\s*>/.test(line)) {
        const quoteLines = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) {
          quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
          i++;
        }
        const quote = el('blockquote');
        renderBlocks(quote, quoteLines);
        target.appendChild(quote);
        continue;
      }
      const listMatch = line.match(/^\s*(?:([-+*])|(\d+)[.)])\s+(.+)$/);
      if (listMatch) {
        const ordered = Boolean(listMatch[2]);
        const list = el(ordered ? 'ol' : 'ul');
        while (i < lines.length) {
          const item = lines[i].match(ordered ? /^\s*\d+[.)]\s+(.+)$/ : /^\s*[-+*]\s+(.+)$/);
          if (!item) break;
          const li = el('li');
          const task = item[1].match(/^\[([ xX])\]\s+([\s\S]*)$/);
          if (task) {
            const checkbox = el('input');
            checkbox.setAttribute('type', 'checkbox');
            checkbox.disabled = true;
            checkbox.checked = task[1].toLowerCase() === 'x';
            li.className = 'ops-assistant-task-item';
            li.appendChild(checkbox);
            appendInline(li, task[2]);
          } else {
            appendInline(li, item[1]);
          }
          list.appendChild(li);
          i++;
        }
        target.appendChild(list);
        continue;
      }
      const paragraphLines = [];
      while (i < lines.length && lines[i].trim()) {
        if (paragraphLines.length && isBlockStart(lines, i)) break;
        paragraphLines.push(lines[i].trim());
        i++;
      }
      if (paragraphLines.length) {
        const p = el('p');
        paragraphLines.forEach((textLine, index) => {
          if (index) p.appendChild(el('br'));
          appendInline(p, textLine);
        });
        target.appendChild(p);
      } else {
        i++;
      }
    }
  }

  function renderRichText(target, text) {
    target.replaceChildren();
    renderBlocks(target, String(text || '').replace(/\r\n?/g, '\n').split('\n'));
  }

  function restore() {
    if (hosted) return [];
    try {
      const history = JSON.parse(window.sessionStorage.getItem(historyKey) || '[]');
      return history.filter(m => ['user', 'assistant'].includes(m?.role) && typeof m.content === 'string').slice(-maxHistory);
    } catch { return []; }
  }

  function currentDay() {
    return window.OpsCore?.calendarDay?.() || new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  }

  function collectClientState() {
    const day = currentDay();
    const activeTab = document.getElementById('hub-where')?.textContent?.trim() || '今日概览';
    const focus = window.OpsFocus?.getSummary?.()?.items || [];
    let checks = null;
    try {
      const raw = window.localStorage?.getItem?.('ops_checks_' + day);
      if (raw) checks = JSON.parse(raw);
    } catch { /* ignore */ }
    let vitaflow = null;
    try {
      if (window.OpsVitaFlowNative?.isReady?.()) vitaflow = window.OpsVitaFlowNative.getSummary(day);
    } catch { /* ignore */ }
    let weight = null;
    try {
      if (window.OpsWeightNative?.isReady?.()) weight = window.OpsWeightNative.getSummary();
    } catch { /* ignore */ }
    return { day, activeTab, focus, checks, vitaflow, weight };
  }

  function applyBrowserActions(actions) {
    const day = currentDay();
    let focusChanged = false, checksChanged = false, vitaChanged = false, weightChanged = false;
    for (const action of actions) {
      try {
        if (action.type === 'focus_set' && Array.isArray(action.items)) {
          const targetDay = action.date || day;
          window.localStorage?.setItem?.('ops_focus_' + targetDay, JSON.stringify(action.items.slice(0, 3)));
          focusChanged = true;
        } else if (action.type === 'checks_update' && action.checks) {
          const targetDay = action.date || day;
          const key = 'ops_checks_' + targetDay;
          const prev = JSON.parse(window.localStorage?.getItem?.(key) || '{}');
          window.localStorage?.setItem?.(key, JSON.stringify({ ...prev, ...action.checks }));
          checksChanged = true;
        } else if (action.type === 'vitaflow_todo_add' && action.text && action.date) {
          const todos = JSON.parse(window.localStorage?.getItem?.('vitaflow_todos') || '[]');
          if (Array.isArray(todos)) {
            todos.push({ id: 'ops-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7), text: action.text, account: null, happy: null, date: action.date, completed: false });
            window.localStorage?.setItem?.('vitaflow_todos', JSON.stringify(todos));
            vitaChanged = true;
          }
        } else if (action.type === 'vitaflow_todo_toggle') {
          const todos = JSON.parse(window.localStorage?.getItem?.('vitaflow_todos') || '[]');
          if (Array.isArray(todos)) {
            const needle = String(action.text || '').trim().toLowerCase();
            for (const item of todos) {
              if (item && ((action.id && String(item.id) === String(action.id)) || (needle && String(item.text || '').toLowerCase().includes(needle)))) {
                item.completed = action.completed !== false;
                vitaChanged = true;
                break;
              }
            }
            if (vitaChanged) window.localStorage?.setItem?.('vitaflow_todos', JSON.stringify(todos));
          }
        } else if (action.type === 'weight_add' && action.date && typeof action.weight === 'number') {
          const raw = window.localStorage?.getItem?.('weight-tracker:universal:v1');
          if (raw) {
            const store = JSON.parse(raw);
            if (store && Array.isArray(store.users) && store.users[0]?.id && Array.isArray(store.records)) {
              const uid = store.activeUserId || store.users[0].id;
              const idx = store.records.findIndex(r => r && r.userId === uid && r.date === action.date);
              const entry = { id: idx >= 0 ? store.records[idx].id : ('w-' + action.date), userId: uid, date: action.date, weight: action.weight, note: action.note || '', createdAt: Date.now() };
              if (idx >= 0) store.records[idx] = entry;
              else store.records.push(entry);
              window.localStorage?.setItem?.('weight-tracker:universal:v1', JSON.stringify(store));
              weightChanged = true;
            }
          }
        }
      } catch { /* preserve existing local store on error */ }
    }
    if (focusChanged) window.dispatchEvent?.(new Event('ops:day-changed'));
    if (checksChanged) window.dispatchEvent?.(new Event('storage'));
    if (vitaChanged) window.OpsVitaFlowNative?.refresh?.();
    if (weightChanged) window.OpsWeightNative?.refresh?.();
  }

  let root, login, panel, input, sendBtn, rag, updater, modelSelect, messagesEl, fab, empty;
  let maximizeBtn, queueBar, queueStatus, clearQueueBtn;
  let messages = [], controller, mode = 'rag', revision = 0, overridesLoaded = false;
  let expanded = false, pendingQueue = [];

  async function pullOverrides() {
    if (overridesLoaded) return;
    overridesLoaded = true;
    try {
      const res = await api('overrides');
      if (!res.ok) return;
      const data = await res.json();
      if (data?.overrides && Object.keys(data.overrides).length) {
        window.OpsHubApp?.applyOverrides?.(data.overrides);
      }
    } catch { /* non-blocking */ }
  }

  function lock() {
    revision++;
    controller?.abort();
    controller = null;
    pendingQueue = [];
    expanded = false;
    messages = [];
    overridesLoaded = false;
    if (input) input.value = '';
    messagesEl?.replaceChildren();
    root?.remove();
    root = null;
    if (!login) {
      login = el('a', 'login', '助手登录');
      login.setAttribute('aria-label', '助手登录');
      document.body.appendChild(login);
    }
    login.href = '/login.html' + location.hash;
  }

  async function logout() {
    clearQueue();
    controller?.abort();
    try {
      const res = await api('logout', {});
      if (!res.ok) throw new Error();
      lock();
    } catch {
      if (root) notice('退出未完成，请检查网络后重试。');
    }
  }

  async function sync() {
    if (!hosted) return mount({});
    const request = ++revision;
    let state;
    try {
      const res = await api('session');
      if (res.ok) state = await res.json();
    } catch { /* Fail closed when the server is unavailable. */ }
    if (request !== revision) return;
    if (state?.authenticated !== true) return lock();
    login?.remove();
    login = null;
    mount(state);
    pullOverrides();
    if (hosted && state.indexReady === false) {
      rag.disabled = true;
      rag.title = '公开索引尚未构建';
      setMode('update');
    }
    if (new URLSearchParams(location.search).get('assistant') === 'open') {
      window.history.replaceState(null, '', '/' + location.hash);
      toggle(true);
    }
  }

  function toggle(open) {
    panel.classList.toggle('open', open);
    panel.inert = !open;
    panel.setAttribute('aria-hidden', String(!open));
    fab.setAttribute('aria-expanded', String(open));
    if (open && loopback) pullOverrides();
    (open ? input : fab).focus();
  }

  function setMode(next) {
    mode = next;
    for (const [node, active] of [[rag, next === 'rag'], [updater, next === 'update']]) {
      node.classList.toggle('active', active);
      node.setAttribute('aria-pressed', String(active));
    }
    input.maxLength = next === 'rag' ? 4000 : 8000;
    input.placeholder = mode === 'rag' ? '检索或询问工作台任意页面内容…' : '说你要更新或补齐哪页数据…';
  }

  function mount(state) {
    if (root) return;
    messages = restore();
    root = el('div', 'root');
    fab = button('fab', '打开 OPS 助手', '问', () => toggle(panel.inert));
    fab.setAttribute('aria-controls', 'ops-assistant-panel');
    fab.setAttribute('aria-expanded', 'false');
    panel = el('section', 'panel');
    panel.inert = true;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'OPS 助手');
    panel.setAttribute('aria-hidden', 'true');
    panel.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      if (expanded) toggleExpand(false);
      else toggle(false);
    });
    const header = el('div', 'header');
    const controls = el('div', 'controls');
    modelSelect = el('select', 'model');
    modelSelect.title = '选择模型';
    modelSelect.setAttribute('aria-label', '选择模型');
    for (const [id, label, fullLabel] of modelOptions) {
      const opt = el('option', '', label);
      opt.value = id;
      opt.title = fullLabel || label;
      modelSelect.appendChild(opt);
    }
    modelSelect.value = modelOptions[0][0];
    controls.appendChild(modelSelect);
    const modes = el('div', 'mode');
    rag = button('mode-rag', '检索整个工作台', '检索', () => setMode('rag'));
    updater = button('mode-update', '更新工作台数据', '更新', () => setMode('update'));
    modes.append(rag, updater);
    controls.appendChild(modes);
    maximizeBtn = button('maximize', '放大助手窗口（保留周边页面可见）', '放大', () => toggleExpand(!expanded));
    maximizeBtn.setAttribute('aria-pressed', 'false');
    controls.appendChild(maximizeBtn);
    if (hosted) controls.appendChild(button('logout', '退出助手登录', '退出', logout));
    controls.appendChild(button('close', '收起助手', '×', () => toggle(false)));
    header.append(el('strong', 'title', 'OPS 助手'), controls);
    messagesEl = el('div', 'messages');
    messagesEl.setAttribute('role', 'log');
    const hint = hosted && state.keyReady === false
      ? '模型服务尚未配置。'
      : '「检索」可查询整个工作台全部模块；切到「更新」可通过对话补齐或修改页面数据（确认后生效）。';
    empty = el('div', '', hint, 'ops-assistant-empty');
    if (!messages.length) messagesEl.appendChild(empty);
    else for (const m of messages) bubble(m.role, m.content);
    input = el('textarea', 'input');
    input.rows = 1;
    input.setAttribute('aria-label', '输入问题');
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        send();
      }
    });
    input.addEventListener('input', () => {
      input.style.height = 'auto';
      input.style.height = Math.min(input.scrollHeight, 128) + 'px';
    });
    sendBtn = button('send', '发送（回复中也可继续发送并自动排队）', '↑', send);
    queueStatus = el('span', 'queue-status', '', 'ops-assistant-queue-status');
    clearQueueBtn = button('clear-queue', '取消尚未发送的排队消息', '清空排队', clearQueue, 'ops-assistant-clear-queue');
    queueBar = el('div', 'queue-bar', null, 'ops-assistant-queue');
    queueBar.hidden = true;
    queueBar.setAttribute('aria-live', 'polite');
    queueBar.append(queueStatus, clearQueueBtn);
    const area = el('div', 'input-area');
    area.append(input, sendBtn);
    panel.append(header, messagesEl, queueBar, area);
    root.append(fab, panel);
    document.body.appendChild(root);
    setMode('rag');
  }

  const bubbleText = new WeakMap();

  function setBubbleText(body, text) {
    bubbleText.set(body, String(text ?? ''));
    renderRichText(body, text);
  }

  async function writeClipboard(text) {
    try {
      if (window.navigator?.clipboard?.writeText) {
        await window.navigator.clipboard.writeText(text);
        return true;
      }
    } catch { /* use the selection fallback below */ }
    const area = el('textarea');
    try {
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.left = '-9999px';
      area.style.top = '0';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      return Boolean(document.execCommand?.('copy'));
    } catch {
      return false;
    } finally {
      area.remove();
    }
  }

  function bubble(role, text) {
    empty?.remove();
    const row = el('div', '', null, 'ops-assistant-message ' + role);
    const box = el('div', '', null, 'ops-assistant-bubble');
    const body = el('div', '', null, 'ops-assistant-text');
    setBubbleText(body, text);
    const actionBar = el('div', '', null, 'ops-assistant-bubble-actions');
    let resetTimer = null;
    const copyBtn = button('', '复制这条消息（保留 Markdown 格式原文）', '复制', async () => {
      const ok = await writeClipboard(bubbleText.get(body) || '');
      copyBtn.textContent = ok ? '已复制' : '复制失败';
      copyBtn.classList.toggle('copied', ok);
      if (resetTimer !== null) window.clearTimeout?.(resetTimer);
      resetTimer = window.setTimeout?.(() => {
        copyBtn.textContent = '复制';
        copyBtn.classList.remove('copied');
        resetTimer = null;
      }, 1600) ?? null;
    }, 'ops-assistant-copy');
    copyBtn.setAttribute('aria-live', 'polite');
    actionBar.appendChild(copyBtn);
    box.append(body, actionBar);
    row.appendChild(box);
    messagesEl.appendChild(row);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    return { row, box, body };
  }

  function notice(text) {
    const { box } = bubble('assistant', text);
    box.classList.add('ops-assistant-error');
  }

  function showSources(box, sources) {
    if (!Array.isArray(sources) || !sources.length) return;
    const group = el('details', '', null, 'ops-assistant-sources');
    group.appendChild(el('summary', '', '参考片段 · ' + sources.length));
    sources.forEach((s, i) => group.appendChild(el('p', '', '[' + (i + 1) + '] ' + s.text)));
    box.appendChild(group);
  }

  function showProposal(box, actions) {
    if (!Array.isArray(actions) || !actions.length) return;
    const card = el('div', '', null, 'ops-assistant-proposal');
    card.appendChild(el('div', '', '待确认变更 · ' + actions.length + ' 项', 'ops-assistant-proposal-title'));
    const list = el('ul', '', null, 'ops-assistant-proposal-list');
    for (const action of actions) {
      list.appendChild(el('li', '', action.summary || action.type));
    }
    const bar = el('div', '', null, 'ops-assistant-proposal-actions');
    const status = el('span', '', null, 'ops-assistant-proposal-status');
    const confirmBtn = button('confirm-btn', '确认更新工作台数据', '确认更新', async () => {
      confirmBtn.disabled = true;
      cancelBtn.disabled = true;
      confirmBtn.textContent = '写入中…';
      try {
        const serverBound = actions.some(a => !['vitaflow_todo_add', 'vitaflow_todo_toggle'].includes(a.type));
        let overrides = null;
        if (serverBound) {
          const res = await api('apply', { actions });
          if (hosted && res.status === 401) return lock();
          if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.error || '写入失败，请重试');
          }
          const payload = await res.json();
          overrides = payload.overrides || null;
        }
        applyBrowserActions(actions);
        if (overrides) window.OpsHubApp?.applyOverrides?.(overrides);
        bar.replaceChildren();
        status.textContent = '✅ 已更新 ' + actions.length + ' 项，当前页面已实时生效';
        bar.appendChild(status);
      } catch (err) {
        confirmBtn.disabled = false;
        cancelBtn.disabled = false;
        confirmBtn.textContent = '确认更新';
        status.textContent = '❌ ' + err.message;
        bar.appendChild(status);
      }
    }, 'ops-assistant-confirm');
    const cancelBtn = button('', '取消本次变更', '取消', () => {
      bar.replaceChildren();
      status.textContent = '已取消本次变更';
      bar.appendChild(status);
    }, 'ops-assistant-cancel');
    bar.append(confirmBtn, cancelBtn);
    card.append(list, bar);
    box.appendChild(card);
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  async function readStream(response, bodyEl, box) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '', answer = '', sources = null;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) throw new Error('回答中断，请重试。');
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') {
            if (sources) showSources(box, sources);
            return answer;
          }
          const parsed = JSON.parse(data);
          if (Array.isArray(parsed.sources)) {
            sources = parsed.sources;
            continue;
          }
          const chunk = parsed.choices?.[0]?.delta?.content || '';
          if (chunk) {
            answer += chunk;
            setBubbleText(bodyEl, answer);
            messagesEl.scrollTop = messagesEl.scrollHeight;
          }
        }
      }
    } finally { reader.cancel().catch(() => {}); }
  }

  function workingText(jobMode) {
    return jobMode === 'rag' ? '正在检索全站并梳理…' : '正在核对工作台数据并生成变更预览…';
  }

  function toggleExpand(next) {
    expanded = Boolean(next);
    panel?.classList.toggle('expanded', expanded);
    root?.classList.toggle('expanded', expanded);
    maximizeBtn?.setAttribute('aria-pressed', String(expanded));
    if (maximizeBtn) {
      maximizeBtn.textContent = expanded ? '还原' : '放大';
      const label = expanded ? '还原助手默认窗口大小' : '放大助手窗口（保留周边页面可见）';
      maximizeBtn.title = label;
      maximizeBtn.setAttribute('aria-label', label);
    }
  }

  function updateQueueStatus() {
    if (!queueBar || !root) return;
    queueBar.hidden = !controller && !pendingQueue.length;
    if (queueStatus) {
      queueStatus.textContent = pendingQueue.length
        ? `正在回复 · ${pendingQueue.length} 条消息排队等待，完成后自动发送`
        : controller ? '正在回复 · 可继续在下方输入并发送排队' : '';
    }
    if (clearQueueBtn) clearQueueBtn.hidden = !pendingQueue.length;
    pendingQueue.forEach((job, index) => {
      setBubbleText(job.body, `排队中（第 ${index + 1} 位）· 前序回复完成后自动发送`);
    });
  }

  function clearQueue() {
    for (const job of pendingQueue) {
      job.userRow.remove();
      job.row.remove();
    }
    pendingQueue = [];
    updateQueueStatus();
    if (input && !panel.inert) input.focus();
  }

  function pumpQueue() {
    updateQueueStatus();
    if (controller || !pendingQueue.length || !root) return;
    const job = pendingQueue.shift();
    updateQueueStatus();
    runJob(job);
  }

  function send() {
    if (!input || !root) return;
    const text = input.value.trim();
    if (!text) return;
    if (text.length > input.maxLength) return notice('输入内容太长，请精简后再试。');
    const jobMode = mode;
    const selectedModel = modelOptions.some(([id]) => id === modelSelect?.value)
      ? modelSelect.value : modelOptions[0][0];
    input.value = '';
    input.style.height = 'auto';
    const userBubble = bubble('user', text);
    const pendingBubble = bubble('assistant', controller ? '排队中…' : workingText(jobMode));
    pendingQueue.push({
      text, mode: jobMode, model: selectedModel,
      userRow: userBubble.row, row: pendingBubble.row, box: pendingBubble.box, body: pendingBubble.body,
    });
    pumpQueue();
    if (!panel.inert) input.focus();
  }

  async function runJob(job) {
    const req = new AbortController();
    controller = req;
    updateQueueStatus();
    const { text, mode: jobMode, model: selectedModel, box, body } = job;
    const isRag = jobMode === 'rag';
    setBubbleText(body, workingText(jobMode));
    const question = { role: 'user', content: text };
    const clientState = collectClientState();
    try {
      const recent = messages.slice(-14);
      const response = await api(isRag ? 'rag' : 'plan', isRag
        ? { query: text, top_k: 6, stream: true, model: selectedModel, clientState }
        : { model: selectedModel, messages: [...recent, question], clientState }, req.signal);
      if (req.signal.aborted) return;
      if (hosted && response.status === 401) return lock();
      if (!response.ok) {
        const fallback = response.status === 429 ? '请求次数已达上限，请稍后重试' : '助手暂不可用，请稍后重试';
        const info = await response.json().catch(() => null);
        const raw = typeof info?.error === 'string' ? info.error : info?.error?.message;
        const detail = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, 160) : '';
        throw new Error((detail || fallback) + `（HTTP ${response.status}）`);
      }
      let answer;
      if (isRag && (response.headers?.get?.('content-type') || '').includes('text/event-stream')) {
        answer = await readStream(response, body, box);
      } else if (isRag) {
        const data = await response.json();
        answer = data.answer;
        setBubbleText(body, answer);
        showSources(box, data.sources);
      } else {
        const data = await response.json();
        answer = data.reply;
        setBubbleText(body, answer);
        showProposal(box, data.actions);
      }
      if (req.signal.aborted) return;
      if (!answer) throw new Error('未获得有效回复，请重试。');
      messages = [...messages, question, { role: 'assistant', content: answer }].slice(-maxHistory);
      if (!hosted) {
        try { window.sessionStorage.setItem(historyKey, JSON.stringify(messages)); } catch { /* memory only */ }
      }
    } catch (error) {
      if (!req.signal.aborted) {
        box.classList.add('ops-assistant-error');
        setBubbleText(body, '请求失败：' + error.message);
      }
    } finally {
      if (controller === req) {
        controller = null;
        pumpQueue();
        if (root && !panel.inert) input.focus();
      }
    }
  }

  window.OpsAssistant = { init: sync, renderMarkdown: renderRichText };
  if (hosted) {
    window.addEventListener('hashchange', () => { if (login) login.href = '/login.html' + location.hash; });
    window.addEventListener('pageshow', e => { if (e.persisted) sync(); });
    window.addEventListener('pagehide', lock);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', sync, { once: true });
  else sync();
})();
