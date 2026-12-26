/* 行动工作台只读投影渲染（25 分钟行动建议 + 项目真实状态 + 今日时间线 + 微信摘要）。
 *
 * 数据来源：window.__OPS_KNOWLEDGE__.workbench，仅存在于本机私有快照 data/private/knowledge.js；
 * 公开脱敏产物不含该字段，线上自然隐藏整块。
 * 设计边界：
 *   - 单向只读：不提供任何写入入口，也不改写知识库或复盘。
 *   - 缺数据即隐藏：workbench 缺失时整张卡片保持 hidden。
 */
(() => {
  'use strict';

  const card = document.getElementById('workbench-card');
  if (!card) return;

  const byId = id => document.getElementById(id);
  const element = window.OpsCore?.el || ((tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  });

  function setText(id, text) {
    const node = byId(id);
    if (node) node.textContent = text || '';
    return node;
  }

  function show(id, visible) {
    const node = byId(id);
    if (node) node.hidden = !visible;
    return node;
  }

  function renderList(id, items, emptyHide) {
    const node = byId(id);
    if (!node) return;
    node.replaceChildren?.();
    while (node.firstChild) node.removeChild(node.firstChild);
    const list = Array.isArray(items) ? items : [];
    for (const item of list) {
      const li = element('li', '', String(item || ''));
      if (li) node.appendChild(li);
    }
    if (emptyHide) node.hidden = list.length === 0;
  }

  function renderProject(project) {
    const wrap = show('workbench-project', Boolean(project && (project.state === 'ready' || project.milestone)));
    if (!wrap) return;
    setText('workbench-project-title', [
      project.title || '',
      project.phase ? '阶段 ' + project.phase : '',
      project.modified ? '记录日期 ' + project.modified : '',
    ].filter(Boolean).join(' · '));
    const milestoneNode = byId('workbench-project-milestone');
    if (milestoneNode) {
      milestoneNode.textContent = project.milestone || '未解析到活动里程碑';
      milestoneNode.hidden = !project.milestone;
    }
    renderList('workbench-project-blockers', project.blockers || [], true);
    const nextNode = byId('workbench-project-next');
    if (nextNode) {
      nextNode.textContent = project.next_action ? '下一检查点：' + project.next_action : '';
      nextNode.hidden = !project.next_action;
    }
  }

  function renderTimeline(timeline) {
    const entries = Array.isArray(timeline?.entries) ? timeline.entries : [];
    const wrap = show('workbench-timeline-wrap', entries.length > 0);
    if (!wrap) return;
    renderList('workbench-timeline', entries.map(item => `${item.time || ''} ${item.text || ''}`.trim()), true);
  }

  function renderWechat(wechat) {
    const facts = Array.isArray(wechat?.daily_facts) ? wechat.daily_facts : [];
    const actions = Array.isArray(wechat?.current_actions) ? wechat.current_actions : [];
    const lines = [...facts, ...actions];
    const wrap = show('workbench-wechat-wrap', Boolean(wechat && lines.length > 0));
    if (!wrap) return;
    setText(
      'workbench-wechat-meta',
      wechat.is_current
        ? '覆盖至 ' + (wechat.covered_through || '—')
        : '摘要实际只覆盖到 ' + (wechat.covered_through || '未记录') + '，未计入今天',
    );
    renderList('workbench-wechat-list', lines, true);
  }

  function renderAll(data) {
    const workbench = data && typeof data === 'object' ? data.workbench : null;
    if (!workbench || typeof workbench !== 'object') {
      card.hidden = true;
      return;
    }
    setText('workbench-date', workbench.date || '—');

    const next = workbench.next_action || {};
    setText('workbench-action', next.action || '暂无可执行建议');
    setText(
      'workbench-source',
      next.action
        ? `25 分钟 · 来源：${next.source_label || '未标注'}${next.source_path ? '（' + next.source_path + '）' : ''}`
        : '',
    );
    renderList(
      'workbench-alternatives',
      (next.alternatives || []).map(item => `${item.source_label}：${item.action}`),
      true,
    );

    renderProject(workbench.project_status);
    renderTimeline(workbench.timeline);
    renderWechat(workbench.wechat);

    const warnings = Array.isArray(workbench.warnings) ? workbench.warnings : [];
    const warnNode = setText('workbench-warning', warnings.join('；'));
    if (warnNode) warnNode.hidden = warnings.length === 0;

    card.hidden = false;
  }

  function boot() {
    renderAll(window.__OPS_KNOWLEDGE__);
    window.addEventListener?.('ops:knowledge-updated', event => {
      renderAll(event?.detail || window.__OPS_KNOWLEDGE__);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
