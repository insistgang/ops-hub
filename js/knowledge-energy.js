/* 日记精力投影：最近 7 天的精力／情绪／专注评分。
 *
 * 数据来源：window.__OPS_KNOWLEDGE__.energy（scripts/knowledge_source.py 的
 * parse_energy 从 01-Daily/YYYY-MM/YYYY-MM-DD.md 的「## 状态」段抽取）。
 * 边界：
 *   - 分数与推断依据都是你日记里写下的原话，这里只读呈现，不重算、不推分。
 *   - 不写入 VitaFlow 的四账户记录，也不与手动打卡合并。
 *   - 已授权的公开快照可在公开站展示，缺少数据时不补分。
 */
(() => {
  'use strict';

  const box = document.getElementById('knowledge-energy');
  if (!box) return;

  // 私有快照优先；公开站拿不到私有快照时回退到 data/public/energy.js（本人选择公开）。
  const privateEnergy = (() => {
    const data = window.__OPS_KNOWLEDGE__;
    return data && data.available === true ? data.energy : null;
  })();

  let rendered = false;
  let latestDay = null;
  const references = new Map();

  function placeInAccounts() {
    const grid = document.getElementById('energyOverview')?.nextElementSibling;
    if (grid?.classList?.contains('accounts-grid') && grid.insertAdjacentElement) {
      grid.insertAdjacentElement('afterend', box);
    }
  }

  function formatDiaryScore(metric) {
    const value = Number.isInteger(metric.score) ? String(metric.score) : metric.score.toFixed(1);
    return `${value}/${metric.scale}`;
  }

  function renderAccountReferences(day) {
    const links = [
      ['physicalScore', '精力', '日记整体精力'],
      ['emotionalScore', '情绪', '日记情绪'],
      ['focusScore', '专注', '日记专注'],
    ];
    for (const [id, metricName, label] of links) {
      const scoreEl = document.getElementById(id);
      const parent = scoreEl?.parentElement;
      if (!parent) continue;
      const metric = day?.metrics?.[metricName];
      const valid = metric && Number.isFinite(metric.score) && Number.isFinite(metric.scale) && metric.scale > 0;
      const source = scoreEl?.dataset?.source;
      const text = String(scoreEl?.textContent ?? '').trim();
      const manual = source === 'manual' || (source !== 'diary' && text !== '' && text !== '—');
      const dateLabel = day?.date ? String(day.date) : '日期未知';
      let badge = parent.querySelector?.('.trend-badge') || null;
      let reference = references.get(id);
      const ensureReference = () => {
        if (!reference) {
          reference = document.createElement('span');
          reference.className = 'diary-account-reference';
          parent.appendChild(reference);
          references.set(id, reference);
        }
        return reference;
      };
      if (manual) {
        if (badge && source === 'manual') badge.textContent = '手动记录';
        if (valid) {
          reference = ensureReference();
          reference.hidden = false;
          reference.textContent = `${label} ${formatDiaryScore(metric)} · ${dateLabel}`;
        } else if (reference) {
          reference.hidden = true;
          reference.textContent = '';
        }
      } else if (valid) {
        if (scoreEl) {
          scoreEl.textContent = formatDiaryScore(metric);
          if (scoreEl.dataset) scoreEl.dataset.source = 'diary';
        }
        if (badge) {
          badge.textContent = '日记参考 · ' + dateLabel;
          if (reference) {
            reference.hidden = true;
            reference.textContent = '';
          }
        } else {
          reference = ensureReference();
          reference.hidden = false;
          reference.textContent = `${label} ${formatDiaryScore(metric)} · ${dateLabel}`;
        }
      } else {
        if (source === 'diary' && scoreEl) {
          scoreEl.textContent = '—';
          if (scoreEl.dataset) scoreEl.dataset.source = 'none';
          if (badge) badge.textContent = '尚未记录';
        }
        if (reference) {
          reference.hidden = true;
          reference.textContent = '';
        }
      }
    }
  }

  window.addEventListener('ops:vitaflow-ready', () => {
    placeInAccounts();
    renderAccountReferences(latestDay);
  });
  window.addEventListener('ops:vitaflow-data', () => {
    placeInAccounts();
    renderAccountReferences(latestDay);
  });
  placeInAccounts();

  function render(energy) {
  const days = energy && Array.isArray(energy.days) ? energy.days.slice() : [];
  if (!days.length) {
    box.hidden = true;
    latestDay = null;
    renderAccountReferences(null);
    return;
  }

  const el = window.OpsCore?.el || ((tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  });

  const latest = days[0];
  latestDay = latest;
  renderAccountReferences(latest);
  const metrics = ['精力', '情绪', '专注'];
  const label = document.getElementById('knowledge-energy-label');
  if (label) label.textContent = '日记精力 · 最近 ' + days.length + ' 天';

  const list = document.getElementById('knowledge-energy-rows');
  if (!list) return;
  list.textContent = '';

  const ordered = days.slice().reverse(); // 左旧右新

  for (const name of metrics) {
    const current = latest.metrics ? latest.metrics[name] : null;
    const row = el('div', 'flex items-center gap-3 py-1.5');

    row.appendChild(el('span', 'w-10 shrink-0 text-xs text-zinc-400', name));

    const latestBox = el('span', 'w-16 shrink-0 text-sm font-mono tabular-nums text-white');
    latestBox.textContent = current ? current.score.toFixed(1) : '—';
    if (current && current.basis) latestBox.title = current.basis;
    row.appendChild(latestBox);

    const bars = el('div', 'flex items-end gap-1 h-6 flex-1');
    for (const day of ordered) {
      const metric = day.metrics ? day.metrics[name] : null;
      const bar = el('span', 'flex-1 rounded-sm bg-indigo-500/70');
      const ratio = metric && metric.scale ? Math.max(0.08, Math.min(1, metric.score / metric.scale)) : 0.08;
      bar.style.height = Math.round(ratio * 100) + '%';
      bar.title = day.date + ' ' + (metric ? metric.score + '/' + metric.scale : '无记录') +
        (metric && metric.basis ? '：' + metric.basis : '');
      if (!metric) bar.className = 'flex-1 rounded-sm bg-zinc-700/50';
      bars.appendChild(bar);
    }
    row.appendChild(bars);

    const basis = el('span', 'hidden xl:block shrink-0 max-w-[280px] truncate text-[11px] text-zinc-500',
      current && current.basis ? current.basis : '');
    if (current && current.basis) basis.title = current.basis;
    row.appendChild(basis);

    list.appendChild(row);
  }

  const extraBox = document.getElementById('knowledge-energy-extra');
  if (extraBox) {
    extraBox.textContent = '';
    const extras = latest.extra || {};
    const parts = [];
    if (extras['睡眠']) parts.push('睡眠 ' + extras['睡眠']);
    if (extras['运动']) parts.push('运动 ' + extras['运动']);
    extraBox.textContent = parts.join(' · ');
    extraBox.hidden = !parts.length;
  }

  const source = document.getElementById('knowledge-energy-source');
  if (source) {
    const origin = latest.file ? '来源：' + latest.file : '来源：' + (latest.date || '日记') + ' 日记（公开快照）';
    source.textContent = origin + '（日记参考，与手动账户评分独立）';
  }

  box.hidden = false;
  rendered = true;
  } // render

  const inline = privateEnergy || window.__OPS_PUBLIC_ENERGY__ || null;
  if (inline) render(inline);

  // 线上统一由 energy.json 单通道读取，使用 ETag 条件验证（no-cache）避免重复下载相同内容；
  // file:// 或离线时仅使用本机内联数据，不报错、不显示假数据。
  if (!privateEnergy && (location.protocol === 'http:' || location.protocol === 'https:')) {
    fetch('data/public/energy.json', { cache: 'no-cache' })
      .then(response => (response.ok ? response.json() : null))
      .then(fresh => { if (fresh && Array.isArray(fresh.days) && fresh.days.length) render(fresh); })
      .catch(() => { if (!rendered) box.hidden = true; });
  }
})();
