/* Local ops serve is independent. The hosted assistant never reads local snapshots or stored chats. */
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
  function button(id, title, text, action) {
    const node = el('button', id, text);
    node.type = 'button';
    node.title = title;
    node.setAttribute('aria-label', title);
    node.addEventListener('click', action);
    return node;
  }
  function restore() {
    if (hosted) return [];
    try {
      const history = JSON.parse(window.sessionStorage.getItem(historyKey) || '[]');
      return history.filter(m => ['user', 'assistant'].includes(m?.role) && typeof m.content === 'string').slice(-maxHistory);
    } catch { return []; }
  }
  function directPayload(history) {
    const tab = document.getElementById('hub-where')?.textContent?.trim() || '今日概览';
    const day = window.OpsCore?.calendarDay?.() || '';
    const prompt = '你是 OPS 助手。北京时间日期：' + day + '。当前工作区：' + tab +
      '。直接对话没有自动读取工作区内容，不要假设知道用户的记录。';
    const recent = [];
    let remaining = 14500; // Respect both UTF-8 byte and content limits, retaining newest complete messages.
    for (const m of history.slice(-maxHistory).reverse()) {
      if (m.content.length > 8000 || m.content.length > remaining) break;
      remaining -= m.content.length;
      recent.unshift(m);
    }
    return { stream: true, messages: [{ role: 'system', content: prompt }, ...recent] };
  }

  let root, login, panel, input, sendBtn, direct, rag, modelSelect, messagesEl, fab, empty;
  let messages = [], controller, mode = 'direct', revision = 0;
  function lock() {
    revision++;
    controller?.abort();
    controller = null;
    messages = [];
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
    rag.disabled = !state.indexReady;
    rag.title = state.indexReady ? '查询公开快照' : '公开索引尚未构建';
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
    (open ? input : fab).focus();
  }
  function setMode(next) {
    mode = next;
    for (const [node, active] of [[direct, next === 'direct'], [rag, next === 'rag']]) {
      node.classList.toggle('active', active);
      node.setAttribute('aria-pressed', String(active));
    }
    input.maxLength = next === 'rag' ? 4000 : 8000;
    input.placeholder = mode === 'direct' ? '输入消息…' : '向工作台资料提问…';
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
    panel.addEventListener('keydown', event => { if (event.key === 'Escape') toggle(false); });
    const header = el('div', 'header');
    const controls = el('div', 'controls');
    modelSelect = el('select', 'model');
    modelSelect.title = '选择模型';
    modelSelect.setAttribute('aria-label', '选择模型');
    for (const [id, label] of modelOptions) {
      const opt = el('option', '', label);
      opt.value = id;
      modelSelect.appendChild(opt);
    }
    modelSelect.value = modelOptions[0][0];
    controls.appendChild(modelSelect);
    const modes = el('div', 'mode');
    direct = button('', '直接对话', '对话', () => setMode('direct'));
    rag = button('', '检索资料', '检索', () => setMode('rag'));
    modes.append(direct, rag);
    controls.appendChild(modes);
    if (hosted) controls.appendChild(button('logout', '退出助手登录', '退出', logout));
    controls.appendChild(button('close', '收起助手', '×', () => toggle(false)));
    header.append(el('strong', 'title', 'OPS 助手'), controls);
    messagesEl = el('div', 'messages');
    messagesEl.setAttribute('role', 'log');
    const hint = hosted ? (state.keyReady ? '检索只使用脱敏公开快照。' : '模型服务尚未配置。')
      : '检索使用你在本机建立的索引。';
    empty = el('div', '', hint + '消息和检索命中的片段会发送给 OpenAI。', 'ops-assistant-empty');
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
    sendBtn = button('send', '发送', '↑', send);
    const area = el('div', 'input-area');
    area.append(input, sendBtn);
    panel.append(header, messagesEl, area);
    root.append(fab, panel);
    document.body.appendChild(root);
    setMode('direct');
  }
  function bubble(role, text) {
    empty?.remove();
    const row = el('div', '', null, 'ops-assistant-message ' + role);
    const box = el('div', '', null, 'ops-assistant-bubble');
    box.appendChild(el('p', '', text));
    row.appendChild(box);
    messagesEl.appendChild(row);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    return box;
  }
  function notice(text) {
    bubble('assistant', text).classList.add('ops-assistant-error');
  }
  function showSources(box, sources) {
    if (!Array.isArray(sources) || !sources.length) return;
    const group = el('details', '', null, 'ops-assistant-sources');
    group.appendChild(el('summary', '', '参考片段 · ' + sources.length));
    sources.forEach((s, i) => group.appendChild(el('p', '', '[' + (i + 1) + '] ' + s.text)));
    box.appendChild(group);
  }
  async function readStream(response, box) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '', answer = '';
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
          if (data === '[DONE]') return answer;
          answer += JSON.parse(data).choices?.[0]?.delta?.content || '';
          box.firstChild.textContent = answer;
          messagesEl.scrollTop = messagesEl.scrollHeight;
        }
      }
    } finally { reader.cancel().catch(() => {}); }
  }
  async function send() {
    const text = input.value.trim();
    if (!text || controller || !root) return;
    if (text.length > input.maxLength) return notice('问题太长，请缩短后再试。');
    const req = new AbortController();
    controller = req;
    sendBtn.disabled = input.disabled = true;
    input.value = '';
    input.style.height = 'auto';
    bubble('user', text);
    const question = { role: 'user', content: text };
    const box = bubble('assistant', '正在思考…');
    const search = mode === 'rag';
    const selectedModel = modelOptions.some(([id]) => id === modelSelect?.value)
      ? modelSelect.value : modelOptions[0][0];
    try {
      const response = await api(search ? 'rag' : 'chat', search ? { query: text, top_k: 5, model: selectedModel }
        : { ...directPayload([...messages, question]), model: selectedModel }, req.signal);
      if (req.signal.aborted) return;
      if (hosted && response.status === 401) return lock();
      if (!response.ok) {
        const fallback = response.status === 429 ? '请求次数已达上限，请稍后重试。' : '助手暂不可用，请检查配置。';
        const info = hosted ? await response.json().catch(() => ({})) : {};
        throw new Error(info.error || fallback);
      }
      let answer;
      if (search) {
        const data = await response.json();
        answer = data.answer;
        box.firstChild.textContent = answer;
        showSources(box, data.sources);
      } else answer = await readStream(response, box);
      if (req.signal.aborted) return;
      if (!answer) throw new Error('未获得回答。');
      messages = [...messages, question, { role: 'assistant', content: answer }].slice(-maxHistory);
      if (!hosted) {
        try { window.sessionStorage.setItem(historyKey, JSON.stringify(messages)); } catch { /* memory only */ }
      }
    } catch (error) {
      if (!req.signal.aborted) {
        box.classList.add('ops-assistant-error');
        box.textContent = '请求失败：' + error.message;
      }
    } finally {
      if (controller === req) {
        controller = null;
        sendBtn.disabled = input.disabled = false;
        if (!panel.inert) input.focus();
      }
    }
  }
  window.OpsAssistant = { init: sync };
  if (hosted) {
    window.addEventListener('hashchange', () => { if (login) login.href = '/login.html' + location.hash; });
    window.addEventListener('pageshow', e => { if (e.persisted) sync(); });
    window.addEventListener('pagehide', lock);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', sync, { once: true });
  else sync();
})();
