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
  let maximizeBtn, queueBar, queueStatus, clearQueueBtn, chatBar, chatMeta, saveState, historyPanel, historyList, historySearch, historyStatus;
  let messages = [], controller, mode = 'rag', revision = 0, overridesLoaded = false;
  let expanded = false, pendingQueue = [];
  let activeChatId = null, chatCreatedAt = 0, chatTitle = '', chatSource = 'live', chatTimeNote = '', lastTimestamp = 0;
  let outbox = {}, outboxTimer = null, outboxRetryTimer = null, outboxFlushPromise = null, outboxRetryDelay = 2000, outboxFailure = '';
  let historyTimer = null, historyRequest = 0, historyQuery = '';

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
    if (outboxTimer !== null) window.clearTimeout?.(outboxTimer);
    if (outboxRetryTimer !== null) window.clearTimeout?.(outboxRetryTimer);
    outboxTimer = outboxRetryTimer = null;
    outbox = {};
    expanded = false;
    activeChatId = null;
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
    input.removeAttribute('maxlength');
    input.dataset.maxChars = '20000';
    input.placeholder = mode === 'rag' ? '检索或询问工作台任意页面内容…（最多 20000 字，长文不会静默截断）' : '说你要更新或补齐哪页数据…（最多 20000 字）';
  }

  function mount(state) {
    if (root) return;
    activeChatId = null; chatCreatedAt = 0; chatTitle = ''; chatSource = 'live'; chatTimeNote = '';
    messages = []; lastTimestamp = 0;
    outbox = readOutbox();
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
      if (historyPanel && !historyPanel.hidden) toggleHistory(false);
      else if (expanded) toggleExpand(false);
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
    chatMeta = el('span', 'chat-meta', '新对话 · 自动保存到数据库', 'ops-assistant-chat-meta');
    saveState = el('span', 'save-state', '已自动保存', 'ops-assistant-save-state');
    const historyBtn = button('history-btn', '查看与搜索历史聊天记录', '聊天记录', () => toggleHistory(historyPanel.hidden), 'ops-assistant-chat-tool');
    const newChatBtn = button('new-chat-btn', '开始新对话（旧记录保留）', '新对话', startNewChat, 'ops-assistant-chat-tool');
    chatBar = el('div', 'chat-bar', null, 'ops-assistant-chat-bar');
    const chatTools = el('div', '', null, 'ops-assistant-chat-tools');
    chatTools.append(saveState, historyBtn, newChatBtn);
    chatBar.append(chatMeta, chatTools);
    messagesEl = el('div', 'messages');
    messagesEl.setAttribute('role', 'log');
    empty = el('div', '', defaultEmptyHint(state), 'ops-assistant-empty');
    messagesEl.appendChild(empty);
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
      const limit = Number(input.dataset?.maxChars || 20000);
      const over = input.value.length > limit;
      input.classList.toggle('ops-assistant-over-limit', over);
      if (input.dataset) input.dataset.charCount = String(input.value.length);
      sendBtn.title = over
        ? `当前 ${input.value.length} 字，超过单次上限 ${limit} 字；内容不会被自动截断`
        : `发送（回复中也可继续发送并自动排队）`;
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
    buildHistoryPanel();
    panel.append(header, chatBar, messagesEl, queueBar, area, historyPanel);
    root.append(fab, panel);
    document.body.appendChild(root);
    setMode('rag');
    updatePersistenceStatus();
    initializeChatPersistence();
    if (Object.keys(outbox).length) scheduleOutboxFlush(300);
    if (!window.__opsAssistantOnlineHook) {
      window.__opsAssistantOnlineHook = true;
      window.addEventListener?.('online', () => flushOutbox());
    }
  }

  const bubbleText = new WeakMap();
  const outboxStorageKey = 'ops_assistant_outbox_v1';
  const activeChatStorageKey = 'ops_assistant_active_chat';
  const lengthNotice = '\n\n> 提示：本次回复达到单次输出长度上限，可能未完整结束。可以让我“接着上文继续”。';

  function setBubbleText(body, text) {
    bubbleText.set(body, String(text ?? ''));
    renderRichText(body, text);
  }

  function nextTimestamp() {
    lastTimestamp = Math.max(Date.now(), lastTimestamp + 1);
    return lastTimestamp;
  }

  function newId(prefix) {
    const uuid = window.crypto?.randomUUID?.() || (Date.now().toString(36) + Math.random().toString(36).slice(2, 14)).padEnd(28, '0');
    return `${prefix}_${uuid}`;
  }

  function deriveTitle(text) {
    return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 40) || '未命名对话';
  }

  function formatChatTime(ms) {
    if (!Number.isFinite(Number(ms)) || !ms) return '';
    return new Date(Number(ms) + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
  }

  function sessionGet(key) {
    try { return window.sessionStorage?.getItem(key) || null; } catch { return null; }
  }

  function sessionSet(key, value) {
    try {
      if (value === null) window.sessionStorage?.removeItem?.(key);
      else window.sessionStorage?.setItem?.(key, value);
    } catch { /* memory only */ }
  }

  function defaultEmptyHint(state) {
    if (hosted && state?.keyReady === false) return '模型服务尚未配置。';
    return '消息会自动保存到 SQLite 数据库；点上方「聊天记录」可搜索和查看以前的对话。';
  }

  function readOutbox() {
    try {
      const parsed = JSON.parse(window.localStorage?.getItem(outboxStorageKey) || '{}');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const valid = {};
      for (const [key, item] of Object.entries(parsed)) {
        if (item?.conversation?.id && item?.message?.id && typeof item.message.content === 'string') valid[key] = item;
      }
      return valid;
    } catch {
      return {};
    }
  }

  function writeOutbox() {
    try {
      window.localStorage?.setItem(outboxStorageKey, JSON.stringify(outbox));
      return true;
    } catch {
      outboxFailure = '浏览器待同步空间不足，请勿关闭当前页面';
      return false;
    }
  }

  function conversationSnapshot(updatedAt) {
    return {
      id: activeChatId, title: chatTitle || '未命名对话', created_at: chatCreatedAt,
      updated_at: updatedAt, deleted: 0, source: chatSource,
    };
  }

  function queuePersist(conversation, message) {
    const item = { conversation: { ...conversation }, message: { ...message } };
    outbox[item.message.id] = item;
    writeOutbox();
    updatePersistenceStatus();
    scheduleOutboxFlush(300);
    return item;
  }

  function utf8Bytes(text) {
    let bytes = 0;
    for (const ch of String(text)) {
      const code = ch.codePointAt(0);
      bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    }
    return bytes;
  }

  function scheduleOutboxFlush(delay = 300) {
    if (!root) return;
    if (outboxTimer !== null) window.clearTimeout?.(outboxTimer);
    outboxTimer = window.setTimeout?.(() => {
      outboxTimer = null;
      flushOutbox();
    }, delay) ?? null;
  }

  function updatePersistenceStatus() {
    if (!chatMeta || !saveState) return;
    const count = Object.keys(outbox).length;
    chatMeta.textContent = activeChatId ? (chatTitle || '未命名对话') : '新对话';
    chatMeta.title = activeChatId ? `${chatTitle}\n时间：${chatTimeNote || formatChatTime(chatCreatedAt)}` : '发送第一条消息后自动建立数据库记录';
    const blocked = Object.values(outbox).filter(item => item.blocked).length;
    saveState.textContent = count
      ? (blocked ? `${count - blocked} 待同步 · ${blocked} 待核对` : outboxFailure ? `待补传 ${count}` : `待保存 ${count}`)
      : '已自动保存';
    saveState.title = outboxFailure || '聊天记录自动保存到 SQLite；运行 ops chats 可与服务器双向同步';
  }

  async function flushOutbox() {
    if (outboxFlushPromise) return outboxFlushPromise;
    if (!Object.keys(outbox).length) return true;
    outboxFlushPromise = (async () => {
      while (root && Object.keys(outbox).length) {
        const batch = [];
        let bytes = 0;
        for (const [key, item] of Object.entries(outbox)) {
          if (item.blocked) continue;
          const size = utf8Bytes(item.message.content) + 700;
          if (batch.length >= 10 || bytes + size > 48000) break;
          batch.push([key, item]);
          bytes += size;
        }
        if (!batch.length) break;
        try {
          const res = await api('chats', { action: 'save', items: batch.map(([, item]) => item) });
          if (hosted && res.status === 401) { lock(); return false; }
          if (!res.ok) {
            if (res.status === 400 || res.status === 413) {
              for (const [key, item] of batch) if (outbox[key] === item) item.blocked = true;
              outboxFailure = '部分记录超出接口限制，已保留在本机缓存，未做删除';
              writeOutbox();
              updatePersistenceStatus();
              return false;
            }
            throw new Error('save failed');
          }
          for (const [key, item] of batch) if (outbox[key] === item) delete outbox[key];
          outboxFailure = '';
          outboxRetryDelay = 2000;
          writeOutbox();
          updatePersistenceStatus();
        } catch {
          outboxFailure = '服务器暂时不可达，记录已保存在本机待同步缓存';
          updatePersistenceStatus();
          if (outboxRetryTimer === null) {
            outboxRetryTimer = window.setTimeout?.(() => {
              outboxRetryTimer = null;
              flushOutbox();
            }, outboxRetryDelay) ?? null;
            outboxRetryDelay = Math.min(outboxRetryDelay * 2, 30000);
          }
          return false;
        }
      }
      return Object.keys(outbox).length === 0;
    })().finally(() => { outboxFlushPromise = null; });
    return outboxFlushPromise;
  }

  async function ensureServerSaved(conversationId) {
    if (!conversationId || Object.keys(outbox).some(key => outbox[key].conversation.id === conversationId)) await flushOutbox();
    return true;
  }

  function renderConversation(data) {
    const conv = data.conversation;
    activeChatId = conv.id;
    chatCreatedAt = conv.created_at;
    chatTitle = conv.title;
    chatSource = conv.source || 'live';
    chatTimeNote = conv.time_note || '';
    if (!hosted) sessionSet(activeChatStorageKey, activeChatId);
    messagesEl.replaceChildren();
    empty = null;
    messages = [];
    lastTimestamp = Math.max(lastTimestamp, conv.updated_at || 0);
    for (const m of Array.isArray(data.messages) ? data.messages : []) {
      bubble(m.role, m.content);
      messages.push({ role: m.role, content: m.content });
      lastTimestamp = Math.max(lastTimestamp, m.updated_at || m.created_at || 0);
    }
    messages = messages.slice(-maxHistory);
    if (!messages.length) {
      empty = el('div', '', '这段对话还没有保存消息。', 'ops-assistant-empty');
      messagesEl.appendChild(empty);
    }
    updatePersistenceStatus();
  }

  async function loadConversation(id, initial = false) {
    if (!id || !root) return false;
    if (controller || pendingQueue.length) {
      if (historyStatus) historyStatus.textContent = '当前有回复或排队任务，完成后再切换历史会话。';
      return false;
    }
    await flushOutbox();
    try {
      const res = await api('chats', { action: 'get', id });
      if (hosted && res.status === 401) { lock(); return false; }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.conversation) {
        if (!initial && historyStatus) historyStatus.textContent = data?.error || '这段历史记录暂时无法读取。';
        return false;
      }
      renderConversation(data);
      if (historyPanel) toggleHistory(false);
      return true;
    } catch {
      if (!initial && historyStatus) historyStatus.textContent = '网络异常，暂时无法读取历史记录。';
      return false;
    }
  }

  function startNewChat() {
    if (!root) return;
    if (controller || pendingQueue.length) {
      notice('当前回复或排队任务完成后即可开始新对话，避免上下文混在一起。');
      return;
    }
    flushOutbox();
    activeChatId = null; chatCreatedAt = 0; chatTitle = ''; chatSource = 'live'; chatTimeNote = '';
    messages = []; lastTimestamp = 0;
    if (!hosted) sessionSet(activeChatStorageKey, null);
    messagesEl.replaceChildren();
    empty = el('div', '', defaultEmptyHint({ keyReady: true }), 'ops-assistant-empty');
    messagesEl.appendChild(empty);
    updatePersistenceStatus();
    if (historyPanel && !historyPanel.hidden) toggleHistory(false);
    if (!panel.inert) input.focus();
  }

  async function initializeChatPersistence() {
    try {
      const legacy = restore();
      if (legacy.length) {
        const base = Date.now() - legacy.length * 1000;
        activeChatId = newId('chat');
        chatCreatedAt = base;
        chatSource = 'legacy_cache';
        chatTitle = '旧缓存恢复 · ' + deriveTitle(legacy.find(m => m.role === 'user')?.content || legacy[0].content);
        if (!hosted) sessionSet(activeChatStorageKey, activeChatId);
        legacy.forEach((m, index) => {
          const ts = base + index * 1000;
          queuePersist(conversationSnapshot(ts), {
            id: newId('msg'), role: m.role, content: m.content, model: '',
            created_at: ts, updated_at: ts,
          });
        });
        sessionSet(historyKey, null);
        lastTimestamp = base + (legacy.length - 1) * 1000;
        empty?.remove(); empty = null;
        messages = [];
        for (const m of legacy) { bubble(m.role, m.content); messages.push({ role: m.role, content: m.content }); }
        updatePersistenceStatus();
        await flushOutbox();
        return;
      }
      const savedId = hosted ? null : sessionGet(activeChatStorageKey);
      if (savedId) await loadConversation(savedId, true);
    } catch { /* history failure must not block the chat UI */ }
  }

  function buildHistoryPanel() {
    historyPanel = el('div', 'history-panel', null, 'ops-assistant-history');
    historyPanel.hidden = true;
    const head = el('div', '', null, 'ops-assistant-history-head');
    head.append(
      el('strong', '', '聊天记录'),
      button('history-close', '返回当前对话', '返回', () => toggleHistory(false), 'ops-assistant-history-close'),
    );
    const searchBar = el('div', '', null, 'ops-assistant-history-search');
    historySearch = el('input', 'history-search');
    historySearch.type = 'search';
    historySearch.placeholder = '搜索标题或聊天内容…';
    historySearch.setAttribute('aria-label', '搜索历史聊天');
    historySearch.addEventListener('input', () => {
      if (historyTimer !== null) window.clearTimeout?.(historyTimer);
      historyTimer = window.setTimeout?.(() => { historyTimer = null; loadHistoryList(historySearch.value); }, 200) ?? null;
    });
    historySearch.addEventListener('keydown', event => {
      if (event.key === 'Enter') { event.preventDefault(); loadHistoryList(historySearch.value); }
    });
    searchBar.append(historySearch, button('history-search-btn', '搜索聊天记录', '搜索', () => loadHistoryList(historySearch.value)));
    const bar = el('div', '', null, 'ops-assistant-history-actions');
    bar.append(
      button('history-new', '新建一段对话，旧记录保留在数据库', '+ 新对话', startNewChat, 'ops-assistant-history-new'),
      el('span', '', '时间与内容随 SQLite 同步', 'ops-assistant-history-hint'),
    );
    historyStatus = el('div', 'history-status', '', 'ops-assistant-history-status');
    historyStatus.setAttribute('aria-live', 'polite');
    historyList = el('div', 'history-list', null, 'ops-assistant-history-list');
    historyPanel.append(head, searchBar, bar, historyStatus, historyList);
  }

  function toggleHistory(open) {
    if (!historyPanel || !root) return;
    historyPanel.hidden = !open;
    if (open) {
      historySearch.value = historyQuery;
      loadHistoryList(historyQuery);
      if (!panel.inert) historySearch.focus();
    } else if (!panel.inert) {
      input.focus();
    }
  }

  async function loadHistoryList(query = '') {
    if (!historyList || !root) return;
    historyQuery = String(query || '').trim();
    const request = ++historyRequest;
    if (historyStatus) historyStatus.textContent = '正在读取历史记录…';
    try {
      await ensureServerSaved('');
      const res = await api('chats', { action: 'list', query: historyQuery, limit: 100 });
      const data = await res.json().catch(() => ({}));
      if (request !== historyRequest || !root) return;
      if (!res.ok || !Array.isArray(data.conversations)) {
        if (historyStatus) historyStatus.textContent = data?.error || '历史记录暂时无法读取。';
        return;
      }
      historyList.replaceChildren();
      if (historyStatus) historyStatus.textContent = data.conversations.length
        ? `共找到 ${data.conversations.length} 段（最多显示最近 100 段）` : (historyQuery ? '没有匹配的历史记录' : '还没有保存过聊天记录');
      for (const item of data.conversations) {
        const row = el('div', '', null, 'ops-assistant-history-item');
        const openBtn = button('', '打开这段历史记录', '', () => loadConversation(item.id), 'ops-assistant-history-open');
        if (item.id === activeChatId) openBtn.classList.add('active');
        openBtn.append(
          el('div', '', item.title, 'ops-assistant-history-title'),
          el('div', '', item.preview || '', 'ops-assistant-history-preview'),
          el('div', '', (item.time_note ? `时间：${item.time_note}` : formatChatTime(item.updated_at)) + ` · ${item.message_count} 条` + (item.source !== 'live' && !item.time_note ? ' · 恢复导入' : ''), 'ops-assistant-history-time'),
        );
        let armed = false;
        const delBtn = button('', '删除这段历史记录（数据库同步软删除）', '删除', async () => {
          if (!armed) {
            armed = true;
            delBtn.textContent = '确认';
            window.setTimeout?.(() => { armed = false; if (delBtn.isConnected !== false) delBtn.textContent = '删除'; }, 3000);
            return;
          }
          delBtn.disabled = true;
          try {
            const res = await api('chats', { action: 'delete', id: item.id, updated_at: Math.max(Date.now(), item.updated_at + 1) });
            if (!res.ok) throw new Error();
            if (item.id === activeChatId) startNewChat();
            await loadHistoryList(historyQuery);
          } catch {
            delBtn.disabled = false;
            delBtn.textContent = '重试';
          }
        }, 'ops-assistant-history-delete');
        row.append(openBtn, delBtn);
        historyList.appendChild(row);
      }
    } catch {
      if (request === historyRequest && historyStatus) historyStatus.textContent = '网络异常，暂时无法读取历史记录。';
    }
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
    let resetTimer = null;
    const copyLabel = '复制这条消息（保留 Markdown 格式原文）';
    const copyBtn = button('', copyLabel, '⧉', async () => {
      const ok = await writeClipboard(bubbleText.get(body) || '');
      copyBtn.textContent = ok ? '✓' : '!';
      copyBtn.title = ok ? '已复制' : '复制失败，请重试';
      copyBtn.setAttribute('aria-label', copyBtn.title);
      copyBtn.classList.toggle('copied', ok);
      if (resetTimer !== null) window.clearTimeout?.(resetTimer);
      resetTimer = window.setTimeout?.(() => {
        copyBtn.textContent = '⧉';
        copyBtn.title = copyLabel;
        copyBtn.setAttribute('aria-label', copyLabel);
        copyBtn.classList.remove('copied');
        resetTimer = null;
      }, 1600) ?? null;
    }, 'ops-assistant-copy');
    box.append(body, copyBtn);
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
    let buffer = '', answer = '', sources = null, lengthStopped = false;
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
          const choice = parsed.choices?.[0] || {};
          const chunk = choice.delta?.content || '';
          if (chunk || (choice.finish_reason === 'length' && !lengthStopped)) {
            answer += chunk;
            if (choice.finish_reason === 'length' && !lengthStopped) {
              lengthStopped = true;
              answer += lengthNotice;
              bodyEl.parentElement?.classList.add('ops-assistant-truncated');
            }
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

  function planContextMessages(history, question, maxChars = 42000) {
    const result = [];
    let total = question.content.length;
    for (let i = history.length - 1; i >= 0; i--) {
      const item = history[i];
      if (!item || typeof item.content !== 'string' || item.content.length > 20000) continue;
      if (total + item.content.length > maxChars) break;
      result.unshift({ role: item.role, content: item.content });
      total += item.content.length;
    }
    return [...result, question];
  }

  function send() {
    if (!input || !root) return;
    const text = input.value.trim();
    if (!text) return;
    const maxChars = Number(input.dataset?.maxChars || 20000);
    if (text.length > maxChars) {
      input.dataset.overLimit = 'true';
      return notice(`本次输入共 ${text.length} 字，超过单次上限 ${maxChars} 字；完整内容已保留在输入框，请分段发送或精简后再发。`);
    }
    delete input.dataset.overLimit;
    const jobMode = mode;
    const selectedModel = modelOptions.some(([id]) => id === modelSelect?.value)
      ? modelSelect.value : modelOptions[0][0];
    const userTs = nextTimestamp();
    if (!activeChatId) {
      activeChatId = newId('chat');
      chatCreatedAt = userTs;
      chatSource = 'live';
      chatTimeNote = '';
      chatTitle = deriveTitle(text);
      if (!hosted) sessionSet(activeChatStorageKey, activeChatId);
    } else if (chatTitle === '未命名对话') {
      chatTitle = deriveTitle(text);
    }
    input.value = '';
    input.style.height = 'auto';
    const userBubble = bubble('user', text);
    const assistantTs = nextTimestamp();
    queuePersist(conversationSnapshot(userTs), {
      id: newId('msg'), role: 'user', content: text, model: '', created_at: userTs, updated_at: userTs,
    });
    const assistantMessage = {
      id: newId('msg'), role: 'assistant', content: '', model: selectedModel,
      created_at: assistantTs, updated_at: assistantTs,
    };
    const pendingBubble = bubble('assistant', controller ? '排队中…' : workingText(jobMode));
    pendingQueue.push({
      text, mode: jobMode, model: selectedModel,
      userRow: userBubble.row, row: pendingBubble.row, box: pendingBubble.box, body: pendingBubble.body,
      persistConversation: conversationSnapshot(assistantTs), persistMessage: assistantMessage,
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
      const recent = isRag ? [] : messages.slice(-14);
      const response = await api(isRag ? 'rag' : 'plan', isRag
        ? { query: text, top_k: 6, stream: true, model: selectedModel, clientState }
        : { model: selectedModel, messages: planContextMessages(messages, question), clientState }, req.signal);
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
      const savedAt = nextTimestamp();
      queuePersist(
        { ...job.persistConversation, updated_at: savedAt },
        { ...job.persistMessage, content: answer, updated_at: savedAt },
      );
      messages = [...messages, question, { role: 'assistant', content: answer }].slice(-maxHistory);
      if (answer.includes(lengthNotice) && !box.querySelector('.ops-assistant-continue-btn')) {
        const continueBtn = button('', '接着上文断点继续生成', '继续生成剩余部分', () => {
          input.value = '请接着上一条回复的断点继续完整输出，不要重复已输出内容。';
          send();
          continueBtn.remove();
        }, 'ops-assistant-continue-btn');
        box.appendChild(continueBtn);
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

  window.OpsAssistant = { init: sync, renderMarkdown: renderRichText, flushHistory: flushOutbox };
  if (hosted) {
    window.addEventListener('hashchange', () => { if (login) login.href = '/login.html' + location.hash; });
    window.addEventListener('pageshow', e => { if (e.persisted) sync(); });
    window.addEventListener('pagehide', lock);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', sync, { once: true });
  else sync();
})();
