/* Public links are explicit. Project metadata never decides which URLs may be opened. */
(function (scope) {
  'use strict';
  const sites = {
    'ops-hub': 'https://ops.insistgang.top/',
    'ui-atlas': 'https://ops.insistgang.top/ui-atlas/',
    'model-probe': 'https://ops.insistgang.top/model-probe/',
    finance: 'https://finance.insistgang.top/',
    'ai-news-radar': 'https://news.insistgang.top/',
    career: 'https://insistgang.top/portfolio/career/',
    yds: 'https://insistgang.top/portfolio/yds/',
    liuji: 'https://insistgang.top/liuji/#/daily',
  };
  const publicRepos = new Set([
    'ops-hub', 'ai-knowledge-base', 'liuji', 'ai-quota-monitor', 'portfolio',
    'attention-trainer', 'video-speech-search', 'community-parking-system',
    'aegis', 'multi-agent-security-analysis', 'word_to_pic', 'xcx',
  ]);
  const canonical = new Map([
    ['Leo_Portfolio_作品集系统', 'portfolio'],
    ['parking-management', 'community-parking-system'],
    ['secruity_game', 'aegis'],
    ['Career-Copilot', 'career'],
    ['ui-style-atlas', 'ui-atlas'],
  ]);
  const internal = new Map([
    ['finance', 'finance'], ['ai-knowledge-base', 'knowledge'], ['ai-news-radar', 'news'],
    ['liuji', 'english'], ['ai-quota-monitor', 'quota'], ['ops-hub', 'ops'], ['career', 'career'],
  ]);
  const secondary = new Set(['food-safety-chongming', 'guihua']);
  function entry(p) {
    const id = canonical.get(p.slug) || p.slug;
    const dest = internal.get(id) || '';
    const repository = publicRepos.has(id) ? 'https://github.com/insistgang/' + id : '';
    const site = Object.hasOwn(sites, id) ? sites[id] : repository ? 'https://insistgang.top/' + id + '/' : '';
    const extra = secondary.has(id) || /第三方仓库|家宴备案|水务|用水监测|项目暂停/.test(p.slug + ' ' + p.description);
    return { id, dest, site, repository, extra };
  }
  function matches(fields, query) {
    const normalize = (s) => s.normalize('NFKC').toLocaleLowerCase().trim();
    const value = normalize(fields.join(' '));
    return normalize(query).split(/\s+/).every((s) => value.includes(s));
  }
  function activity(rows) {
    return rows
      .filter((p) => !p.extra && /^\d{4}-\d{2}-\d{2}$/.test(p.updatedDay) && /^[a-f0-9]{8}$/.test(p.revision))
      .sort((a, b) => b.updatedDay.localeCompare(a.updatedDay) || a.label.localeCompare(b.label, 'zh-CN'));
  }
  const api = { entry, matches, activity };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else scope.OpsTools = api;
})(typeof window !== 'undefined' ? window : globalThis);
