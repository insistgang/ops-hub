/* No analytics, third-party scripts or persistent credential storage on this page. */
(() => {
  'use strict';
  const field = document.getElementById('login-password');
  const submit = document.getElementById('login-submit');
  const status = document.getElementById('login-status');
  const headers = { 'X-Ops-Workbench': '1' };
  const hash = /^#[a-z0-9/_-]{1,80}$/i.test(location.hash) ? location.hash : '#today';
  const resume = () => location.replace('/?assistant=open' + hash);
  const busy = (value) => { field.disabled = submit.disabled = value; };
  const session = async () => {
    const r = await fetch('/api/assistant/session', { headers, cache: 'no-store', credentials: 'same-origin' });
    if (!r.ok) throw new Error();
    return r.json();
  };
  if (location.origin !== 'https://ops.insistgang.top' || window.self !== window.top) {
    status.textContent = '请从 OPS 主站打开登录页。';
    return;
  }
  session().then(state => {
    if (state.authenticated === true) return resume();
    if (state.configured !== true) {
      status.textContent = '助手尚未启用，请先在服务器完成设置。';
      return;
    }
    busy(false);
    status.textContent = '';
    field.focus();
  }).catch(() => { status.textContent = '暂时无法连接助手，请稍后刷新。'; });

  document.getElementById('login-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled || !field.value) return;
    busy(true);
    status.textContent = '正在登录…';
    try {
      const response = await fetch('/api/assistant/login', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: field.value }),
      });
      if (response.ok && (await session()).authenticated === true) return resume();
      status.textContent = response.status === 401 ? '密码不正确，请重试。'
        : response.status === 429 ? '尝试次数过多，请稍后再试。'
          : '登录未成功，请检查浏览器是否允许本站 Cookie。';
    } catch {
      status.textContent = '暂时无法连接助手，请稍后重试。';
    } finally {
      field.value = '';
      busy(false);
      field.focus();
    }
  });
})();
