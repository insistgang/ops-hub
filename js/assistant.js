/* js/assistant.js: Embeddable collapsible chat assistant with RAG support. */
(() => {
  'use strict';

  const STORAGE_KEY = 'ops_assistant_history';
  const MAX_HISTORY = 20;

  function isLocal() {
    if (typeof window === 'undefined' || !window.location) return false;
    const protocol = window.location.protocol;
    const hostname = window.location.hostname;
    if (protocol === 'file:') return true;
    return ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  }

  function esc(value) {
    if (window.OpsCore && typeof window.OpsCore.esc === 'function') {
      return window.OpsCore.esc(value);
    }
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));
  }

  function el(tag, className, attrs = {}) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    Object.entries(attrs).forEach(([key, value]) => {
      if (key === 'text') {
        node.textContent = value;
      } else if (key === 'html') {
        node.innerHTML = value;
      } else if (key === 'ariaLabel') {
        node.setAttribute('aria-label', value);
      } else if (key.startsWith('data')) {
        node.dataset[key.slice(4).toLowerCase()] = value;
      } else {
        node.setAttribute(key, value);
      }
    });
    return node;
  }

  function getActiveTabName() {
    const active = document.querySelector('.tab-btn.active, [data-hub-nav].active, .hq-dock-item.active');
    if (active) return active.textContent?.trim() || active.dataset.hubNav || '';
    const hash = window.location.hash?.replace('#', '');
    if (hash) return hash;
    return '今日概览';
  }

  function buildSystemPrompt() {
    const today = new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });
    const tab = getActiveTabName();
    return 'You are Ops Assistant, a local helper for the user\'s personal ops-hub dashboard. Today\'s date is ' + today + '. Current active tab is ' + tab + '. Be concise, helpful, and use the user\'s data context when available.';
  }

  function loadHistory() {
    try {
      const raw = window.sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.slice(-MAX_HISTORY) : [];
    } catch (e) {
      return [];
    }
  }

  function saveHistory(messages) {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-MAX_HISTORY)));
    } catch (e) {
      // Ignore storage errors (e.g. private mode).
    }
  }

  class OpsAssistant {
    constructor() {
      this.mode = 'direct';
      this.open = false;
      this.messages = loadHistory();
      this.root = null;
      this.panel = null;
      this.messagesEl = null;
      this.inputEl = null;
      this.sendBtn = null;
      this.abortController = null;
      this.directBtn = null;
      this.ragBtn = null;
    }

    init() {
      if (!(window.OpsCore?.isLocal?.() || isLocal())) return;
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => this.mount(), { once: true });
      } else {
        this.mount();
      }
    }

    mount() {
      if (document.getElementById('ops-assistant-root')) return;

      this.root = el('div', '', { id: 'ops-assistant-root' });
      const fab = el('button', '', { id: 'ops-assistant-fab', ariaLabel: '打开 Ops Assistant', html: '<i data-lucide="message-circle"></i>' });
      fab.addEventListener('click', () => this.togglePanel(true));
      this.root.appendChild(fab);

      this.panel = el('div', '', { id: 'ops-assistant-panel' });
      this.panel.setAttribute('role', 'dialog');
      this.panel.setAttribute('aria-label', 'Ops Assistant');

      const header = el('div', '', { id: 'ops-assistant-header' });
      const title = el('div', '', { id: 'ops-assistant-title', text: 'Ops Assistant' });
      const controls = el('div', '', { id: 'ops-assistant-controls' });

      const mode = el('div', '', { id: 'ops-assistant-mode' });
      this.directBtn = el('button', 'active', { text: 'Direct' });
      this.ragBtn = el('button', '', { text: 'RAG' });
      this.directBtn.addEventListener('click', () => this.setMode('direct'));
      this.ragBtn.addEventListener('click', () => this.setMode('rag'));
      mode.appendChild(this.directBtn);
      mode.appendChild(this.ragBtn);

      const closeBtn = el('button', '', { id: 'ops-assistant-close', ariaLabel: '关闭', html: '<i data-lucide="x"></i>' });
      closeBtn.addEventListener('click', () => this.togglePanel(false));

      controls.appendChild(mode);
      controls.appendChild(closeBtn);
      header.appendChild(title);
      header.appendChild(controls);

      this.messagesEl = el('div', '', { id: 'ops-assistant-messages' });
      if (this.messages.length === 0) {
        this.messagesEl.appendChild(el('div', 'ops-assistant-empty', { text: esc('本地 Ops 助手，数据不出境。选择 Direct 直接对话，或 RAG 检索知识库后回答。') }));
      } else {
        this.messages.forEach((m) => this.appendMessageBubble(m.role, m.content, false));
      }

      const inputArea = el('div', '', { id: 'ops-assistant-input-area' });
      this.inputEl = el('textarea', '', { id: 'ops-assistant-input', placeholder: '输入消息…', rows: '1' });
      this.inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          this.send();
        }
      });
      this.inputEl.addEventListener('input', () => this.autoResizeInput());

      this.sendBtn = el('button', '', { id: 'ops-assistant-send', ariaLabel: '发送', html: '<i data-lucide="send"></i>' });
      this.sendBtn.addEventListener('click', () => this.send());

      inputArea.appendChild(this.inputEl);
      inputArea.appendChild(this.sendBtn);

      this.panel.appendChild(header);
      this.panel.appendChild(this.messagesEl);
      this.panel.appendChild(inputArea);
      this.root.appendChild(this.panel);
      document.body.appendChild(this.root);

      if (window.lucide && typeof window.lucide.createIcons === 'function') {
        window.lucide.createIcons({ attrs: { 'stroke-width': 2 } });
      }
    }

    setMode(mode) {
      this.mode = mode;
      this.directBtn.classList.toggle('active', mode === 'direct');
      this.ragBtn.classList.toggle('active', mode === 'rag');
    }

    togglePanel(show) {
      this.open = show;
      this.panel.classList.toggle('open', show);
      if (show) {
        setTimeout(() => this.inputEl?.focus(), 50);
      }
    }

    autoResizeInput() {
      if (!this.inputEl) return;
      this.inputEl.style.height = 'auto';
      const newHeight = Math.min(this.inputEl.scrollHeight, 128);
      this.inputEl.style.height = newHeight + 'px';
    }

    appendMessageBubble(role, content, save) {
      save = save !== false;
      const empty = this.messagesEl.querySelector('.ops-assistant-empty');
      if (empty) empty.remove();

      const wrapper = el('div', 'ops-assistant-message ' + role);
      const bubble = el('div', 'ops-assistant-bubble');
      const paragraphs = String(content).split('\n').filter((p) => p.trim());
      paragraphs.forEach((p) => {
        const node = el('p', '', { text: esc(p) });
        bubble.appendChild(node);
      });
      wrapper.appendChild(bubble);
      this.messagesEl.appendChild(wrapper);
      this.messagesEl.scrollTop = this.messagesEl.scrollHeight;

      if (save) {
        this.messages.push({ role: role, content: content });
        saveHistory(this.messages);
      }
    }

    appendLoading() {
      const empty = this.messagesEl.querySelector('.ops-assistant-empty');
      if (empty) empty.remove();
      const wrapper = el('div', 'ops-assistant-message assistant');
      const bubble = el('div', 'ops-assistant-bubble');
      const loading = el('div', 'ops-assistant-loading');
      for (let i = 0; i < 3; i += 1) {
        loading.appendChild(el('span', 'ops-assistant-loading-dot'));
      }
      loading.appendChild(document.createTextNode(esc('Ops Assistant 思考中…')));
      bubble.appendChild(loading);
      wrapper.appendChild(bubble);
      this.messagesEl.appendChild(wrapper);
      this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
      return wrapper;
    }

    appendError(text) {
      const wrapper = el('div', 'ops-assistant-message assistant');
      const bubble = el('div', 'ops-assistant-bubble');
      const p = el('p', 'ops-assistant-error', { text: esc(text) });
      bubble.appendChild(p);
      wrapper.appendChild(bubble);
      this.messagesEl.appendChild(wrapper);
      this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
    }

    setSending(sending) {
      this.sendBtn.disabled = sending;
      this.inputEl.disabled = sending;
      if (!sending) {
        this.inputEl.focus();
      }
    }

    async send() {
      const text = this.inputEl.value.trim();
      if (!text || this.sendBtn.disabled) return;

      this.appendMessageBubble('user', text);
      this.inputEl.value = '';
      this.autoResizeInput();
      this.setSending(true);

      try {
        if (this.mode === 'direct') {
          await this.sendDirect(text);
        } else {
          await this.sendRag(text);
        }
      } catch (error) {
        this.appendError('请求失败: ' + (error.message || error));
      } finally {
        this.setSending(false);
      }
    }

    async sendDirect(text) {
      const loading = this.appendLoading();
      const history = [
        { role: 'system', content: buildSystemPrompt() },
        ...this.messages.slice(-MAX_HISTORY).map((m) => ({ role: m.role, content: m.content })),
      ];

      this.abortController = new AbortController();
      const response = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Ops-Workbench': '1' },
        body: JSON.stringify({ messages: history, model: 'gpt-4o-mini', stream: true }),
        signal: this.abortController.signal,
      });

      if (!response.ok) {
        loading.remove();
        throw new Error('服务器错误 ' + response.status);
      }

      loading.remove();
      const wrapper = el('div', 'ops-assistant-message assistant');
      const bubble = el('div', 'ops-assistant-bubble');
      const p = el('p', '', { text: '' });
      bubble.appendChild(p);
      wrapper.appendChild(bubble);
      this.messagesEl.appendChild(wrapper);

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let answer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data: ')) continue;
          const data = trimmed.slice(6);
          if (data === '[DONE]') continue;
          try {
            const parsed = JSON.parse(data);
            const delta = parsed.choices?.[0]?.delta?.content || '';
            if (delta) {
              answer += delta;
              p.textContent = answer;
              this.messagesEl.scrollTop = this.messagesEl.scrollHeight;
            }
          } catch (e) {
            // Ignore malformed SSE chunks.
          }
        }
      }

      this.messages.push({ role: 'assistant', content: answer });
      saveHistory(this.messages);
    }

    async sendRag(text) {
      const loading = this.appendLoading();
      this.abortController = new AbortController();

      const response = await fetch('/api/assistant/rag', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Ops-Workbench': '1' },
        body: JSON.stringify({ query: text, top_k: 5, model: 'gpt-4o-mini' }),
        signal: this.abortController.signal,
      });

      loading.remove();
      if (!response.ok) {
        throw new Error('服务器错误 ' + response.status);
      }

      const data = await response.json();
      const answer = data.answer || '未获得回答。';
      const sources = Array.isArray(data.sources) ? data.sources : [];

      this.appendMessageBubble('assistant', answer);
      if (sources.length > 0 && this.messagesEl.lastElementChild) {
        const bubble = this.messagesEl.lastElementChild.querySelector('.ops-assistant-bubble');
        if (bubble) {
          const sourcesEl = el('div', 'ops-assistant-sources');
          sourcesEl.appendChild(el('div', 'ops-assistant-sources-title', { text: esc('参考来源') }));
          sources.forEach((source) => {
            const label = source.source || '未知';
            const score = (source.score || 0).toFixed(2);
            const chip = el('span', 'ops-assistant-source-chip', {
              html: esc(label) + ' <span class="score">' + score + '</span>',
            });
            sourcesEl.appendChild(chip);
          });
          bubble.appendChild(sourcesEl);
        }
      }
    }
  }

  const instance = new OpsAssistant();
  window.OpsAssistant = { init: () => instance.init() };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => instance.init(), { once: true });
  } else {
    instance.init();
  }
})();
