/* Workbench shell. Legacy tab controllers still own their data and lifecycle. */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const kit = window.OpsHubData;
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
    ['today', '今天', 'sun-medium'],
    ['plans', '我的安排', 'list-checks'],
    ['reader', '阅读与学习', 'book-open'],
    ['finance', '个人财务', 'wallet-minimal'],
    ['runtime', '运行日历', 'activity'],
    ['projects', '项目雷达', 'layers'],
    ['career', '求职投递', 'briefcase-business'],
    ['vitaflow', '日程与精力', 'calendar-days'],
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
  const modules = {
    finance: 'finance',
    'ai-knowledge-base': 'knowledge',
    'ai-news-radar': 'news',
    liuji: 'english',
    'ai-quota-monitor': 'quota',
    'ops-hub': 'ops',
  };
  const publicProjects = [
    ['ops-hub', '工作总台'],
    ['ai-knowledge-base', 'AI 技术知识库'],
    ['liuji', '六级英语'],
    ['ai-quota-monitor', 'AI 额度监控'],
    ['portfolio', '作品集'],
    ['attention-trainer', '专注力训练'],
    ['video-speech-search', '视频内容检索'],
    ['community-parking-system', '社区停车管理'],
    ['aegis', '神盾 AEGIS'],
    ['multi-agent-security-analysis', '多智能体安全分析'],
    ['word_to_pic', '低空经济数据可视化'],
    ['xcx', '语文学习小程序'],
  ].map(([slug, description]) => ({ slug, description }));
  const repoFor = {
    Leo_Portfolio_作品集系统: 'portfolio',
    'parking-management': 'community-parking-system',
    secruity_game: 'aegis',
  };
  const later = new Set();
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
  function focusItems() {
    const list = $('focus-list');
    if (!list) return [];
    return [...list.querySelectorAll('li')]
      .filter((li) => li.querySelector('.focus-toggle')?.getAttribute('aria-pressed') !== 'true')
      .map((li) => li.querySelector('.focus-text')?.textContent || li.querySelector('span')?.textContent)
      .filter(Boolean);
  }
  function row(s, attention) {
    const key = s.id;
    let label = s.name,
      copy = s.summary;
    if (key === 'finance') {
      if (data.finance?.missingCount > 0) label = `核对 ${data.finance.missingCount} 笔未同步的支出`;
      else if (s.asOf && s.asOf < snapshot.today) label = '查看账本更新情况';
      if (s.asOf) copy = '账本截至 ' + date(s.asOf);
    } else if (key === 'knowledge') {
      if (data.knowledge?.pending > 0) label = '复核 AI 知识库的待审记录';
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
      label = data.quota?.warningCount > 0 ? '检查 AI 额度提醒' : '查看 AI 额度快照';
      if (data.quota?.times?.length && !data.quota.publicOnly)
        copy += `，今天采集 ${data.quota.times.length} 次`;
    }
    if (s.asOf && s.asOf < snapshot.today && !['finance', 'english'].includes(key))
      copy += '，截至 ' + date(s.asOf);
    const meta =
      s.status === 'error' ? '读取异常' : attention ? '待核对' : s.updatedAt ? time(s.updatedAt) : '';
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
      summary = count > 0 ? '本地记录和已发布账本不一致。' : v.error || '读取账本不等于已完成对账。';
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
        btn('finance', '打开财务总览', !!count);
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
      if (v.localDate && v.origin === 'cloud' && v.localDate < s.asOf)
        body += item(
          '本机副本落后',
          '本机更新至 ' + date(v.localDate) + '，这里优先显示云端内容。',
          'is-alert'
        );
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
        ext(
          'https://github.com/insistgang/ai-knowledge-base/actions/workflows/daily-collect.yml',
          '采集记录'
        );
    } else if (k === 'news') {
      const articles = v.items || [];
      heading = articles.length ? `${articles.length} 条 AI 资讯` : 'AI 资讯归档';
      summary = v.private
        ? '私人日报留在本机。可从这里打开公开的 AI 技术知识库。'
        : v.error || '从今天的资讯中挑选值得细读的内容。';
      body = articles
        .slice(0, 3)
        .map((a) => item(a.category || '资讯', a.title))
        .join('');
      actions = articles.length ? btn('news', '浏览资讯') : btn('knowledge', '打开技术知识库');
    } else if (k === 'english') {
      const word = v.words?.[0];
      heading = word ? `${v.words.length} 个六级单词` : '六级英语';
      summary = v.error || s.description;
      if (word)
        body = `<div class="hub-word"><strong>${esc(word.word)}</strong><small>${esc(word.phonetic)}</small><p>${esc(word.definition_cn)}</p></div>`;
      actions = (word ? btn('english', '开始练习') : '') + ext(links.english, '六级原站');
    } else if (k === 'quota') {
      heading = s.summary;
      summary = v.error || s.description;
      body = facts('快照时间', time(s.updatedAt), '快照日期', date(s.asOf));
      if (Number.isInteger(v.accountCount))
        body += item('采集范围', `共 ${v.accountCount} 个账号，${v.warningCount ?? '未知'} 个需要留意。`);
      if (v.times?.length > 1) body += item('今天的采集记录', v.times.join('　'));
      if (v.warningCount > 0)
        body += item('提醒范围', '用量达到 80%、来源异常、快照失效或缺少可用余量均会提醒。', 'is-alert');
      actions = ext(links.quota, '打开额度看板') + btn('runtime', '查看运行日历', true);
    } else {
      heading = '工作总台';
      summary = s.description;
      body = facts('最近采集', date(s.asOf), '采集时间', time(s.updatedAt));
      actions = btn('plans', '查看我的安排') + btn('runtime', '查看运行日历', true);
    }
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
    const lookup = (id) => snapshot.services.find((r) => r.id === id);
    const items = ['finance', 'knowledge', 'quota', 'english', 'news', 'ops'].map(lookup);
    const needs = (s) =>
      ['warning', 'error'].includes(s.status) || (s.id === 'knowledge' && data.knowledge?.pending > 0);
    const todo = items.filter((s) => needs(s) && !later.has(s.id));
    const fresh = ['english', 'news', 'knowledge', 'quota', 'finance']
      .map(lookup)
      .filter((s) => !needs(s) && s.status === 'ok');
    const restricted = items.filter((s) => s.status === 'unknown');
    const deferred = items.filter((s) => needs(s) && later.has(s.id));
    const plans = focusItems();
    const hubDate = new Date(snapshot.now);
    $('hub-date').textContent = new Intl.DateTimeFormat('zh-CN', {
      month: 'long',
      day: 'numeric',
      weekday: 'long',
      timeZone: 'Asia/Shanghai',
    }).format(hubDate);
    $('hub-date').dateTime = snapshot.today;
    $('hub-summary').textContent =
      (todo.length ? todo.length + ' 件事待处理' : '暂无新增提醒') + '，' + fresh.length + ' 项内容已更新。';
    const badge = $('hub-badge');
    badge.hidden = !todo.length;
    badge.textContent = todo.length;
    if (!active || !lookup(active)) active = (todo[0] || fresh[0] || restricted[0] || lookup('ops')).id;
    const cards = (label, rows, att = false) =>
      section(label, rows.map((s) => row(s, att)).join(''), rows.length);
    const focus = plans.length
      ? `<button class="hub-focus" data-hub-nav="plans">${icon('list-checks')}<span>${esc(plans[0])}</span><small>${plans.length} 项重点</small>${icon('chevron-right')}</button>`
      : '';
    const extra = `<div class="hub-secondary"><button data-hub-nav="runtime">${icon('activity')}查看运行日历${icon('chevron-right')}</button><button data-hub-nav="plans">${icon('calendar-days')}我的安排${icon('chevron-right')}</button></div>`;
    $('hub-agenda').innerHTML =
      focus +
      cards('需要处理', todo, true) +
      cards('今天已更新', fresh) +
      cards('稍后处理', deferred) +
      cards('其他来源', restricted) +
      extra;
    renderDetail(lookup(active));
    icons();
  }

  function menuHTML() {
    const nav = menu.map(
      ([id, label, i], n) =>
        (n === 5 ? '<div class="hub-menu-title">更多工作区</div>' : '') +
        `<button data-hub-nav="${id}">${icon(i)}<span>${label}</span>${id === 'today' ? '<small id="hub-badge" hidden></small>' : ''}</button>`
    );
    return (
      nav.slice(0, 5).join('') +
      `<button data-hub-action="search">${icon('layout-grid')}全部项目<small id="hub-total"></small></button>` +
      nav.slice(5).join('') +
      '<button data-hub-action="ideas">' +
      icon('lightbulb') +
      '想法收集</button>'
    );
  }
  function closeNav() {
    document.body.classList.remove('hub-menu-open');
    $('hub-menu').setAttribute('aria-expanded', 'false');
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
  function searchRows(value) {
    const query = value.toLocaleLowerCase().trim();
    const shortcuts = menu.filter(([, t]) => t.includes(query));
    const rows = projects()
      .map((p, i) => ({ ...p, i }))
      .filter((p) =>
        [p.slug, p.description, aliases[modules[p.slug]]].join(' ').toLocaleLowerCase().includes(query)
      );
    const jump = shortcuts
      .map(
        ([id, label, i]) =>
          `<button class="hub-result" data-hub-nav="${id}">${icon(i)}<span>${label}</span>${icon('chevron-right')}</button>`
      )
      .join('');
    const records = rows
      .map(
        (p) =>
          `<button class="hub-result" data-project-id="${p.i}">${icon('folder-open')}<span><strong>${esc(p.slug)}</strong><small>${esc(p.description)}</small></span>${icon('chevron-right')}</button>`
      )
      .join('');
    $('hub-results').innerHTML =
      section('工作区', jump) + section('项目', records, rows.length) || '<p>没有匹配的功能或项目。</p>';
    icons();
  }
  function search() {
    modal(
      '全部项目与功能',
      `<input type="search" id="hub-query" placeholder="按名称、用途或目录搜索" aria-label="按名称、用途或目录搜索" autocomplete="off">
      <div id="hub-results"></div>`
    );
    searchRows('');
    $('hub-query').addEventListener('input', (e) => searchRows(e.target.value));
    $('hub-query').focus();
  }
  function openProject(i) {
    const project = projects()[i];
    if (!project) return;
    const id = modules[project.slug];
    if (id) {
      dismiss();
      jump(id);
      return;
    }
    const repo = repoFor[project.slug] || project.slug;
    const available = publicProjects.some((p) => p.slug === repo);
    modal(
      project.slug,
      `<p>${esc(project.description)}</p><div class="hub-actions">
      ${available ? ext('https://github.com/insistgang/' + repo, '查看公开仓库') : ''}
      ${btn('projects', '项目雷达')}${btn('search', '返回目录', true)}</div>`
    );
  }
  function appearance() {
    const themes = [
      ['classic', '经典'],
      ['paper', '纸感'],
      ['forest', '森林'],
      ['ocean', '海蓝'],
    ];
    const style = window.OpsAppearance?.getStyle();
    modal(
      '界面与数据',
      `<h3>工作台风格</h3><div class="hub-actions">${themes.map(([k, v]) => btn('style-' + k, v, k !== style)).join('')}</div>
      <div class="hub-rule"></div><p>${esc($('hub-mode').textContent)}。重新读取会检查已有记录，不会运行采集、补账或发布。</p>
      <div class="hub-actions">${btn('refresh', '重新读取')}${ext(links.ops, '查看项目源码')}</div>`
    );
  }
  function select(id, openMobile = true) {
    active = id;
    renderHome();
    if (mobile() && openMobile) {
      $('hub-home').classList.add('hub-drill');
      $('hub-back').hidden = false;
      window.scrollTo(0, 0);
      $('hub-back').focus({ preventScroll: true });
    }
  }
  function back() {
    $('hub-home').classList.remove('hub-drill');
    $('hub-back').hidden = true;
  }
  function jump(id) {
    if (sectionNames[id]) go('reader', id);
    else if (id === 'ops') go('plans');
    else if (['quota', 'finance'].includes(id)) {
      go('today');
      select(id);
    }
  }
  function drawWorkspace(freshSection) {
    if (!loaded) {
      if (route === 'runtime' || route === 'reader') $('tab-' + route).textContent = '正在读取最新内容…';
      return;
    }
    if (route === 'reader') window.OpsReader.render($('tab-reader'), data, freshSection);
    if (route === 'runtime')
      window.OpsRuntime.render($('tab-runtime'), kit.services(data, status, finance), jump);
  }
  function routeChanged(id, record = true) {
    route = id;
    closeNav();
    back();
    document.body.classList.toggle('hub-plan', route === 'plans');
    document.body.dataset.hubRoute = route;
    document.querySelectorAll('#hub-main-nav [data-hub-nav]').forEach((b) => {
      if (b.dataset.hubNav === id) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    $('hub-where').textContent = title(id);
    document.title = title(id) + ' · Ops Hub';
    const hash = '#' + route + (route === 'reader' ? '/' + readerSection : '');
    if (record && location.hash !== hash) {
      try {
        history.pushState(null, '', hash);
      } catch {
        /* file:// without history support */
      }
    }
    if (route === 'today') renderHome();
    drawWorkspace(route === 'reader' ? readerSection : undefined);
    window.scrollTo(0, 0);
  }
  function go(id, section, record = true) {
    if (!menu.some((r) => r[0] === id)) id = 'today';
    if (id === 'reader' && sectionNames[section]) readerSection = section;
    dismiss();
    closeNav();
    pendingRoute = { id, record };
    document.querySelector('[data-ops-tab][data-tab="tab-' + (id === 'plans' ? 'today' : id) + '"]')?.click();
    pendingRoute = null;
  }
  function followHash() {
    const [id, part] = location.hash.slice(1).split('/');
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
    if (route === 'today') renderHome();
    if (route === 'runtime' && loaded) drawWorkspace();
  }
  async function update(force = false) {
    if (busy) return;
    busy = true;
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
      $('hub-total').textContent = projects().length;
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

  function handleAction(action) {
    if (action === 'dismiss') dismiss();
    else if (action === 'back') back();
    else if (action === 'search') {
      closeNav();
      search();
    } else if (action === 'diff') showDiff();
    else if (action === 'ideas') {
      closeNav();
      window.OpsVitaFlow?.open('creativeSpace');
    } else if (action === 'appearance') appearance();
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
      back();
      renderHome();
    } else if (sectionNames[action]) go('reader', action);
    else if (menu.some((r) => r[0] === action)) go(action);
  }
  function init() {
    if (!kit || !$('hub-shell') || !window.OpsReader || !window.OpsRuntime) return;
    $('hub-main-nav').innerHTML = menuHTML();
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
      if (d.hubNav) go(d.hubNav);
      else if (d.hubAction) handleAction(d.hubAction);
      else if (d.hubSelect) select(d.hubSelect);
      else if (d.projectId !== undefined) openProject(+d.projectId);
      else if (d.readerSection && sectionNames[d.readerSection]) {
        readerSection = d.readerSection;
        try {
          history.replaceState(null, '', '#reader/' + readerSection);
        } catch {
          /* file:// */
        }
      }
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
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        search();
      }
      if (e.key === 'Escape' && !dialog().open) {
        closeNav();
        back();
      }
    });
    window.addEventListener('popstate', followHash);
    window.addEventListener('ops:data-updated', (e) => {
      const previous = status?.meta?.last_synced;
      status = e.detail?.status;
      if (previous !== status?.meta?.last_synced) {
        renderHome();
        if (route === 'runtime') drawWorkspace();
      }
    });
    window.addEventListener('ops:finance-data', refreshFinance);
    window.addEventListener('ops:day-changed', () => {
      later.clear();
      checked.clear();
      active = null;
      update(true);
    });
    new MutationObserver(() => {
      if (route === 'today') renderHome();
    }).observe($('focus-list'), { childList: true, subtree: true });
    const autoRefresh = () => {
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
