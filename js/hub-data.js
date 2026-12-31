/* All data on the hosted site comes from already public endpoints.
   Private sources are available only from the loopback server, never from a public page. */
(function (scope) {
  'use strict';
  const BASE = 'https://insistgang.top/';
  const repos = 'https://api.github.com/repos/insistgang/';
  const keys = ['news', 'english', 'knowledge', 'quota', 'ops', 'finance'];
  const dates = (v) =>
    typeof v === 'string' &&
    /^\d{4}-\d\d-\d\d$/.test(v) &&
    Number.isFinite(Date.parse(v)) &&
    new Date(v).toISOString().slice(0, 10) === v
      ? v
      : '';
  function shanghai(stamp) {
    if (!stamp) return '';
    const n = new Date(stamp).getTime();
    return Number.isFinite(n) ? new Date(n + 28800000).toISOString().slice(0, 19) + '+08:00' : '';
  }
  const dateOf = (v) => shanghai(v).slice(0, 10);
  const toTime = (v) => shanghai(v).slice(11, 16);
  const arr = (x) => (Array.isArray(x) ? x : []);
  const local = (loc) => loc?.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(loc.hostname);

  async function read(url, kind, opts = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeout || 8500);
    try {
      const sameOriginLocal = typeof url === 'string' && url.startsWith('/');
      const r = await scope.fetch(url, {
        signal: controller.signal,
        cache: opts.cache || 'no-cache',
        credentials: sameOriginLocal ? 'same-origin' : 'omit',
        referrerPolicy: 'no-referrer',
        headers: opts.headers || {},
      });
      if (!r.ok) throw new Error('读取失败');
      if (opts.requireFeedHeader && !r.headers?.get('x-feed-age')) throw new Error('非缓存代理响应');
      return {
        content: kind === 'html' ? await r.text() : await r.json(),
        modified: shanghai(r.headers?.get('last-modified')),
      };
    } finally {
      clearTimeout(timer);
    }
  }
  // 优先走同源白名单缓存服务（服务端预压 gzip、SWR、ETag），镜像站无此服务时回退直连原地址。
  async function cachedRead(key, upstreamUrl, kind, opts = {}) {
    if (scope.location && (scope.location.protocol === 'http:' || scope.location.protocol === 'https:')) {
      try {
        return await read('/feed-cache/f/' + key, kind, { ...opts, timeout: opts.timeout || 8000, requireFeedHeader: true });
      } catch (_) {
        // SPA fallback may return HTTP 200 HTML without X-Feed-Age; reject and fall back below.
      }
    }
    const { requireFeedHeader, ...restOpts } = opts;
    return read(upstreamUrl, kind, restOpts);
  }

  function lesson(feed, today) {
    // Keep the same lesson identifiers on both sites. Never copy raw markdown or extra fields.
    const catalog = new Map();
    const fields = ['id', 'word', 'phonetic', 'definition_cn', 'example_en', 'example_cn', 'group', 'memory'];
    for (const source of arr(feed.content?.lessons)) {
      const date = dates(source?.date);
      if (!date || date > today || catalog.has(date)) continue;
      const rows = arr(source.words);
      if (!rows.length || !rows.every((v) => typeof v?.word === 'string' && v.word.trim())) continue;
      const words = rows.map((row) => Object.fromEntries(fields
        .filter((key) => typeof row[key] === 'string')
        .map((key) => [key, row[key].trim().slice(0, 700)])));
      const image = typeof source.image === 'string' &&
        /^images\/daily\/[a-z0-9][a-z0-9_.-]*\.(png|jpe?g|webp)$/i.test(source.image) && !source.image.includes('..')
        ? BASE + 'liuji/' + source.image : null;
      catalog.set(date, {date, words, image, title: typeof source.title === 'string' ? source.title.slice(0,160) : date});
    }
    const lessons = [...catalog.values()].sort((a, b) => b.date.localeCompare(a.date));
    if (!lessons.length) throw new Error('未找到词表');
    return { ...lessons[0], lessons, updatedAt: feed.modified || null };
  }
  function articles(html, commits, today) {
    const raw = html?.match(/<script\b[^>]*\bid=["']dashboard-data["'][^>]*>([\s\S]*?)<\/script>/i);
    let entries = [];
    try {
      entries = arr(JSON.parse(raw?.[1] || '{}').articles);
    } catch {
      /* counts can still be verified independently */
    }
    const batch = arr(commits)
      .map((v) => {
        const m = /^chore: daily collection - (\d+) new articles, (\d+) pending review records\b/.exec(
          v?.commit?.message || ''
        );
        const at = shanghai(v?.commit?.committer?.date);
        return m && at && at.slice(0, 10) <= today
          ? { at, day: at.slice(0, 10), count: +m[1], pending: +m[2] }
          : null;
      })
      .filter(Boolean)
      .sort((a, b) => b.at.localeCompare(a.at));
    const live = entries
      .map((x) => ({ ...x, at: shanghai(x?.collected_at) }))
      .filter((x) => x.at && x.at.slice(0, 10) <= today)
      .sort((a, b) => b.at.localeCompare(a.at));
    const fromCommits = batch[0] && (!live[0] || batch[0].day >= live[0].at.slice(0, 10));
    const updatedAt = fromCommits ? batch[0].at : live[0]?.at;
    if (!updatedAt) throw new Error('尚无可核对的技术条目');
    const date = updatedAt.slice(0, 10);
    const items = live
      .filter((x) => x.at.startsWith(date))
      .map((x) => ({ title: x.title, summary: x.summary, url: x.source_url }));
    const count = (day, field) => batch.filter((b) => b.day === day).reduce((a, b) => a + b[field], 0);
    const history = Array.from({ length: 7 }, (_, i) => {
      const day = new Date(Date.parse(today) - (6 - i) * 86400000).toISOString().slice(0, 10);
      const span = fromCommits && (commits.length < 32 || batch.at(-1)?.day < day);
      return {
        date: day,
        count:
          day > date
            ? null
            : span
              ? count(day, 'count')
              : live.filter((x) => x.at.startsWith(day)).length || null,
      };
    });
    return {
      date,
      updatedAt,
      items,
      catalog: live.filter((x) => typeof x.title === 'string' && x.title.trim()).map((x) => ({
        title: x.title, summary: typeof x.summary === 'string' ? x.summary : '',
        date: x.at.slice(0, 10), url: x.source_url,
        source: typeof x.source === 'string' ? x.source : '',
        tags: arr(x.tags).filter((tag) => typeof tag === 'string').slice(0, 10),
      })),
      // Public reading is explicitly sourced from the published technical catalogue.
      // It must never be counted as a run of the owner's private news job.
      publicReading: live
        .filter((x) => x.title && x.source_url)
        .slice(0, 12)
        .map((x) => ({
          title: String(x.title).match(/^([\w.-]+\/[\w.-]+)[:：]\s/)?.[1] || x.title,
          summary: x.summary,
          url: x.source_url,
          source: x.at.slice(0, 10),
          category:
            typeof x.source === 'string' && x.source.toLowerCase().includes('github')
              ? '开源项目'
              : '技术文章',
        })),
      history,
      origin: 'cloud',
      added: fromCommits ? count(date, 'count') : items.length,
      pending: fromCommits ? count(date, 'pending') : null,
    };
  }
  // Only the public totals are parsed. Never render external HTML or account labels.
  function publicCounts(html) {
    const fields = new Map(
      [
        ...String(html).matchAll(
          /<span class="kpi-label">([^<>]+)<\/span>\s*<span class="kpi-val">(\d+%?)<\/span>/g
        ),
      ].map((m) => [m[1], m[2]])
    );
    const total = Number(fields.get('监控源总数'));
    const healthy = Number(fields.get('正常可用'));
    const watch = Number(fields.get('快刷新 / 关注'));
    const limited = Number(fields.get('限流 / 已耗尽'));
    const percentage = value => /^\d+%$/.test(value) && parseInt(value, 10) <= 100 ? parseInt(value, 10) : null;
    if (
      ![total, healthy, watch, limited].every((n) => Number.isSafeInteger(n) && n >= 0) ||
      !total ||
      healthy + watch + limited !== total
    )
      return {};
    return {
      accountCount: total,
      warningCount: watch + limited,
      limitedCount: limited,
      weeklyRemaining: percentage(fields.get('平均周剩余')),
      mainRemaining: percentage(fields.get('平均剩余')),
    };
  }
  function quotaInfo(html, today) {
    const m = /更新于\s*(\d{4}-\d\d-\d\d)\s+(\d\d:\d\d)/.exec(html || '');
    if (!m || !dates(m[1]) || !shanghai(m[1] + 'T' + m[2] + ':00+08:00'))
      throw new Error('没有可用的额度快照');
    return {
      date: m[1],
      updatedAt: m[1] + 'T' + m[2] + ':00+08:00',
      times: m[1] === today ? [m[2]] : [],
      publicOnly: true,
      ...publicCounts(html),
    };
  }
  // The public sites document these planned slots. Actual events always need a source.
  function publishedTimes(rows, id, today) {
    const pattern =
      id === 'quota'
        ? /^chore: 每日额度快照 \d{4}-\d\d-\d\d_\d{4}$/
        : /^chore: sync ops status \[\d{4}-\d\d-\d\d \d\d:\d\d\]$/;
    const result = arr(rows)
      .filter(
        (r) =>
          pattern.test(r?.commit?.message?.split('\n')[0] || '') &&
          dateOf(r?.commit?.committer?.date) === today
      )
      .map((r) => toTime(r.commit.committer.date));
    return [...new Set(result)].sort();
  }
  async function publishedRuns(repository, id, today) {
    try {
      const key = repository === 'ops-hub' ? 'commits-ops' : 'commits-quota';
      const log = await cachedRead(key, repos + repository + '/commits?sha=main&per_page=30', 'json', { timeout: 7000 });
      return publishedTimes(log.content, id, today);
    } catch {
      return [];
    } // A missing history does not invalidate a verified snapshot.
  }
  async function publicFeeds(today) {
    const jobs = {
      english: cachedRead('words', BASE + 'liuji/data/daily_words.json', 'json').then((r) => lesson(r, today)),
      quota: cachedRead('quota', BASE + 'ai-quota-monitor/', 'html').then((r) => quotaInfo(r.content, today)),
      knowledge: Promise.allSettled([
        cachedRead('knowledge', BASE + 'ai-knowledge-base/', 'html'),
        cachedRead('commits-knowledge', repos + 'ai-knowledge-base/commits?path=knowledge&sha=main&per_page=32', 'json', {
          timeout: 7000,
        }),
      ]).then(([page, log]) => articles(page.value?.content, log.value?.content, today)),
    };
    const history = Promise.all([
      publishedRuns('ops-hub', 'ops', today),
      publishedRuns('ai-quota-monitor', 'quota', today),
    ]);
    const data = {
      mode: 'public',
      news: { private: true, items: [] },
      schedules: {
        ops: ['09:00', '21:00'],
        quota: Array.from({ length: 15 }, (_, i) => String(i + 9).padStart(2, '0') + ':30'),
      },
    };

    await Promise.all(
      Object.entries(jobs).map(async ([k, job]) => {
        try {
          data[k] = await job;
        } catch {
          data[k] = { error: '来源暂时无法读取' };
        }
      })
    );
    const [syncs, quota] = await history;
    data.ops = { times: syncs };
    if (data.quota.date === today) data.quota.times = [...new Set([...quota, ...data.quota.times])].sort();
    return data;
  }
  async function diaryProgress() {
    if (local(scope.location)) {
      try {
        const reply = await read('/api/hub/diary-progress', 'json', {
          headers: { 'X-Ops-Workbench': '1' }, timeout: 3500,
        });
        if (reply.content?.date) return reply.content;
      } catch {
        // Static previews can only serve the allowlisted projection.
      }
    }
    if (!['https:', 'http:'].includes(scope.location?.protocol)) return null;
    const url = 'data/public/diary-progress.json?t=' + Math.floor(Date.now() / 60000);
    const { content } = await read(url, 'json', { timeout: 6000 });
    if (content?.public !== true || (content.previous && content.previous.public !== true)) return null;
    return content;
  }
  async function load(force = false) {
    let unavailable = false;
    if (local(scope.location)) {
      try {
        const reply = await read('/api/hub' + (force ? '?refresh=1' : ''), 'json', {
          headers: { 'X-Ops-Workbench': '1' },
          timeout: 12500,
        });
        if (reply.content?.mode === 'local') return reply.content;
      } catch {
        /* a static preview has no private API */
      }
      unavailable = true;
    }
    const data = await publicFeeds(dateOf(new Date()));
    if (unavailable) data.localUnavailable = true;
    return data;
  }
  function services(data, status, finance, at = new Date()) {
    const now = shanghai(at),
      today = now.slice(0, 10);
    const yesterday = today ? new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10) : '';
    const sync = status?.meta?.last_synced;
    const observed =
      typeof sync === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(sync)
        ? sync.replace(' ', 'T') + '+08:00'
        : shanghai(sync);
    const localMode = data.mode === 'local';
    const plans = data.schedules || {};
    const reviewed = data.finance || {};
    const serverDate = dates(reviewed.asOf);
    const liveDate = finance?.status === 'ready' ? dates(finance.asOf) : '';
    const finDate = serverDate || liveDate;
    const stamp = reviewed.checkedAt || (liveDate ? finance.checkedAt : null);
    const names = {
      ops: '工作总台',
      news: 'AI 资讯',
      knowledge: 'AI 技术知识库',
      english: '六级英语',
      quota: 'AI 额度',
      finance: '个人财务',
    };
    const origins = {
      ops: '总台快照',
      finance: localMode ? '账本与日记只读核对' : '已发布账本',
      news: '本机日报归档',
      knowledge: data.knowledge?.origin === 'local' ? '本机副本' : '云端知识库',
      english: localMode ? '本机词表' : '公开词表',
      quota: localMode ? '本机额度缓存' : '公开额度快照',
    };
    const labels = {
      ops: '查看今日安排',
      finance: '查看财务状态',
      news: '浏览资讯',
      knowledge: '查看知识库',
      english: '开始练习',
      quota: '查看额度',
    };
    const rows = keys.map((id) => {
      const src = data[id] || {};
      const updatedAt = shanghai(id === 'ops' ? observed : id === 'finance' ? stamp : src.updatedAt);
      const asOf = id === 'finance' ? finDate : id === 'ops' ? observed.slice(0, 10) : dates(src.date);
      let state = !asOf ? 'unknown' : asOf !== today || (updatedAt && updatedAt > now) ? 'warning' : 'ok';
      let waitingBlocked = Boolean(updatedAt && updatedAt > now);
      let summary = asOf ? '数据截至 ' + asOf : '暂未取得数据';
      let description = '';
      let timeLabel = '数据更新';
      let schedule = arr(plans[id]);
      if (id === 'ops') {
        summary = asOf ? '总台快照已生成' : '暂无总台快照';
        description = '记录的是总台采集时间。各个模块的更新日期分别核对。';
        timeLabel = '总台采集';
      } else if (id === 'news') {
        summary = src.private
          ? '仅本机可见'
          : src.items?.length
            ? src.items.length + ' 条资讯'
            : '未读取到日报';
        description = src.private ? '私人日报只从本机工作台读取。' : '按主题筛选，打开原文或加入待读。';
        timeLabel = '日报生成';
      } else if (id === 'english') {
        summary = src.words?.length ? src.words.length + ' 个单词' : '词表暂不可用';
        description =
          '词图和释义来自六级词表，学习标记保存在当前浏览器。' +
          (schedule.length ? '计划含词表生成或发布补检，实心节点显示已核实的更新时间。' : '');
        timeLabel = localMode ? '词表更新' : '词表文件更新';
      } else if (id === 'knowledge') {
        summary = Number.isInteger(src.added)
          ? '新增 ' +
            src.added +
            ' 篇' +
            (Number.isInteger(src.pending) ? '，' + src.pending + ' 条待审' : '')
          : summary;
        if (src.origin === 'local') {
          state = 'warning';
          waitingBlocked = true;
          description = '云端暂不可读，先显示本机已有内容。';
        } else if (src.localDate && src.localDate < asOf) {
          state = 'warning';
          waitingBlocked = true;
          description = '云端已更新，本地副本截至 ' + src.localDate + '。';
        } else description = '显示公开技术条目的收录结果，待审数按审核记录统计。';
        if (Number.isInteger(src.pending) && src.pending > 0) {
          state = 'warning';
          waitingBlocked = true;
        }
        timeLabel = '知识库收录';
      } else if (id === 'finance') {
        schedule = arr(plans.ops);
        if (finDate) summary = '账本截至 ' + finDate;
        if (reviewed.missingCount > 0) {
          state = 'warning';
          waitingBlocked = true;
          summary = reviewed.missingCount + ' 笔待核对';
        }
        if (reviewed.error || ['locked', 'error'].includes(finance?.status)) waitingBlocked = true;
        if (!reviewed.checkedAt) waitingBlocked = true;
        if (!serverDate && (reviewed.error || ['locked', 'error'].includes(finance?.status))) state = 'error';
        description =
          reviewed.error ||
          (serverDate ? '检查仅比较日记与账本，不会更改数据。' : '账本标注的日期与网页读取时间分别显示。');
        timeLabel = serverDate ? '只读核对' : '读取已发布账本';
      } else if (id === 'quota') {
        if (src.warningCount > 0) {
          state = 'warning';
          waitingBlocked = true;
          summary = src.warningCount + ' 个来源需留意';
        } else if (updatedAt) summary = src.publicOnly ? '已读取公开快照' : '已取得额度快照';
        const age = Date.parse(now) - Date.parse(updatedAt);
        if ((age > 2 * 3600000 && now.slice(11, 16) >= '10:30') || age > 13 * 3600000) {
          state = 'warning';
          waitingBlocked = true;
          summary = '额度快照已过期';
        }
        description = src.publicOnly
          ? '显示公开看板的统计，账号明细请在独立看板查看。'
          : '达到用量提醒线、来源异常或缺少有效余量时提示。';
        timeLabel = '额度快照';
      }
      if (!asOf && src.error) {
        state = 'error';
        description = src.error;
      }
      if (src.error) waitingBlocked = true;
      const times = new Set(asOf === today ? arr(src.times) : []);
      if (updatedAt && dateOf(updatedAt) === today && (id !== 'quota' || times.size === 0))
        times.add(toTime(updatedAt));
      const events = [...times].map((time) => ({ time, status: 'ok', label: timeLabel }));
      for (const r of arr(data.runs).filter((r) => r.id === id && r.at?.slice(0, 10) === today)) {
        const time = toTime(r.at);
        if (r.status === 'error' || !times.has(time))
          events.push({ time, status: r.status, label: id === 'finance' ? '定时同步任务' : '总台发布任务' });
      }
      events.sort((a, b) => a.time.localeCompare(b.time));
      if (events.at(-1)?.status === 'error') {
        state = 'error';
        waitingBlocked = true;
      }
      if (events.some((event) => event.status !== 'ok')) waitingBlocked = true;
      if (id === 'knowledge' && src.origin === 'cloud') schedule = ['16:00']; // 08:00 UTC in daily-collect.yml
      const firstPlanned = schedule
        .filter((time) => typeof time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))
        .sort()[0];
      let waitingUntil;
      if (
        state === 'warning' &&
        yesterday && asOf === yesterday &&
        firstPlanned &&
        now.slice(11, 16) < firstPlanned &&
        !waitingBlocked
      ) {
        state = 'ok';
        waitingUntil = firstPlanned;
      }
      return {
        id,
        restricted: src.private === true,
        ...(id === 'finance' && finance?.status === 'locked' ? {locked: true} : {}),
        name: names[id],
        source: origins[id],
        updatedAt,
        asOf,
        summary,
        description,
        status: state,
        ...(waitingUntil ? { waitingUntil } : {}),
        events,
        schedule,
        actionLabel: labels[id],
      };
    });
    return { today, now, services: rows };
  }
  const api = { load, cachedRead, read, diaryProgress, services, local, dates, shanghai, articles, quotaInfo, lesson, publishedTimes };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else scope.OpsHubData = api;
})(typeof window === 'object' ? window : globalThis);
