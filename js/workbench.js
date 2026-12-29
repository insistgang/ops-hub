/* Workbench shell. Legacy tab controllers still own their data and lifecycle. */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const kit = window.OpsHubData;
  const overview = window.OpsOverview;
  const tools = window.OpsTools;
  const esc = window.OpsCore.esc;
  const icon = (name) => `<i data-lucide="${name}" aria-hidden="true"></i>`;
  const icons = () => window.safeCreateIcons?.();
  const mobile = () => window.matchMedia('(max-width:760px)').matches;
  const sectionNames = { english: '六级英语', news: 'AI 资讯', knowledge: 'AI 技术知识库' };
  const links = {
    finance: 'https://finance.insistgang.top/',
    english: 'https://insistgang.top/liuji/#/daily',
    quota: 'https://insistgang.top/ai-quota-monitor/',
    knowledge: 'https://insistgang.top/ai-knowledge-base/',
    ops: 'https://github.com/insistgang/ops-hub',
  };
  const aliases = {
    finance: '账本 对账 支出',
    knowledge: 'AI 知识库 技术',
    news: '新闻 资讯 雷达',
    english: '六级 英语 背词 CET6',
    quota: 'AI 额度 用量 订阅',
    ops: '个人工作台 工作总台',
  };
  const menu = [
    ['today', '今日概览', 'layout-dashboard'],
    ['plans', '我的安排', 'list-checks'],
    ['directory', '工具目录', 'layout-grid'],
    ['reader', '六级英语', 'graduation-cap'],
    ['quota', 'AI 额度', 'gauge'],
    ['finance', '个人财务', 'wallet-minimal'],
    ['runtime', '运行日历', 'activity'],
    ['projects', '项目动态', 'layers'],
    ['career', '求职投递', 'briefcase-business'],
    ['vitaflow', '日程与状态', 'calendar-days'],
    ['memory', '习惯与秩序', 'circle-check'],
    ['weight', '体重管理', 'chart-no-axes-column'],
    ['compute', '设备与算力', 'monitor'],
  ];
  const title = (key) => menu.find((row) => row[0] === key)?.[1] || '今天';
  const moduleIcons = {
    finance: 'wallet-minimal',
    knowledge: 'book-marked',
    news: 'newspaper',
    english: 'graduation-cap',
    quota: 'chart-no-axes-column',
    ops: 'activity',
  };
  const publicProjects = [
    ['ops-hub', 'OPS 总台', '查看今日重点、常用工具和需要处理的提醒。'],
    ['ai-knowledge-base', 'AI 技术知识库', '核对收录、待审情况，按来源查找技术文章。'],
    ['liuji', '六级英语', '练习每日单词，查看图解、释义与双语例句。'],
    ['ai-quota-monitor', 'AI 额度监控', '检查可用额度、预警和最近的采集记录。'],
    ['finance', '个人财务', '查看收支和历史复盘，打开已发布的财务看板。'],
    ['ai-news-radar', 'AI 资讯', '在工作台浏览技术动态，或打开独立的 AI 日报。'],
    ['career', '求职助手', '跟进投递进度，查看公开求职页。'],
    ['portfolio', '作品集', '浏览作品、项目经历与竞赛成果。'],
    ['ui-atlas', 'UI 风格图鉴', '浏览界面风格、对比色板，查找设计指南与开源资源。'],
    ['model-probe', '模型探测', '输入 Base URL 与 API Key，查看该端点下可用的模型。'],
    ['yds', '无障碍通行', '查看公开的视频分析大屏和竞赛成果。'],
    ['attention-trainer', '专注力训练', '练习记忆、注意力和反应速度。'],
    ['video-speech-search', '视频内容检索', '按内容搜索视频，定位对应画面。'],
    ['community-parking-system', '社区停车管理', '体验车位申请、审核与排队流程。'],
    ['aegis', '神盾 AEGIS', '查看 AI 应用安全检测和审计演示。'],
    ['multi-agent-security-analysis', '多智能体安全分析', '查看多个智能体如何共同分析告警。'],
    ['word_to_pic', '低空经济数据可视化', '用交互图表浏览低空经济数据。'],
    ['RAG-Lab', 'RAG-Lab', '在本机解析文档、检索原文，也可选择用 AI 回答问题。'],
    ['文字打码项目', '文字打码项目', '在本机检测图片中的签名，或按指定区域打码。'],
    ['xcx', '语文学习小程序', '面向体育生的语文学习与练习。'],
  ].map(([slug, label, description]) => ({ slug, label, description }));
  const later = new Set();
  let sourceTab = 'all';
  let draftDay = '';
  let sourceOrigin = null;
  let libraryFilter = '我的工具',
    libraryQuery = '';
  const nameFor = (p) =>
    p.label ||
    sectionNames[tools.entry(p).dest] ||
    {
      'ops-hub': 'OPS 总台',
      'Career-Copilot': '求职助手',
      'ui-style-atlas': 'UI 风格图鉴',
      'model-probe': '模型探测',
      'ai-quota-monitor': 'AI 额度监控',
      finance: '个人财务',
      Leo_Portfolio_作品集系统: '作品集',
      'attention-trainer': '专注力训练',
      'food-safety-chongming': '食安崇明',
      'multi-agent-security-analysis': '多智能体安全分析',
      'parking-management': '社区停车管理',
      secruity_game: '神盾 AEGIS',
      'video-speech-search': '视频内容检索',
      word_to_pic: '低空经济可视化',
      xcx: '语文学习小程序',
      yds: '无障碍通行',
      portfolio: '作品集',
      'community-parking-system': '社区停车管理',
      aegis: '神盾 AEGIS',
    }[p.slug] ||
    (/简历/.test(p.description)
      ? '求职助手'
      : /行动工作台/.test(p.description)
        ? '行动规划'
        : /检索.*实验/.test(p.description)
          ? '检索实验'
          : p.slug);
  let data = {},
    route = 'today',
    readerSection = 'english',
    active = null,
    finance = {},
    status = window.__OPS_STATUS__,
    snapshot,
    pendingRoute;
  let busy = false,
    loaded = false,
    lastLoad = 0,
    checked = new Set(),
    dialogAction = null;
  let dayView;
  let requestedLesson = '';
  let financeSection = 'overview';
  const financeViews = new Set(['overview', 'spend', 'assets', 'review']);
  const dialog = () => $('hub-modal');
  const btn = (act, label, secondary = false) =>
    `<button type="button" class="hub-btn${secondary ? ' is-secondary' : ''}" data-hub-action="${act}">${esc(label)}</button>`;
  const ext = (href, label) =>
    `<a class="hub-btn is-secondary" target="_blank" rel="noopener noreferrer" href="${esc(href)}">${esc(label)}${icon('arrow-up-right')}</a>`;
  const time = (iso) => kit.shanghai(iso).slice(11, 16) || '未取得';
  const date = (iso) => (kit.dates(iso) ? `${+iso.slice(5, 7)} 月 ${+iso.slice(8)} 日` : '未取得');
  const item = (label, detail, style = '') =>
    `<div class="hub-fact ${style}"><strong>${esc(label)}</strong><p>${esc(detail)}</p></div>`;
  const section = (label, html, count = '') =>
    html
      ? `<section class="hub-group"><div class="hub-group-head"><h3>${esc(label)}</h3>${count !== '' ? `<span>${count}</span>` : ''}</div>${html}</section>`
      : '';
  function row(s, attention) {
    const key = s.id;
    let label = s.name,
      copy = s.summary;
    if (key === 'finance') {
      if (data.finance?.missingCount > 0) label = `核对 ${data.finance.missingCount} 笔未同步的支出`;
      else if (s.asOf && s.asOf < snapshot.today) label = '查看账本更新情况';
      if (s.asOf) copy = '账本截至 ' + date(s.asOf);
      if (s.locked) copy = '账本需要授权，金额已隐藏';
    } else if (key === 'knowledge') {
      if (data.knowledge?.pending > 0 && data.knowledge?.origin !== 'local') label = '查看待审的技术文章';
      else if (data.knowledge?.origin === 'local') label = '核对知识库云端状态';
      if (data.knowledge?.origin === 'local') copy = '仅取得本机副本，云端待核实';
    } else if (key === 'english' && data.english?.words?.length) {
      label = `练习${s.asOf === snapshot.today ? '今天的' : ''} ${data.english.words.length} 个单词`;
      copy = `六级英语，${date(s.asOf)}词表`;
    } else if (key === 'news' && data.news?.items?.length) {
      label = `浏览 ${data.news.items.length} 条 AI 资讯`;
      copy =
        [...new Set(data.news.items.map((v) => v.category).filter(Boolean))].slice(0, 4).join('、') ||
        date(s.asOf);
    } else if (key === 'quota') {
      label = data.quota?.warningCount > 0 ? '核对账号额度' : 'AI 额度快照';
      if (data.quota?.times?.length && !data.quota.publicOnly)
        copy += `，今天采集 ${data.quota.times.length} 次`;
    }
    if (key === 'news' && s.restricted && data.knowledge?.publicReading?.length) {
      label = '浏览公开技术动态';
      copy = '来自 AI 技术知识库';
    }
    if (s.asOf && s.asOf < snapshot.today && !['finance', 'english'].includes(key))
      copy += '，截至 ' + date(s.asOf);
    const meta =
      s.locked ? '需要授权' : s.status === 'error' ? '读取异常' : attention ? '待核对' : s.waitingUntil ? s.waitingUntil + ' 计划' : s.updatedAt ? time(s.updatedAt) : '';
    return `<button class="hub-task ${key}" data-hub-select="${key}" type="button" aria-pressed="${key === active}">
      <span class="hub-glyph">${icon(moduleIcons[key])}</span><span class="hub-task-text"><strong>${esc(label)}</strong><small>${esc(copy)}</small></span>
      <span class="hub-meta ${attention ? 'is-alert' : ''}">${esc(meta)}</span>${icon('chevron-right')}</button>`;
  }
  function facts(a, b, c, d) {
    return `<div class="hub-pair"><div><small>${esc(a)}</small><b>${esc(b)}</b></div><div><small>${esc(c)}</small><b>${esc(d)}</b></div></div>`;
  }
  function renderDetail(s) {
    const k = s.id,
      v = data[k] || {};
    let heading = s.name,
      summary = s.description,
      body = '',
      actions = '',
      minor = '';
    if (k === 'finance') {
      const count = v.missingCount;
      heading = count > 0 ? `账本有 ${count} 笔差异` : s.asOf ? '账本更新至 ' + date(s.asOf) : '查看账本状态';
      summary =
        count > 0
          ? '请核对本地记录和已发布账本的差异。'
          : v.error || (v.checkedAt ? '未发现明确漏记的支出。' : '查看已经发布的收支明细。');
      body = facts('最近读取', time(s.updatedAt), '账本更新至', date(s.asOf));
      if (count > 0)
        body +=
          '<h4>哪些记录需要核对？</h4>' +
          v.days.map((r) => item(`${date(r.date)}　${r.count} 笔`, r.reason, 'is-alert')).join('');
      if (v.pendingDates?.length)
        body += item(
          '需要人工判断的日期',
          `共 ${v.pendingDates.length} 天未能完整核对，可能包含上面的日期。`
        );
      if (!v.checkedAt)
        body += item(
          '数据范围',
          data.mode === 'local'
            ? '本次未取得本机差异，请检查日记与账本连接。'
            : '公开页只显示已发布的账本日期。逐笔核对仅在本机工作台提供。'
        );
      actions =
        (count > 0 || v.pendingDates?.length ? btn('diff', '查看差异') : '') +
        btn('finance', '打开财务总览', !!count) +
        '<button type="button" class="hub-btn is-secondary" data-day-action="spend">逐笔流水</button>' +
        '<button type="button" class="hub-btn is-secondary" data-finance-view="assets">资产与应收</button>' +
        '<button type="button" class="hub-btn is-secondary" data-finance-view="review">历史复盘</button>';
      if (s.locked) {
        heading = '账本需要授权';
        summary = '打开财务站完成授权后，可回到这里重新读取。';
        body = '';
        actions = ext(links.finance, '前往财务站') + btn('finance', '查看财务工作区', true);
      }
      minor = '只读检查，任何操作都不会改动账本。';
    } else if (k === 'knowledge') {
      heading =
        v.origin === 'local'
          ? '正在显示本机副本'
          : Number.isInteger(v.added)
            ? `收录了 ${v.added} 篇技术文章`
            : 'AI 技术知识库';
      summary = v.error || s.description;
      body = facts(
        v.origin === 'local' ? '本机数据' : '云端数据',
        date(s.asOf),
        '待审记录',
        Number.isInteger(v.pending) ? v.pending + ' 条' : '未取得'
      );
      if (v.localDate && v.origin === 'cloud' && v.localDate < s.asOf) {
        summary = v.pending > 0 ? '待审内容尚未计入已收录文章。' : '以下为已经发布的云端记录。';
        body += item(
          '本机副本落后',
          '本机更新至 ' + date(v.localDate) + '，这里优先显示云端内容。',
          'is-alert'
        );
      }
      if (v.history?.some((x) => Number.isInteger(x.count))) {
        const peak = Math.max(...v.history.map((x) => x.count || 0), 1);
        body +=
          '<h4>近七日收录</h4><div class="hub-bars">' +
          v.history
            .map(
              (x) =>
                `<div><b>${Number.isInteger(x.count) ? x.count : '—'}</b><i style="height:${Math.max(0, Math.round((x.count * 65) / peak))}px"></i><small>${esc(x.date.slice(-2))} 日</small></div>`
            )
            .join('') +
          '</div>';
      }
      actions =
        btn('knowledge', '查看收录文章') +
        (v.pending > 0 && v.origin !== 'local'
          ? ext(
              'https://github.com/insistgang/ai-knowledge-base/tree/main/knowledge/pending_review',
              '待审记录'
            )
          : ext(
              'https://github.com/insistgang/ai-knowledge-base/actions/workflows/daily-collect.yml',
              '采集记录'
            ));
    } else if (k === 'news') {
      const publicReading = v.private && data.knowledge?.publicReading?.length;
      const articles = publicReading ? data.knowledge.publicReading : v.items || [];
      heading = publicReading
        ? '公开技术动态'
        : articles.length
          ? `${articles.length} 条 AI 资讯`
          : 'AI 资讯归档';
      summary = v.private
        ? '私人日报仅在本机显示。公开内容来自 AI 技术知识库。'
        : v.error || '从今天的资讯中挑选值得细读的内容。';
      body = articles
        .slice(0, 3)
        .map((a) => item(a.category || '资讯', a.title))
        .join('');
      actions = articles.length ? btn('news', '浏览资讯') : btn('knowledge', '打开技术知识库');
    } else if (k === 'english') {
      const progress = window.OpsReader?.getProgress?.(data);
      const selected = v.lessons?.find((item) => item.date === progress?.date) || v;
      const word = selected.words?.[progress?.index || 0];
      heading = word ? `${date(selected.date)} · 已学 ${progress?.learned || 0} / ${selected.words.length}` : '六级英语';
      summary = v.error || s.description;
      if (word)
        body = `<div class="hub-word"><strong>${esc(word.word)}</strong><small>${esc(word.phonetic)}</small><p>${esc(word.definition_cn)}</p></div>`;
      actions = (word ? btn('english', '继续学习') : '') + ext(links.english, '六级原站');
    } else if (k === 'quota') {
      heading = s.summary;
      summary = v.error || s.description;
      body = facts('快照时间', time(s.updatedAt), '快照日期', date(s.asOf));
      if (Number.isInteger(v.accountCount))
        body += item('监控范围', `共 ${v.accountCount} 个来源，${v.warningCount ?? '未知'} 个需要留意。`);
      if (v.times?.length > 1)
        body += item('今天的采集记录', `已采集 ${v.times.length} 次，最近一次在 ${v.times.at(-1)}。`);
      const average = overview.balance(v);
      if (average) body += item(average.label, average.value + '% · ' + average.note);
      if (!v.publicOnly && v.warningCount > 0)
        body += item('提醒范围', '用量达到 80%、来源异常、快照失效或缺少可用余量均会提醒。', 'is-alert');
      actions = btn('quota', '查看额度详情') + ext(links.quota, '独立看板') + overview.quotaLinks();
    } else {
      heading = '工作总台';
      summary = s.description;
      body = facts('最近采集', date(s.asOf), '采集时间', time(s.updatedAt));
      actions = btn('plans', '查看我的安排') + btn('runtime', '查看运行日历', true);
    }
    if (s.waitingUntil) summary = `今天计划在 ${s.waitingUntil} 更新，当前显示昨天的记录。`;
    if (s.status === 'error') actions += btn('refresh', '重试读取', true);
    if (['warning', 'error'].includes(s.status) || (k === 'knowledge' && v.pending > 0))
      actions += btn('later', later.has(k) ? '移回待办' : '稍后处理', true);
    const illustration =
      k === 'finance'
        ? `<svg class="hub-illustration" viewBox="0 0 150 135" fill="none" aria-hidden="true">
      <g transform="rotate(12 92 60)"><rect x="50" y="9" width="78" height="99" rx="10" fill="#647ee0"/><path d="M65 24h29m-29 9h49" stroke="#dae1ff" stroke-width="3" stroke-linecap="round"/></g>
      <g transform="rotate(-9 64 78)"><rect x="20" y="31" width="83" height="96" rx="10" fill="#4059b6" opacity=".14"/><rect x="18" y="26" width="83" height="96" rx="10" fill="#fff" stroke="#bbcaf0"/><path d="M31 42h32" stroke="#526bc3" stroke-width="5" stroke-linecap="round"/><path d="M31 52h57" stroke="#dde6ff" stroke-width="2"/><path d="M47 67h37m-37 17h27m-27 17h35" stroke="#b8c8ee" stroke-width="4" stroke-linecap="round"/><g fill="#df9258"><circle cx="33" cy="67" r="3.2"/><circle cx="33" cy="84" r="3.2"/><circle cx="33" cy="101" r="3.2"/></g></g>
      <circle cx="116" cy="95" r="20" fill="${s.status === 'ok' ? '#def5ea' : '#ffedd8'}" stroke="#fff" stroke-width="4"/><path d="${s.status === 'ok' ? 'M108 95l6 6 10-12' : 'M116 86v11m0 6v.2'}" stroke="${s.status === 'ok' ? '#17805f' : '#aa551d'}" stroke-width="4" stroke-linecap="round"/></svg>`
        : '';
    $('hub-inspector').innerHTML = `<div class="hub-feature ${illustration ? 'with-art' : ''}">
      <div>${icon(moduleIcons[k])}${esc(s.name)}</div><h3>${esc(heading)}</h3><p>${esc(summary)}</p>${illustration}</div>
      <div class="hub-detail">${body}<div class="hub-actions">${actions}</div>${minor ? `<small class="hub-note">${icon('lock-keyhole')}${esc(minor)}</small>` : ''}</div>`;
  }

  function renderHome() {
    if (!loaded) return;
    snapshot = kit.services(data, status, finance);
    const groups = overview.sourceGroups(snapshot, data, later);
    const todo = groups.attention;
    if (sourceTab !== 'all' && !groups[sourceTab].length) sourceTab = 'all';
    const visible = sourceTab === 'all' ? Object.values(groups).flat() : groups[sourceTab];
    if (!visible.some(row => row.id === active)) active = visible[0]?.id;
    const alerts = $('home-alerts');
    alerts.disabled = false;
    alerts.querySelector('span').textContent = todo.length ? '需留意 ' + todo.length : '来源动态';
    alerts.classList.toggle('has-alerts', todo.length > 0);
    for (const button of $('source-tabs').querySelectorAll('button')) {
      const key = button.dataset.sourceTab;
      const count = key === 'all' ? snapshot.services.length : groups[key].length;
      const label = {all:'全部', attention:'需留意', later:'稍后'}[key];
      button.textContent = label + ' ' + count;
      button.disabled = !count;
      button.setAttribute('aria-pressed', String(key === sourceTab));
    }
    const hubDate = new Date(snapshot.now);
    $('hub-date').textContent = new Intl.DateTimeFormat('zh-CN', {
      month: 'long',
      day: 'numeric',
      weekday: 'long',
      timeZone: 'Asia/Shanghai',
    }).format(hubDate);
    $('hub-date').dateTime = snapshot.today;
    dayView?.refresh();
    $('hq-mode').textContent = data.mode === 'local' ? '本机' : '公开版';
    $('hq-pulse').innerHTML = overview.pulse(snapshot);
    $('hq-pulse').setAttribute('aria-label', '今天的运行记录，打开全天日历');
    renderShortcuts();
    syncFocusButton();
    const badge = $('hub-badge');
    badge.hidden = !todo.length;
    badge.textContent = todo.length;
    badge.setAttribute('aria-label', `${todo.length} 条来源提醒`);
    const cards = (key, label, att = false) => {
      if (sourceTab !== 'all' && sourceTab !== key) return '';
      const items = groups[key];
      return section(label, items.map(service => row(service, att)).join(''), items.length);
    };
    $('hub-agenda').innerHTML =
      cards('attention','需要留意',true) +
      cards('later','稍后处理') +
      cards('fresh','今日更新') +
      cards('waiting','等待计划更新') +
      cards('other','其他来源') +
      `<div class="hub-secondary"><button data-hub-action="ideas">${icon('lightbulb')}记下新想法</button><button data-hub-nav="directory">工具目录${icon('chevron-right')}</button></div>`;
    const current = visible.find(service => service.id === active);
    if (current) renderDetail(current);
    else $('hub-inspector').replaceChildren();
    icons();
  }

  function syncFocusButton() {
    const open = !$('home-compose').hidden;
    const btn = $('home-add');
    const summary = window.OpsFocus?.getSummary();
    const full = !summary?.available || summary.items.length >= 3;
    btn.setAttribute('aria-expanded', String(open));
    btn.innerHTML = open ? icon('x') + '收起输入' :
      full ? icon('list-checks') + '管理重点' : icon('plus') + '添加重点';
    $('home-capacity').textContent = summary?.available ? summary.items.length + ' / 3' : '暂不可用';
  }
  function foldFocus(clear = false) {
    $('home-compose').hidden = true;
    $('home-focus-note').textContent = '';
    if (clear) {
      $('home-focus-text').value = '';
      draftDay = '';
    }
    syncFocusButton();
  }
  function quickFocus() {
    if (!$('home-compose').hidden) { foldFocus(); icons(); return; }
    const state = window.OpsFocus?.getSummary();
    if (!state?.available || state.items.length >= 3) return handleAction('focus');
    if (!draftDay || !$('home-focus-text').value.trim()) draftDay = state.day;
    $('home-compose').hidden = false;
    syncFocusButton();
    icons();
    $('home-focus-text').focus();
  }
  function showSourceTab(tab, scroll) {
    if (!loaded || !['all','attention','later'].includes(tab)) return;
    sourceTab = tab;
    active = null;
    back();
    renderHome();
    if (scroll) {
      $('source-head').scrollIntoView({block:'start'});
      $('source-tabs').querySelector('[aria-pressed="true"]').focus({preventScroll:true});
    }
  }

  function navButton(id, label, i, extra = '') {
    const sub = id === 'news' || id === 'knowledge' || id === 'english';
    const key = sub ? 'reader' : id;
    return `<button type="button" data-hub-nav="${key}" ${sub ? 'data-hub-part="' + id + '"' : ''}>${icon(i)}<span>${esc(label)}</span>${extra}</button>`;
  }
  function menuHTML() {
    const row = (id) => menu.find((x) => x[0] === id);
    const group = (label, ids) =>
      `<div class="hub-menu-title">${label}</div>` +
      ids
        .map((id) => {
          if (sectionNames[id]) return navButton(id, sectionNames[id], moduleIcons[id]);
          const item = row(id);
          return navButton(
            ...item,
            id === 'today'
              ? '<small id="hub-badge" hidden></small>'
              : id === 'directory'
                ? '<small id="hub-total"></small>'
                : ''
          );
        })
        .join('');
    return (
      group('工作台', ['today', 'plans', 'runtime', 'directory']) +
      group('常用工具', ['english', 'news', 'knowledge', 'finance', 'quota']) +
      group('更多工作区', ['projects', 'career', 'vitaflow', 'memory', 'weight', 'compute']) +
      '<button type="button" data-hub-action="ideas">' +
      icon('lightbulb') +
      '<span>想法收集</span></button>'
    );
  }
  function dockHTML() {
    return [
      ['today', '总台', 'layout-dashboard'],
      ['reader', '阅读', 'book-open'],
      ['plans', '安排', 'list-checks'],
      ['runtime', '运行', 'activity'],
      ['directory', '工具', 'layout-grid'],
    ]
      .map((r) => navButton(...r))
      .join('');
  }
  function navState(id) {
    document.querySelectorAll('#hub-main-nav [data-hub-nav],#hq-dock [data-hub-nav]').forEach((b) => {
      const selected = (b.dataset.hubNav === id || (id === 'projects' && b.closest('#hq-dock') && b.dataset.hubNav === 'directory')) &&
        (!b.dataset.hubPart || b.dataset.hubPart === readerSection);
      if (selected) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    const current = id === 'reader' ? sectionNames[readerSection] : title(id);
    $('hub-where').textContent = current;
    document.title = current + ' · OPS Hub';
  }
  function routeHistory(hash) {
    if (location.hash === hash) return;
    try {
      history.pushState(null, '', hash);
    } catch {
      /* Local file without history support. */
    }
  }
  function launch(key) {
    if (Object.hasOwn(sectionNames, key)) go('reader', key);
    else if (key === 'ops') go('today');
    else go(key);
  }
  function catalogue() {
    const target = $('tab-directory');
    if (!target) return;
    const current = document.activeElement;
    if (!target.querySelector('#hq-library-search')) {
      target.innerHTML = `<div class="hq-page-head"><div><h2>工具目录</h2><p id="hq-lib-caption"></p></div>
       <button class="hq-primary" data-hub-nav="projects">${icon('radar')}查看项目动态</button></div>
       <div class="hq-library-tools"><label>${icon('search')}<input id="hq-library-search" type="search" autocomplete="off" placeholder="按项目名称或用途搜索" aria-label="查找项目"></label>
       <div id="hq-library-tabs" role="group" aria-label="按类别筛选"></div></div>
       <section id="hq-library-results" aria-live="polite"></section>`;
      $('hq-library-search').value = libraryQuery;
      $('hq-library-search').addEventListener('input', (e) => {
        libraryQuery = e.target.value;
        catalogue();
      });
    }
    const all = projectRows();
    const personal = all.filter((p) => !p.extra);
    const webCount = personal.filter((p) => p.site).length;
    const tags = ['我的工具', '工作区', webCount === personal.length ? '独立应用' : '网站'];
    if (personal.some((p) => p.repository)) tags.push('公开源码');
    if (personal.some((p) => !p.site && !p.dest)) tags.push('仅本机');
    if (all.some((p) => p.extra)) tags.push('其他项目');
    if (!tags.includes(libraryFilter)) libraryFilter = tags[0];
    const query = libraryQuery.trim();
    const matches = all.filter((p) => projectMatches(p, query));
    function inCategory(p, filter) {
      if (filter === '其他项目') return p.extra;
      if (p.extra) return false;
      if (filter === '工作区') return p.dest;
      if (filter === '公开源码') return Boolean(p.repository);
      if (filter === '网站') return p.site;
      if (filter === '独立应用') return p.site && !p.dest;
      if (filter === '仅本机') return !p.site && !p.dest;
      return true;
    }
    const filtered = matches.filter((p) => inCategory(p, libraryFilter));
    $('hq-library-tabs').innerHTML = tags.map((t) => {
      const count = matches.filter((p) => inCategory(p, t)).length;
      return `<button data-hub-filter="${t}" aria-pressed="${t === libraryFilter}">${t} ${count}</button>`;
    }).join('');
    const caption = `共 ${personal.length} 个工具，${webCount} 个有网站入口，${personal.length - webCount} 个仅限本机使用。`;
    $('hq-lib-caption').textContent = caption +
      (query || libraryFilter !== tags[0] ? ` 当前显示 ${filtered.length} 个。` : '');
    const preferred = overview.readShortcuts();
    function rank(p) {
      const chosen = preferred.indexOf(p.dest || p.id);
      return chosen >= 0 ? chosen : p.dest ? preferred.length : preferred.length + 1;
    }
    filtered.sort((a, b) => rank(a) - rank(b));
    $('hq-library-results').innerHTML = filtered.length
      ? `<div class="hq-library-list">${filtered.map(projectCard).join('')}</div>`
      : '<div class="hq-empty">没有匹配的工具。<button data-hub-action="clear-directory">清除筛选</button></div>';
    if (current?.dataset.hubFilter)
      $('hq-library-tabs').querySelector('[aria-pressed=true]')?.focus({ preventScroll: true });
    icons();
  }
  function closeNav() {
    document.body.classList.remove('hub-menu-open');
    $('hub-menu').setAttribute('aria-expanded', 'false');
    if (
      document.activeElement &&
      $('hub-sidebar').contains(document.activeElement) &&
      window.innerWidth <= 980
    )
      $('hub-menu').focus({ preventScroll: true });
  }
  function dismiss() {
    if (dialog().open) dialog().close();
    dialogAction = null;
  }
  function modal(label, html) {
    if (label !== '核对账本差异') dialogAction = null;
    $('hub-modal-title').textContent = label;
    $('hub-modal-body').innerHTML = html;
    if (!dialog().open) dialog().showModal();
    dialog().scrollTop = 0;
    icons();
  }
  function showDiff() {
    const f = data.finance || {};
    dialogAction = 'diff';
    const rows = (f.days || [])
      .map((r) => {
        const id = r.date + '-' + r.count;
        return `<label class="hub-check"><input type="checkbox" data-hub-check="${esc(id)}" ${checked.has(id) ? 'checked' : ''}>
        <span><b>${esc(date(r.date))}　${r.count} 笔</b><small>${esc(r.reason)}</small></span></label>`;
      })
      .join('');
    modal(
      '核对账本差异',
      `<p>按日期核对已识别的差异。勾选只在当前页面有效，不会写入或发布账目。</p>${rows}
      ${f.pendingDates?.length ? item('未能完整核对', f.pendingDates.map(date).join('、') + '。金额不明、格式不完整或有歧义的记录留待确认。') : ''}
      <div class="hub-actions">${btn('finance', '查看财务总览')}${btn('dismiss', '返回', 'is-secondary')}</div>`
    );
  }
  function projects() {
    return data.projects?.length ? data.projects : publicProjects;
  }
  function projectRows() {
    return projects().map((p) => {
      const entry = tools.entry(p);
      const glyph = moduleIcons[entry.dest] || {
        career: 'briefcase-business', portfolio: 'panels-top-left', 'ui-atlas': 'palette', 'model-probe': 'radar', 'attention-trainer': 'target',
        'video-speech-search': 'video', 'community-parking-system': 'car', aegis: 'shield-check',
        'multi-agent-security-analysis': 'network', word_to_pic: 'chart-column', xcx: 'book-open',
        yds: 'accessibility', 'RAG-Lab': 'library',
      }[entry.id] || 'folder-open';
      return { ...p, ...entry, label: nameFor(p), glyph };
    });
  }
  function projectMatches(p, query) {
    return tools.matches([p.label, p.id, p.slug, p.description, aliases[p.dest], p.repository ? 'GitHub 开源 公开源码' : '', !p.site && !p.dest ? '仅本机 本地' : '', p.site, p.repository], query);
  }
  function projectLink(url, label, title, glyph = 'arrow-up-right') {
    return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(title)}">${label}${icon(glyph)}</a>`;
  }
  function projectCard(p) {
    const direct = p.dest && p.dest !== 'ops';
    const primary = p.dest
      ? `<button data-hub-launch="${p.dest}">${direct ? '进入工作区' : '返回总台'}${icon('chevron-right')}</button>`
      : !p.site ? `<button data-project-key="${esc(p.slug)}">查看说明${icon('chevron-right')}</button>` : '';
    const siteLabel = p.id === 'career' ? '求职页' : p.id === 'yds' ? '打开大屏' : '打开网站';
    const site = p.site ? projectLink(p.site, siteLabel, '打开' + p.label + '网站') : '';
    const repo = p.repository ? projectLink(p.repository, '仓库', '查看' + p.label + '的公开仓库', 'code-xml') : '';
    const type = p.extra ? '其他项目' : p.site ? (p.dest ? '工作区 · 网站' : '网站') : '仅本机';
    return `<article class="hq-project hq-${esc(p.dest)}">
      <div><span class="hq-mark">${p.dest === 'ops' ? '<img src="favicon.svg" width="38" height="38" alt="">' : icon(p.glyph)}</span>
      <div><h4>${esc(p.label)}</h4><small>${type}</small></div></div>
      <p>${esc(p.description)}</p><footer>${primary}${site}${repo}</footer></article>`;
  }
  function toolActivity() {
    const target = $('hub-tool-activity');
    if (!target) return;
    const rows = projectRows().filter((p) => !p.extra);
    const byDate = tools.activity(rows);
    const dated = new Set(byDate);
    const ordered = [...byDate, ...rows.filter((p) => !dated.has(p))];
    target.innerHTML = ordered.map((p) => {
      const service = snapshot?.services.find((s) => s.id === p.dest);
      const detail = service ? (service.waitingUntil ? '计划 ' + service.waitingUntil + ' 更新' :
        service.restricted ? overview.describe(p.dest, snapshot, data) : service.summary) : p.description;
      const dateInfo = dated.has(p)
        ? `<span class="tool-revision">本机提交 <time>${esc(p.updatedDay)}</time> <code>${esc(p.revision)}</code></span>`
        : service?.asOf ? `<span class="tool-revision">数据截至 ${esc(service.asOf)}</span>` : '';
      const action = p.dest
        ? `<button data-hub-launch="${p.dest}">${p.dest === 'ops' ? '返回总台' : '进入工作区'}${icon('chevron-right')}</button>`
        : p.site ? projectLink(p.site, '打开网站', '打开' + p.label + '网站')
        : `<button data-project-key="${esc(p.slug)}">查看说明${icon('chevron-right')}</button>`;
      return `<article class="tool-activity-row hq-${esc(p.dest)}" data-keywords="${esc([p.slug,p.id,aliases[p.dest]].join(' '))}">
        <span class="hq-mark">${icon(p.glyph)}</span><div><h4>${esc(p.label)}</h4><p>${esc(detail)}</p></div>${dateInfo}${action}</article>`;
    }).join('');
    icons();
  }
  function searchRows(value) {
    const query = value.normalize('NFKC').toLocaleLowerCase().trim();
    const shortcuts = [
      ...menu,
      ['news', 'AI 资讯', 'newspaper'],
      ['knowledge', 'AI 技术知识库', 'book-marked'],
    ].filter(([key, t]) => tools.matches([t, aliases[key]], query));
    const rows = projectRows().filter((p) => (!p.extra || query) && projectMatches(p, query));
    const quotaResults = query ? overview.quotaLinks(query,tools.matches) : '';
    const jump = shortcuts
      .map(
        ([id, label, i]) =>
          `<button class="hub-result" data-hub-launch="${id}">${icon(i)}<span>${label}</span>${icon('chevron-right')}</button>`
      )
      .join('');
    const records = rows
      .map(
        (p) =>
          `<button class="hub-result" data-project-key="${esc(p.slug)}">${icon('folder-open')}<span><strong>${esc(nameFor(p))}</strong><small>${esc(p.slug)}　${esc(p.description)}</small></span>${icon('chevron-right')}</button>`
      )
      .join('');
    $('hub-results').innerHTML =
      section('额度看板', quotaResults) + section('工作区', jump) + section('项目', records, rows.length) || '<p>没有匹配的功能或项目。</p>';
    icons();
  }
  function search() {
    modal(
      '搜索项目与功能',
      `<input type="search" id="hub-query" placeholder="按名称、用途或目录搜索" aria-label="按名称、用途或目录搜索" autocomplete="off">
      <div id="hub-results"></div>`
    );
    searchRows('');
    $('hub-query').addEventListener('input', (e) => searchRows(e.target.value));
    $('hub-query').focus();
  }
  function openProject(slug) {
    const p = projectRows().find((row) => row.slug === slug);
    if (!p) return;
    if (p.dest) return launch(p.dest);
    modal(p.label, `<p>${esc(p.description)}</p>
      ${!p.site && !p.dest && !p.extra ? '<p>请在 Mac 上打开「个人工具」中的同名文件夹，按项目说明运行。在线版仅提供介绍。</p>' : ''}
      ${data.mode === 'local' ? item('本机目录', p.slug) : ''}
      <div class="hub-actions">
      ${p.site ? ext(p.site, '打开网站') : ''}
      ${p.repository ? ext(p.repository, '查看公开仓库') : ''}
      ${btn('directory', '返回工具目录', true)}</div>`);
  }
  function appearance() {
    const themes = [
      ['classic', '经典'],
      ['paper', '纸感'],
      ['forest', '森林'],
      ['ocean', '海蓝'],
    ];
    const style = window.OpsAppearance?.getStyle();
    const quiet = window.OpsMotion?.isQuiet();
    const reduced = window.OpsMotion?.reduced();
    modal(
      '界面与数据',
      `<h3>工作台风格</h3><div class="hub-actions">${themes.map(([k, v]) => btn('style-' + k, v, k !== style)).join('')}</div>
      <div class="hub-rule"></div><h3>界面动效</h3>
      <div class="hub-actions" role="group" aria-label="界面动效">
        <button type="button" class="hub-btn${quiet ? ' is-secondary' : ''}" data-hub-action="motion-auto" aria-pressed="${!quiet}">跟随系统</button>
        <button type="button" class="hub-btn${quiet ? '' : ' is-secondary'}" data-hub-action="motion-off" aria-pressed="${!!quiet}">关闭动效</button>
      </div>
      <p id="motion-note" role="status">${quiet ? '已关闭工作台动效。' : reduced ? '系统已开启减少动态效果。' : '首页圆环随实际进度更新，切换工作区时轻柔过渡。'}</p>
      <div class="hub-rule"></div><p>${esc($('hub-mode').textContent)}。重新读取会检查已有记录，不会运行采集、补账或发布。</p>
      <div class="hub-actions">${btn('refresh', '重新读取')}${ext(links.ops, '查看项目源码')}</div>`
    );
  }
  function select(id, openMobile = true) {
    if (![...$('hub-agenda').querySelectorAll('[data-hub-select]')].some(node => node.dataset.hubSelect === id)) sourceTab = 'all';
    active = id;
    renderHome();
    if (mobile() && openMobile) {
      sourceOrigin = {id, top:window.scrollY};
      $('hub-home').classList.add('hub-drill');
      $('hub-back').hidden = false;
      window.scrollTo(0, 0);
      $('hub-back').focus({ preventScroll: true });
    }
  }
  function back(restore = false) {
    $('hub-home').classList.remove('hub-drill');
    $('hub-back').hidden = true;
    if (restore && sourceOrigin && route === 'today') {
      window.scrollTo(0, sourceOrigin.top);
      const button = [...$('hub-agenda').querySelectorAll('[data-hub-select]')]
        .find(node => node.dataset.hubSelect === sourceOrigin.id);
      button?.focus({preventScroll:true});
    }
    sourceOrigin = null;
  }
  function jump(id) {
    if (Object.hasOwn(sectionNames, id)) go('reader', id);
    else if (id === 'ops') go('plans');
    else if (id === 'quota') go('quota');
    else if (id === 'finance') {
      go('today');
      select(id);
    }
  }
  function drawWorkspace(freshSection) {
    if (route === 'projects') return toolActivity();
    if (route === 'directory') {
      catalogue();
      return;
    }
    if (route === 'quota') {
      if (snapshot) {
        overview.quota($('tab-quota'), snapshot, data);
        icons();
      } else $('tab-quota').textContent = '正在读取额度记录…';
      return;
    }
    if (!loaded) {
      if (route === 'runtime' || route === 'reader') $('tab-' + route).textContent = '正在读取最新内容…';
      return;
    }
    if (route === 'reader') {
      const reader = $('tab-reader');
      const wanted = requestedLesson;
      requestedLesson = '';
      const resume = window.OpsReader.getProgress(data)?.date;
      if (!wanted || wanted === resume || !window.OpsReader.selectLesson(reader, data, wanted)) {
        window.OpsReader.render(reader, data, freshSection || readerSection);
        if (wanted && wanted !== resume) $('day-feedback').textContent = '这期词表暂不可用，已打开最近一次学习记录。';
      }
    }
    if (route === 'runtime')
      window.OpsRuntime.render($('tab-runtime'), kit.services(data, status, finance), jump);
  }
  function routeChanged(id, record = true) {
    const changed = route !== id;
    route = id;
    if (route !== 'today' && !$('home-compose').hidden) foldFocus();
    closeNav();
    back();
    document.body.classList.toggle('hub-plan', route === 'plans');
    document.body.dataset.hubRoute = route;
    navState(id);
    const hash = '#' + route + (route === 'reader' ? '/' + readerSection + (requestedLesson ? '/' + requestedLesson : '') :
      route === 'finance' && financeSection !== 'overview' ? '/' + financeSection : '');
    if (route === 'finance') window.OpsFinanceNative?.activate(financeSection);
    dayView.reset();
    if (route !== 'today' || !loaded) dayView.refresh();
    if (record) routeHistory(hash);
    if (route === 'today') {
      renderHome();
      refreshDiary();
    }
    drawWorkspace(route === 'reader' ? readerSection : undefined);
    if (changed) window.OpsMotion?.enter(id);
    window.scrollTo(0, 0);
  }
  function go(id, section, record = true) {
    if (!menu.some((r) => r[0] === id)) id = 'today';
    if (id === 'reader') readerSection = Object.hasOwn(sectionNames, section) ? section : 'english';
    else requestedLesson = '';
    if (id === 'finance') financeSection = financeViews.has(section) ? section : 'overview';
    dismiss();
    closeNav();
    pendingRoute = { id, record };
    document.querySelector('[data-ops-tab][data-tab="tab-' + (id === 'plans' ? 'today' : id) + '"]')?.click();
    pendingRoute = null;
  }
  function followHash() {
    const [id, part, edition] = location.hash.slice(1).split('/');
    requestedLesson = id === 'reader' && part === 'english' ? kit.dates(edition) : '';
    go(id, part, false);
  }
  function refreshFinance() {
    try {
      const f = window.OpsFinanceNative?.getSummary?.();
      if (f)
        finance = {
          status: f.status,
          asOf: f.asOf,
          checkedAt: f.status === 'ready' ? new Date().toISOString() : null,
        };
    } catch {
      finance = { status: 'error' };
    }
    if (finance.status === 'locked') {
      delete data.finance;
      checked.clear();
      if (dialogAction === 'diff') dismiss();
    }
    if (route === 'today' && loaded) renderHome();
    else dayView?.refresh();
    if (route === 'projects' && loaded) {
      snapshot = kit.services(data, status, finance);
      toolActivity();
    }
    if (route === 'runtime' && loaded) drawWorkspace();
  }
  // Keep the small diary snapshot current without reloading all workspaces.
  let diaryBusy = false;
  let diaryKey = '';
  let diaryCache = null;
  async function refreshDiary() {
    const card = $('diary-progress');
    if (!card || !window.OpsDiaryProgress || diaryBusy || document.hidden) return;
    diaryBusy = true;
    try {
      diaryCache = await kit.diaryProgress();
    } catch {
      // Keep a dated snapshot during a temporary outage, never relabel it as today.
    } finally {
      diaryBusy = false;
    }
    const today = kit.shanghai(new Date()).slice(0, 10);
    const key = today + JSON.stringify(diaryCache);
    if (diaryKey === key) return;
    const expanded = card.querySelector('details.diary-progress__previous[open]') !== null;
    window.OpsDiaryProgress.render(card, diaryCache, today);
    const previous = card.querySelector('details.diary-progress__previous');
    if (expanded && previous && diaryKey.startsWith(today)) previous.open = true;
    diaryKey = key;
  }
  async function update(force = false) {
    if (busy) return;
    busy = true;
    refreshDiary();
    const refresh = $('hub-refresh');
    refresh.disabled = true;
    refresh.setAttribute('aria-busy', 'true');
    $('hub-observed').textContent = '正在读取各项来源…';
    if (force) {
      $('sync-refresh-btn')?.click();
      window.OpsFinanceNative?.refresh?.();
    }
    try {
      const incoming = await kit.load(force);
      if (incoming.finance?.checkedAt !== data.finance?.checkedAt) {
        checked.clear();
        if (dialogAction === 'diff') dismiss();
      }
      data = incoming;
      lastLoad = Date.now();
      loaded = true;
      $('hub-mode').textContent = data.mode === 'local' ? '本机工作台' : '公开工作台';
      $('hub-total').textContent = projectRows().filter((p) => !p.extra).length;
      $('hub-observed').textContent = '读取于 ' + time(lastLoad) + '　北京时间';
      $('hub-notice').hidden = !data.localUnavailable;
      $('hub-notice').textContent = data.localUnavailable
        ? '本机数据服务暂不可用，当前显示公开内容。请用 ops serve 启动工作台。'
        : '';
      renderHome();
      drawWorkspace();
    } catch (error) {
      $('hub-notice').hidden = false;
      $('hub-notice').textContent = '工作台读取失败。请重试，或从左侧进入原有工作区。';
      $('hub-observed').textContent = '最近读取未完成';
      console.error('Workbench refresh failed', error?.name);
    } finally {
      busy = false;
      refresh.disabled = false;
      refresh.removeAttribute('aria-busy');
    }
  }

  function renderShortcuts() {
    $('hq-shortcuts').innerHTML = overview.shortcuts(snapshot, data, overview.readShortcuts());
  }
  function editShortcuts() {
    let draft = overview.readShortcuts();
    const slot = (id, i) => `<label><span>${i + 1}</span><select aria-label="第 ${i + 1} 个常用工具">
      ${overview.options.map(([key, name]) =>
        `<option value="${key}"${key === id ? ' selected' : ''}>${name}</option>`).join('')}</select></label>`;
    modal('自定义常用工具', `<p>从左到右选择首页的 6 个入口。选择已在首页的工具会交换位置。</p>
      <div class="hub-shortcut-picker">${draft.map(slot).join('')}</div>
      <p class="hub-picker-status" role="status">仅保存在当前浏览器和站点。</p>
      <div class="hub-actions"><button class="hub-btn" type="button" id="hub-picker-save">保存</button>
      <button class="hub-btn is-secondary" type="button" id="hub-picker-reset">恢复默认</button>${btn('dismiss', '取消', true)}</div>`);
    const selects = [...dialog().querySelectorAll('.hub-shortcut-picker select')];
    const message = dialog().querySelector('.hub-picker-status');
    const show = () => selects.forEach((s, i) => { s.value = draft[i]; });
    selects.forEach((s, i) => s.addEventListener('change', () => {
      const from = draft.indexOf(s.value);
      draft = overview.swap(draft, i, s.value);
      show();
      message.textContent = from < 0 ? '保存后生效。' : `已交换第 ${i + 1} 和第 ${from + 1} 个入口，保存后生效。`;
    }));
    $('hub-picker-reset').onclick = () => {
      draft = overview.defaults.slice();
      show();
      message.textContent = '已选回默认入口，保存后生效。';
    };
    $('hub-picker-save').onclick = () => {
      if (!overview.saveShortcuts(draft)) {
        message.textContent = '未能保存。请允许本站使用浏览器存储后重试。';
        return;
      }
      renderShortcuts();
      icons();
      dismiss();
    };
  }
  function handleAction(action) {
    if (action === 'home-add') return quickFocus();
    if (action === 'cancel-focus') {
      foldFocus(true);
      icons();
      $('home-add').focus();
      return;
    }
    if (action === 'home-alerts') return showSourceTab('attention', true);
    if (action === 'edit-shortcuts') return editShortcuts();
    if (action === 'focus') {
      go('plans');
      if (!$('focus-input')?.disabled) $('focus-input').focus({ preventScroll: true });
    } else if (action === 'clear-directory') {
      libraryQuery = '';
      libraryFilter = '我的工具';
      $('hq-library-search').value = '';
      catalogue();
    } else if (action === 'dismiss') dismiss();
    else if (action === 'back') back(true);
    else if (action === 'search') {
      closeNav();
      search();
    } else if (action === 'diff') showDiff();
    else if (action === 'ideas') {
      closeNav();
      window.OpsVitaFlow?.open('creativeSpace');
    } else if (action === 'appearance') appearance();
    else if (action === 'motion-auto' || action === 'motion-off') {
      const saved = window.OpsMotion?.setQuiet(action === 'motion-off');
      appearance();
      dialog().querySelector('[data-hub-action="' + action + '"]')?.focus({ preventScroll: true });
      if (!saved) $('motion-note').textContent = '偏好仅对当前页面生效，请检查浏览器存储权限。';
    }
    else if (action.startsWith('style-')) {
      window.OpsAppearance.setStyle(action.slice(6));
      appearance();
    } else if (action === 'refresh') {
      dismiss();
      update(true);
    } else if (action === 'later') {
      const previous = active;
      if (later.has(previous)) later.delete(previous);
      else later.add(previous);
      active = null;
      const drilled = $('hub-home').classList.contains('hub-drill');
      back();
      renderHome();
      if (drilled) $('source-head').scrollIntoView({block:'start'});
    } else if (sectionNames[action]) go('reader', action);
    else if (menu.some((r) => r[0] === action)) go(action);
  }
  function initPlans() {
    const fold = (node, label, info, expanded = false) => {
      if (!node) return;
      const box = document.createElement('details');
      box.className = 'hq-fold';
      const summary = document.createElement('summary');
      summary.innerHTML = `<b>${esc(label)}</b><small></small>${icon('chevron-down')}`;
      const show = () => {
        box.hidden = node.hidden;
        summary.querySelector('small').textContent = info();
      };
      box.appendChild(summary);
      node.before(box);
      box.append(node);
      box.open = expanded;
      show();
      new MutationObserver(show).observe(node, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['hidden'],
      });
      return box;
    };
    const carry = $('carryover-list');
    fold(carry.closest('.focus-previous'), '昨日未完成', () =>
      carry.children.length ? carry.children.length + ' 件' : '暂无'
    );
    const plan = $('knowledge-card');
    const dated = () => $('knowledge-date').textContent.slice(0, 10);
    const panel = fold(plan, '个人计划', () =>
      dated() === kit.shanghai(new Date()).slice(0, 10) ? '今天' : dated() ? '最近一份 ' + dated() : ''
    );
    if (panel && dated() === kit.shanghai(new Date()).slice(0, 10)) panel.open = true;
    const nodes = $('hard-nodes-card');
    fold(nodes, '重要日期与截止事项', () => $('hard-nodes-count').textContent);
    const side = $('hub-plans').querySelector('.today-side');
    const more = document.createElement('details');
    more.className = 'hq-fold hq-life';
    more.innerHTML = `<summary><b>生活记录与快捷入口</b><small>体重、财务等</small>${icon('chevron-down')}</summary>`;
    const children = [...side.querySelectorAll(':scope > .today-card')].slice(1);
    side.appendChild(more);
    more.append(...children);
  }
  function init() {
    if (!kit || !$('hub-shell') || !window.OpsReader || !window.OpsRuntime) {
      const note = $('ops-boot-text');
      if (note) note.textContent = '页面脚本未完整加载，请刷新重试（⌘⇧R 强制刷新）。';
      return;
    }
    dayView = window.OpsDay.create({
      go, getData: () => data, getRoute: () => route, getSection: () => readerSection,
      now: () => kit.shanghai(new Date()).slice(0, 10), icons, esc, showDiff,
      showFinance: (part) => go('finance', part),
      openLesson: (edition) => { requestedLesson = edition; go('reader', 'english'); },
    });
    $('hub-main-nav').innerHTML = menuHTML();
    $('hq-dock').innerHTML = dockHTML();
    renderShortcuts();
    const extra = document.createElement('details');
    extra.className = 'hq-metrics';
    extra.innerHTML = '<summary>考试、求职和设备概况</summary>';
    extra.append($('data-load-notice'), $('ops-metrics'));
    $('hub-plans').append(extra);
    initPlans();
    $('hub-date').textContent = new Intl.DateTimeFormat('zh-CN', {
      month: 'long',
      day: 'numeric',
      weekday: 'long',
      timeZone: 'Asia/Shanghai',
    }).format(new Date());
    $('hub-shell').hidden = false;
    $('hub-home').hidden = false;
    document.body.classList.add('hub-on');
    $('hub-mode').textContent = kit.local(location) ? '本机工作台' : '公开工作台';
    $('hub-agenda').innerHTML = '<p class="hub-wait">正在读取财务、知识库和学习记录…</p>';
    $('hub-inspector').innerHTML =
      '<div class="hub-detail"><h3>我的安排</h3><p>整理今天的 3 件重点，或接着处理昨天的任务。</p><div class="hub-actions">' +
      btn('plans', '查看安排') +
      '</div></div>';
    const toggle = $('theme-toggle');
    if (toggle) {
      toggle.classList.add('hub-icon-btn');
      document.querySelector('.hub-tools').appendChild(toggle);
    }
    syncFocusButton();
    $('home-compose').addEventListener('submit', (event) => {
      event.preventDefault();
      const input = $('home-focus-text');
      const result = window.OpsFocus.add(draftDay, input.value);
      if (!result.ok) {
        draftDay = window.OpsFocus.getSummary().day;
        $('home-focus-note').textContent = result.message;
        input.focus();
      } else {
        foldFocus(true);
        $('home-add').focus({preventScroll:true});
      }
      dayView.refresh();
    });
    $('hub-close-menu').addEventListener('click', closeNav);
    $('hub-shade').addEventListener('click', closeNav);
    $('hub-menu').addEventListener('click', () => {
      document.body.classList.add('hub-menu-open');
      $('hub-menu').setAttribute('aria-expanded', 'true');
      $('hub-close-menu').focus();
    });
    document.querySelectorAll('[data-ops-tab][data-tab]').forEach((tab) =>
      tab.addEventListener('click', () => {
        routeChanged(pendingRoute?.id || tab.dataset.tab.slice(4), pendingRoute?.record !== false);
      })
    );
    document.addEventListener('click', (e) => {
      const target = e.target.closest('button');
      if (!target) return;
      const d = target.dataset;
      if (dayView.handle(target)) return;
      if (d.financeView && financeViews.has(d.financeView)) { go('finance', d.financeView); return; }
      if (d.financeTab && route === 'finance' && financeViews.has(d.financeTab)) {
        financeSection = d.financeTab;
        routeHistory('#finance/' + financeSection);
      }
      if (d.sourceTab) showSourceTab(d.sourceTab, false);
      else if (d.hubPart) go('reader', d.hubPart);
      else if (d.hubLaunch) launch(d.hubLaunch);
      else if (d.hubFilter) {
        libraryFilter = d.hubFilter;
        catalogue();
      } else if (d.hubNav) go(d.hubNav, d.hubNav === 'reader' ? readerSection : undefined);
      else if (d.hubAction) handleAction(d.hubAction);
      else if (d.hubSelect) select(d.hubSelect);
      else if (d.projectKey !== undefined) openProject(d.projectKey);
    });
    window.addEventListener('storage', (event) => {
      if (event.key === null || event.key?.startsWith('vitaflow_') ||
          event.key?.startsWith('ops_focus_') || event.key === 'ops_hub_reader_v1') dayView.refresh();
      if (event.key === overview.setting || event.key === null) {
        renderShortcuts();
        if (route === 'directory') catalogue();
        icons();
      }
    });
    window.addEventListener('ops-reader-section-change', (event) => {
      const part = event.detail?.section;
      if (route !== 'reader' || !Object.hasOwn(sectionNames, part) || part === readerSection) return;
      readerSection = part;
      dayView.refresh();
      navState('reader');
      routeHistory('#reader/' + part);
    });
    dialog().addEventListener('change', (e) => {
      const id = e.target.dataset.hubCheck;
      if (!id) return;
      if (e.target.checked) checked.add(id);
      else checked.delete(id);
    });
    dialog().addEventListener('close', () => {
      // A new dialog can already be open when the browser dispatches the old close event.
      if (!dialog().open) {
        dialogAction = null;
        $('hub-modal-body').replaceChildren();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (dialog().open && $('hub-query')) {
        const rows = [...document.querySelectorAll('#hub-results .hub-result')];
        const index = rows.indexOf(document.activeElement);
        if (['ArrowDown', 'ArrowUp'].includes(e.key) && rows.length) {
          e.preventDefault();
          const next = e.key === 'ArrowDown' ? index + 1 : index - 1;
          (next < 0 ? $('hub-query') : rows[next % rows.length]).focus();
          return;
        }
        if (
          e.key === 'Enter' &&
          document.activeElement === $('hub-query') &&
          $('hub-query').value.trim() &&
          rows.length
        ) {
          e.preventDefault();
          rows[0].click();
          return;
        }
      }
      if (e.key === 'Tab' && document.body.classList.contains('hub-menu-open')) {
        const nav = [...$('hub-sidebar').querySelectorAll('button')].filter((b) => b.offsetWidth > 0);
        if (e.shiftKey && document.activeElement === nav[0]) {
          e.preventDefault();
          nav.at(-1).focus();
        } else if (!e.shiftKey && document.activeElement === nav.at(-1)) {
          e.preventDefault();
          nav[0].focus();
        }
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        search();
      }
      if (e.key === 'Escape' && !dialog().open) {
        if (!$('home-compose').hidden && $('home-compose').contains(document.activeElement)) {
          foldFocus(); icons(); $('home-add').focus(); return;
        }
        closeNav();
        back(true);
      }
    });
    window.addEventListener('popstate', followHash);
    window.addEventListener('ops:data-updated', (e) => {
      const previous = status?.meta?.last_synced;
      status = e.detail?.status;
      if (previous !== status?.meta?.last_synced) {
        renderHome();
        if (route === 'runtime' || route === 'projects') drawWorkspace();
      }
    });
    for (const event of ['ops:vitaflow-ready', 'ops:vitaflow-data']) {
      window.addEventListener(event, () => dayView.refresh());
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) dayView.conceal();
      else {
        dayView.refresh();
        refreshDiary();
      }
    });
    window.addEventListener('ops:reader-progress', (event) => {
      dayView.refresh();
      const edition = kit.dates(event.detail?.date);
      if (route === 'reader' && readerSection === 'english' && edition && location.hash !== '#reader/english/' + edition) {
        try { history.replaceState(null, '', '#reader/english/' + edition); } catch { /* local files */ }
      }
    });
    window.addEventListener('ops:finance-data', refreshFinance);
    window.addEventListener('ops:day-changed', () => {
      later.clear();
      sourceTab = 'all';
      checked.clear();
      active = null;
      dayView.reset(); dayView.refresh();
      update(true);
    });
    new MutationObserver(() => {
      if (route === 'today') {
        syncFocusButton();
        dayView.refresh();
      }
    }).observe($('focus-list'), { childList: true, subtree: true });
    const autoRefresh = () => {
      if (route === 'today') refreshDiary();
      if (
        document.visibilityState !== 'hidden' &&
        Date.now() - lastLoad >= (data.mode === 'local' ? 180000 : 900000)
      )
        update();
    };
    window.addEventListener('focus', autoRefresh);
    setInterval(autoRefresh, 60000);
    refreshFinance();
    followHash();
    icons();
    update();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
