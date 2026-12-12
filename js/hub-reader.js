(function (global) {
  'use strict';

  const STORAGE_KEY = 'ops_hub_reader_v1';
  const MAX_MARKS = 2000;
  const views = new WeakMap();
  const sites = {
    english: 'https://insistgang.top/liuji/#/daily',
    knowledge: 'https://insistgang.top/ai-knowledge-base/',
  };
  const text = (value) => (typeof value === 'string' ? value.trim() : '');
  const list = (value) => (Array.isArray(value) ? value : []);
  const record = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
  const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
  function hash(value) {
    // Two independent 32-bit lanes keep identifiers compact; no article or word text is persisted.
    let a = 2166136261,
      b = 5381;
    for (const character of value) {
      const n = character.codePointAt(0);
      a = Math.imul(a ^ n, 16777619);
      b = Math.imul(b, 33) ^ n;
    }
    return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
  }
  function safeLink(value) {
    const raw = text(value);
    if (!/^https?:\/\//i.test(raw) || /[\s\u0000-\u001f\u007f\\]/.test(raw)) return '';
    try {
      const url = new URL(raw);
      return !url.username && !url.password && ['http:', 'https:'].includes(url.protocol) ? url.href : '';
    } catch (_) {
      return '';
    }
  }
  function safeImage(value) {
    const raw = text(value);
    if (!raw || /[\s\u0000-\u001f\u007f\\]/.test(raw)) return '';
    if (
      /^\/api\/hub\/images\/daily\/[a-zA-Z0-9][a-zA-Z0-9._-]*\.(?:png|jpe?g|webp)$/i.test(raw) &&
      !raw.includes('..')
    )
      return raw;
    if (/^https:\/\//i.test(raw)) {
      const link = safeLink(raw);
      if (!link) return '';
      const url = new URL(link);
      return url.origin === 'https://insistgang.top' && url.pathname.startsWith('/liuji/') ? link : '';
    }
    return !/^[\/]|:|[?#]/.test(raw) && /\.(?:png|jpe?g|webp|gif|avif)$/i.test(raw) ? raw : '';
  }
  function day(value) {
    const raw = text(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return '';
    const date = new Date(raw + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === raw ? raw : '';
  }
  function today() {
    return new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }
  function stamp(data, label) {
    const date = day(data.date);
    let result = label + '：' + (date || '未提供');
    if (date && date < today()) result += ' · 历史内容';
    if (date && date > today()) result += ' · 日期待核对';
    const updated = text(data.updatedAt);
    // A date without a timezone is shown verbatim rather than interpreted in the visitor's zone.
    if (
      updated &&
      day(updated.slice(0, 10)) &&
      /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(updated) &&
      Number.isFinite(Date.parse(updated))
    ) {
      const compact = /(?:Z|[+-]\d{2}:?\d{2})$/.test(updated) && global.OpsHubData?.shanghai?.(updated);
      result +=
        '　更新 ' +
        (compact
          ? compact.startsWith(date)
            ? compact.slice(11, 16)
            : compact.slice(0, 16).replace('T', ' ')
          : updated.replace('T', ' '));
    } else result += ' · 更新时间未提供';
    return result;
  }
  function element(tag, className, content) {
    const node = global.document.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined) node.textContent = String(content);
    return node;
  }
  function add(parent, ...children) {
    children.forEach((child) => parent.appendChild(child));
    return parent;
  }
  function button(label, action, className) {
    const node = element('button', className || 'hub-reader-button', label);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  }
  function link(label, url, className) {
    const node = element('a', className || 'hub-reader-link', label);
    node.href = url;
    node.target = '_blank';
    node.rel = 'noopener noreferrer';
    return node;
  }
  function empty(title, description) {
    return add(element('div', 'hub-reader-empty'), element('h3', '', title), element('p', '', description));
  }
  function paginate(container, total, page, select, size = 5) {
    const pages = Math.ceil(total / size);
    container.replaceChildren();
    container.hidden = pages < 2;
    if (pages < 2) return;
    const prev = button('← 上一页', () => select(page - 1));
    const next = button('下一页 →', () => select(page + 1));
    prev.disabled = page === 0;
    next.disabled = page >= pages - 1;
    add(container, prev, element('span', 'hub-reader-meta', page + 1 + ' / ' + pages), next);
  }
  function loadState() {
    const state = { learned: [], reading: [], cursor: null, blocked: false, notice: '' };
    try {
      const raw = global.localStorage.getItem(STORAGE_KEY);
      if (raw === null) return state;
      const saved = JSON.parse(raw);
      const marks = (value) =>
        Array.isArray(value) &&
        value.length <= MAX_MARKS &&
        value.every((item) => typeof item === 'string' && /^[a-f0-9]{16}$/.test(item));
      const cursor = saved && saved.cursor;
      if (
        !saved ||
        saved.version !== 1 ||
        !marks(saved.learned) ||
        !marks(saved.reading) ||
        (cursor !== null &&
          (!cursor ||
            !/^[a-f0-9]{16}$/.test(cursor.edition) ||
            !Number.isSafeInteger(cursor.index) ||
            cursor.index < 0))
      )
        throw new Error('invalid');
      state.learned = [...new Set(saved.learned)];
      state.reading = [...new Set(saved.reading)];
      state.cursor = cursor ? { edition: cursor.edition, index: cursor.index } : null;
    } catch (_) {
      state.blocked = true;
      state.notice = '本机练习记录无法读取，原记录已保留；本次操作仅在当前页面有效。';
    }
    return state;
  }
  function saveState(state) {
    if (state.blocked) return;
    try {
      global.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          version: 1,
          learned: state.learned.slice(-MAX_MARKS),
          reading: state.reading.slice(-MAX_MARKS),
          cursor: state.cursor,
        })
      );
      state.notice = '';
    } catch (_) {
      state.notice = '浏览器未能保存练习记录；本次操作仅在当前页面有效。';
    }
  }
  function toggleMark(state, field, id) {
    const index = state[field].indexOf(id);
    if (index < 0) state[field] = [...state[field].slice(-(MAX_MARKS - 1)), id];
    else state[field].splice(index, 1);
    saveState(state);
  }
  function render(container, rawData, section) {
    if (!container || typeof container.appendChild !== 'function') return;
    let view = views.get(container);
    if (!view) {
      view = {
        state: loadState(),
        section: 'english',
        category: '',
        pendingOnly: false,
        wordId: '',
        edition: '',
        newsPage: 0,
        knowledgePage: 0,
        expanded: new Set(),
      };
      views.set(container, view);
    }
    if (['english', 'news', 'knowledge'].includes(section)) view.section = section;
    const sources = record(rawData);
    const publicItems = list(sources.knowledge?.publicReading);
    view.data =
      sources.news?.private && publicItems.length
        ? {
            ...sources,
            news: {
              publicReading: true,
              date: sources.knowledge.date,
              updatedAt: sources.knowledge.updatedAt,
              items: publicItems,
            },
          }
        : sources;
    paint(container, view);
  }
  function paint(container, view) {
    const data = view.data;
    const english = record(data.english),
      news = record(data.news),
      knowledge = record(data.knowledge);
    const words = list(english.words)
      .map(record)
      .filter((item) => text(item.word));
    const articles = list(news.items)
      .map(record)
      .filter((item) => text(item.title));
    const entries = list(knowledge.items)
      .map(record)
      .filter((item) => text(item.title));
    const root = element('div', 'hub-reader hub-reader--' + view.section);
    const redraw = () => paint(container, view);
    const status = element('p', 'hub-reader-notice', view.state.notice);
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.hidden = !view.state.notice;
    function syncStatus() {
      status.textContent = view.state.notice;
      status.hidden = !view.state.notice;
    }
    const nav = element('nav', 'hub-reader-nav');
    nav.setAttribute('aria-label', '阅读与学习目录');
    [
      ['english', '六级英语'],
      ['news', 'AI 资讯'],
      ['knowledge', 'AI 知识库'],
    ].forEach(([key, label]) => {
      const node = button(
        label,
        () => {
          view.section = key;
          if (typeof global.dispatchEvent === 'function' && typeof global.CustomEvent === 'function')
            global.dispatchEvent(
              new global.CustomEvent('ops-reader-section-change', { detail: { section: key } })
            );
          redraw();
          const active = container.querySelector('[data-reader-section="' + key + '"]');
          if (active) active.focus();
        },
        'hub-reader-nav-button'
      );
      node.dataset.readerSection = key;
      node.setAttribute('aria-pressed', String(view.section === key));
      node.addEventListener('keydown', (event) => {
        const keys = ['english', 'news', 'knowledge'];
        let next = keys.indexOf(key);
        if (event.key === 'ArrowRight') next = (next + 1) % keys.length;
        else if (event.key === 'ArrowLeft') next = (next + keys.length - 1) % keys.length;
        else if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = keys.length - 1;
        else return;
        event.preventDefault();
        container.querySelector('[data-reader-section="' + keys[next] + '"]').click();
      });
      nav.appendChild(node);
    });
    const headings = { english: '六级英语', news: 'AI 资讯', knowledge: 'AI 知识库' };
    const opener = add(
      element('header', 'hub-reader-opener'),
      add(
        element('div'),
        element('h2', '', headings[view.section]),
        element(
          'p',
          'hub-reader-intro',
          {
            english: words.length
              ? `本期共 ${words.length} 个单词，翻看释义与例句，标记已学内容。`
              : '词表暂不可用，可打开六级原站。',
            news: news.publicReading
              ? '以下是 AI 技术知识库最近的公开文章。私人日报只在本机显示。'
              : '筛选主题，把想细读的内容加入待读。',
            knowledge: '查看新收录的技术文章和最近七天的入库记录。',
          }[view.section]
        )
      )
    );
    add(root, nav, opener, status);

    const hero = element('section', 'hub-reader-hero');
    hero.hidden = view.section !== 'english';
    hero.setAttribute('aria-label', '英语图记与本机练习');
    const visual = element('figure', 'hub-reader-visual');
    add(
      visual,
      add(
        element('div', 'hub-reader-section-head'),
        element('h3', '', '看图记词'),
        link('六级原站 ↗', sites.english)
      )
    );
    const imageUrl = safeImage(english.image);
    if (imageUrl) {
      const imageLink = link('', imageUrl, 'hub-reader-image');
      imageLink.setAttribute('aria-label', '在新窗口查看完整英语图记');
      const img = element('img');
      img.src = imageUrl;
      img.alt = '本期英语单词完整图记，释义以练习词卡为准';
      img.loading = 'lazy';
      img.addEventListener(
        'error',
        () => {
          imageLink.replaceChildren(empty('图记暂时无法加载', '词卡仍可继续练习，也可以前往六级原站。'));
          imageLink.removeAttribute('href');
        },
        { once: true }
      );
      add(imageLink, img, element('span', 'hub-reader-enlarge', '展开原图 ↗'));
      visual.appendChild(imageLink);
    } else visual.appendChild(empty('本期图记尚未载入', '有词表时仍可使用词卡练习。'));
    add(visual, element('figcaption', 'hub-reader-meta', stamp(english, '内容日期')));
    if (text(english.error)) visual.appendChild(element('p', 'hub-reader-boundary', text(english.error)));
    const study = element('div', 'hub-reader-study');
    const wordKeys = words.map((item) =>
      hash([day(english.date), text(item.word), text(item.definition_cn)].join('\u001f'))
    );
    const edition = hash(wordKeys.join(','));
    let wordIndex = wordKeys.indexOf(view.wordId);
    if (wordIndex < 0)
      wordIndex =
        view.state.cursor && view.state.cursor.edition === edition
          ? Math.min(view.state.cursor.index, Math.max(0, words.length - 1))
          : 0;
    view.edition = edition;
    view.wordId = wordKeys[wordIndex] || '';
    if (!words.length)
      study.appendChild(empty('本期词表尚未载入', '请刷新工作台获取内容，或前往六级原站学习。'));
    else {
      const fraction = element('span', 'hub-reader-meta');
      add(study, add(element('div', 'hub-reader-section-head'), element('h3', '', '单词练习'), fraction));
      const content = element('div', 'hub-reader-word-content');
      content.setAttribute('aria-live', 'polite');
      const word = element('h4', 'hub-reader-word'),
        phonetic = element('p', 'hub-reader-phonetic');
      const definition = element('p', 'hub-reader-definition');
      const example = element('div', 'hub-reader-example');
      const exampleEn = element('p'),
        exampleCn = element('p');
      exampleEn.lang = 'en';
      add(example, exampleEn, exampleCn);
      word.lang = 'en';
      let showMeaning = true;
      const meaning = button(
        '',
        () => {
          showMeaning = !showMeaning;
          updateWord();
        },
        'hub-reader-meaning'
      );
      add(content, word, phonetic, definition, meaning);
      const learned = button(
        '',
        () => {
          view.state.cursor = { edition, index: wordIndex };
          toggleMark(view.state, 'learned', wordKeys[wordIndex]);
          updateWord();
          syncStatus();
        },
        'hub-reader-learn'
      );
      const progress = element('span');
      const meter = element('progress');
      meter.max = words.length;
      meter.setAttribute('aria-label', '本期工作台独立本机练习进度');
      function updateWord() {
        const current = words[wordIndex];
        view.wordId = wordKeys[wordIndex];
        fraction.textContent = wordIndex + 1 + ' / ' + words.length;
        word.textContent = text(current.word);
        phonetic.textContent = text(current.phonetic) || '音标未提供';
        definition.textContent = showMeaning
          ? text(current.definition_cn) || '本词释义未提供'
          : '先回想一下，再揭晓释义。';
        exampleEn.textContent = text(current.example_en);
        exampleCn.textContent = text(current.example_cn);
        exampleCn.hidden = !showMeaning;
        example.hidden = !text(current.example_en) && !text(current.example_cn);
        meaning.textContent = showMeaning ? '收起中文释义 −' : '查看中文释义 ＋';
        meaning.setAttribute('aria-expanded', String(showMeaning));
        const marked = view.state.learned.includes(wordKeys[wordIndex]);
        learned.textContent = marked ? '已学 · 取消标记 ✓' : '标记已学 ＋';
        learned.setAttribute('aria-pressed', String(marked));
        const total = new Set(wordKeys.filter((key) => view.state.learned.includes(key))).size;
        progress.textContent = '本期已学 ' + total + ' / ' + words.length;
        meter.value = total;
      }
      function move(step) {
        wordIndex = (wordIndex + step + words.length) % words.length;
        view.state.cursor = { edition, index: wordIndex };
        saveState(view.state);
        updateWord();
        syncStatus();
      }
      const prev = button('←', () => move(-1), 'hub-reader-arrow');
      prev.setAttribute('aria-label', '上一个单词');
      const next = button('下一个 →', () => move(1), 'hub-reader-arrow hub-reader-next');
      next.setAttribute('aria-label', '下一个单词');
      prev.disabled = next.disabled = words.length < 2;
      add(
        study,
        content,
        add(element('div', 'hub-reader-word-controls'), prev, learned, next),
        add(element('div', 'hub-reader-progress'), progress, meter),
        example
      );
      updateWord();
    }
    add(
      study,
      element('p', 'hub-reader-boundary', '工作台独立本机练习，成功保存后可恢复；不覆盖六级原站学习记录。')
    );
    add(hero, study, visual);
    root.appendChild(hero);

    const reading = element('div', 'hub-reader-reading');
    reading.hidden = view.section === 'english';
    const newsPanel = element('section', 'hub-reader-news');
    newsPanel.hidden = view.section !== 'news';
    const articleCount = element('span', 'hub-reader-meta', articles.length + ' 条');
    add(
      newsPanel,
      add(
        element('div', 'hub-reader-section-head'),
        element('p', 'hub-reader-meta', stamp(news, '内容日期')),
        articleCount
      )
    );
    if (text(news.error)) newsPanel.appendChild(element('p', 'hub-reader-boundary', text(news.error)));
    const categories = [...new Set(articles.map((item) => text(item.category) || '未分类'))];
    if (!categories.includes(view.category) || categories.length < 2) view.category = '';
    const filters = element('div', 'hub-reader-filters');
    filters.setAttribute('role', 'group');
    filters.setAttribute('aria-label', '资讯分类筛选');
    const feed = element('div', 'hub-reader-feed');
    const filterButtons = [];
    ['', ...(categories.length > 1 ? categories : [])].forEach((category) => {
      const total = category
        ? articles.filter((item) => (text(item.category) || '未分类') === category).length
        : articles.length;
      const node = button((category || '全部') + ' ' + total, () => {
        view.category = category;
        view.newsPage = 0;
        updateFeed();
      });
      filterButtons.push([category, node]);
      filters.appendChild(node);
    });
    const pending = button('只看待读', () => {
      view.pendingOnly = !view.pendingOnly;
      view.newsPage = 0;
      updateFeed();
    });
    pending.className += ' hub-reader-pending';
    filters.appendChild(pending);
    const newsPages = element('div', 'hub-reader-pagination');
    function articleId(item) {
      return hash(safeLink(item.url) || [text(item.title), text(item.source), day(news.date)].join('\u001f'));
    }
    // Show expansion only if the two-line preview really cuts off text in this viewport.
    function updateClamps() {
      if (!feed.isConnected || !feed.clientWidth) return;
      for (const row of feed.querySelectorAll('.hub-reader-article')) {
        const summary = row.querySelector('.hub-reader-summary');
        const toggle = row.querySelector('.hub-reader-expand');
        if (summary && toggle)
          toggle.hidden =
            toggle.getAttribute('aria-expanded') !== 'true' &&
            summary.scrollHeight <= summary.clientHeight + 1;
      }
    }
    function updateFeed() {
      filterButtons.forEach(([category, node]) =>
        node.setAttribute('aria-pressed', String(category === view.category))
      );
      pending.setAttribute('aria-pressed', String(view.pendingOnly));
      const filtered = articles.filter(
        (item) =>
          (!view.category || (text(item.category) || '未分类') === view.category) &&
          (!view.pendingOnly || view.state.reading.includes(articleId(item)))
      );
      feed.replaceChildren();
      articleCount.textContent = filtered.length + ' / ' + articles.length + ' 条';
      if (!filtered.length)
        feed.appendChild(
          empty(
            news.private ? '日报仅在本机开放' : articles.length ? '这个筛选下暂无资讯' : '资讯尚未载入',
            news.private
              ? '本机启动 ops serve 后，可在这里读当天的资讯。公开技术文章可在 AI 知识库查看。'
              : articles.length
                ? '选择其他分类，或把想读的文章加入待读。'
                : '请刷新工作台，稍后再来读一读。'
          )
        );
      view.newsPage = Math.min(view.newsPage, Math.max(0, Math.ceil(filtered.length / 5) - 1));
      filtered.slice(view.newsPage * 5, (view.newsPage + 1) * 5).forEach((item, index) => {
        const article = element('article', 'hub-reader-article');
        const url = safeLink(item.url);
        const meta = [text(item.category) || '未分类', text(item.source)].filter(Boolean).join(' · ');
        add(
          article,
          element(
            'p',
            'hub-reader-article-meta',
            String(view.newsPage * 5 + index + 1).padStart(2, '0') + ' / ' + meta
          ),
          element('h4', '', text(item.title))
        );
        const summary = element(
          'p',
          'hub-reader-summary',
          text(item.summary) || '本条资讯未提供摘要，请查看原始来源。'
        );
        const id = articleId(item);
        const mark = button(
          '',
          () => {
            toggleMark(view.state, 'reading', id);
            if (view.pendingOnly) {
              updateFeed();
              pending.focus();
            } else updateMark();
            syncStatus();
          },
          'hub-reader-save'
        );
        function updateMark() {
          const selected = view.state.reading.includes(id);
          mark.textContent = selected ? '移出待读 ✓' : '加入待读 ＋';
          mark.setAttribute('aria-pressed', String(selected));
        }
        updateMark();
        const expand = button(
          '',
          () => {
            if (view.expanded.has(id)) view.expanded.delete(id);
            else view.expanded.add(id);
            updateExpansion();
          },
          'hub-reader-expand'
        );
        function updateExpansion() {
          const expanded = view.expanded.has(id);
          summary.className = 'hub-reader-summary' + (expanded ? ' hub-reader-summary--expanded' : '');
          expand.textContent = expanded ? '收起摘要 ↑' : '展开摘要 ↓';
          expand.setAttribute('aria-expanded', String(expanded));
        }
        updateExpansion();
        const actions = add(element('div', 'hub-reader-article-actions'), expand, mark);
        actions.appendChild(
          url ? link('阅读原文 ↗', url) : element('span', 'hub-reader-meta', '原始链接未提供或不可用')
        );
        add(article, summary, actions);
        feed.appendChild(article);
      });
      global.requestAnimationFrame?.(updateClamps);
      paginate(newsPages, filtered.length, view.newsPage, (page) => {
        view.newsPage = page;
        updateFeed();
      });
    }
    add(
      newsPanel,
      filters,
      feed,
      newsPages,
      element('p', 'hub-reader-boundary', '待读仅保存在当前浏览器，保存文章标识，不缓存正文。')
    );
    updateFeed();
    const knowledgePanel = element('section', 'hub-reader-knowledge');
    knowledgePanel.hidden = view.section !== 'knowledge';
    add(
      knowledgePanel,
      add(
        element('div', 'hub-reader-section-head'),
        element('h3', '', '收录概览'),
        link('进入知识库 ↗', sites.knowledge)
      )
    );
    const stats = element('div', 'hub-reader-knowledge-stats');
    [
      ['本期新增', count(knowledge.added)],
      ['待审', count(knowledge.pending)],
    ].forEach(([label, value]) =>
      add(
        stats,
        add(element('div'), element('b', '', value === null ? '—' : value), element('span', '', label))
      )
    );
    const overview = element('div', 'hub-reader-knowledge-overview');
    const metadata = element('div', 'hub-reader-knowledge-metadata');
    metadata.appendChild(stats);
    if (count(knowledge.pending) > 0 && knowledge.origin !== 'local') {
      metadata.appendChild(
        link(
          '查看待审记录 ↗',
          'https://github.com/insistgang/ai-knowledge-base/tree/main/knowledge/pending_review',
          'hub-reader-review-link'
        )
      );
    }
    overview.appendChild(metadata);
    knowledgePanel.appendChild(overview);
    const dates = element('div', 'hub-reader-dates');
    const localOrigin = knowledge.origin === 'local';
    add(
      dates,
      element('p', '', stamp(knowledge, localOrigin ? '本机归档内容日期' : '云端内容日期')),
      element('p', '', '本机副本日期：' + (day(knowledge.localDate) || '未提供'))
    );
    if (localOrigin)
      dates.appendChild(element('p', 'hub-reader-date-warning', '当前使用本机归档，云端最新状态尚未核验。'));
    if (text(knowledge.error))
      dates.appendChild(element('p', 'hub-reader-date-warning', text(knowledge.error)));
    const cloudDay = day(knowledge.date),
      localDay = day(knowledge.localDate);
    if (!localOrigin && cloudDay && localDay && localDay < cloudDay)
      dates.appendChild(
        element('p', 'hub-reader-date-warning', '本机副本早于云端；以下展示传入的云端收录快照。')
      );
    else if (!localOrigin && cloudDay && localDay && localDay > cloudDay)
      dates.appendChild(
        element('p', 'hub-reader-date-warning', '本机副本日期晚于云端快照，当前无法判定同步状态。')
      );
    metadata.appendChild(dates);
    if (!entries.length)
      knowledgePanel.appendChild(
        empty(
          '收录条目尚未载入',
          localOrigin
            ? '此处只读展示本机归档，云端内容可前往知识库查看。'
            : '此处只读展示知识库快照，最新内容可前往知识库查看。'
        )
      );
    const history = list(knowledge.history)
      .map(record)
      .filter((item) => day(item.date) && count(item.count) !== null)
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-7);
    if (history.length) {
      const chart = element('div', 'hub-reader-history');
      const bars = element('div', 'hub-reader-bars');
      bars.setAttribute('role', 'list');
      bars.setAttribute('aria-label', '最近 ' + history.length + ' 条入库记录');
      const max = Math.max(1, ...history.map((item) => item.count));
      history.forEach((item) => {
        const column = element('div', 'hub-reader-bar-column');
        column.setAttribute('role', 'listitem');
        column.setAttribute('aria-label', item.date + '，新增 ' + item.count + ' 篇');
        const bar = element('span', 'hub-reader-bar');
        bar.style.height = (item.count / max) * 62 + 'px';
        add(
          column,
          element('span', 'hub-reader-bar-count', item.count),
          bar,
          element('span', 'hub-reader-bar-date', item.date.slice(5))
        );
        bars.appendChild(column);
      });
      add(
        chart,
        element('h4', 'hub-reader-chart-title', '最近入库记录'),
        element('p', 'hub-reader-meta', history[0].date + ' — ' + history[history.length - 1].date + ' · 篇'),
        bars
      );
      overview.appendChild(chart);
    } else {
      overview.appendChild(
        add(
          element('div', 'hub-reader-history'),
          element('h4', 'hub-reader-chart-title', '最近入库记录'),
          element('p', 'hub-reader-meta', '暂无可用记录')
        )
      );
    }
    const entryList = element('div', 'hub-reader-entries');
    const knowledgePages = element('div', 'hub-reader-pagination');
    function updateEntries() {
      entryList.replaceChildren();
      view.knowledgePage = Math.min(view.knowledgePage, Math.max(0, Math.ceil(entries.length / 6) - 1));
      entries.slice(view.knowledgePage * 6, (view.knowledgePage + 1) * 6).forEach((item) => {
        const entry = element('article', 'hub-reader-entry');
        const url = safeLink(item.url);
        let source = text(item.source);
        if (!source && url) source = new URL(url).hostname;
        add(
          entry,
          element('p', 'hub-reader-article-meta', source || '来源未提供'),
          element('h4', '', text(item.title)),
          element('p', '', text(item.summary) || '本条收录未提供摘要。')
        );
        add(entry, url ? link('打开原始来源 ↗', url) : link('到知识库查阅 ↗', sites.knowledge));
        entryList.appendChild(entry);
      });
      paginate(
        knowledgePages,
        entries.length,
        view.knowledgePage,
        (page) => {
          view.knowledgePage = page;
          updateEntries();
        },
        6
      );
    }
    add(knowledgePanel, entryList, knowledgePages);
    updateEntries();
    add(
      knowledgePanel,
      element('p', 'hub-reader-boundary', '云端快照与本机副本分别标注；本工作台不回写知识库。')
    );
    add(reading, newsPanel, knowledgePanel);
    add(root, reading);
    view.clamps?.disconnect();
    container.replaceChildren(root);
    if (view.section === 'news' && global.ResizeObserver) {
      view.clamps = new global.ResizeObserver(updateClamps);
      view.clamps.observe(feed);
    }
  }
  global.OpsReader = Object.freeze({ render });
})(window);
