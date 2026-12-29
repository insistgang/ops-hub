(function (global) {
  'use strict';

  const STORAGE_KEY = 'ops_hub_reader_v1';
  const MAX_MARKS = 2000;
  const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
  const MAX_IMPORT_RECORDS = 5000;
  const views = new WeakMap();
  let activeView = null;
  const sites = {
    english: 'https://insistgang.top/liuji/#/daily',
    review: 'https://insistgang.top/liuji/#/daily?tab=review',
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
  function githubRepository(value) {
    const raw = text(value);
    if (!raw || /[\s\u0000-\u001f\u007f\\]/.test(raw)) return null;
    const match = /^https:\/\/github\.com\/([a-z0-9-]{1,39})\/([a-z0-9._-]{1,100})\/?(?:[?#][\s\S]*)?$/i.exec(raw);
    if (!match || match[2] === '.' || match[2] === '..') return null;
    try {
      const parsed = new URL(raw);
      if (
        parsed.protocol !== 'https:' ||
        parsed.hostname !== 'github.com' ||
        parsed.port ||
        parsed.username ||
        parsed.password
      ) return null;
      const owner = match[1].toLowerCase();
      const name = match[2].toLowerCase();
      return {
        url: `https://github.com/${owner}/${name}`,
        name: `${owner}/${name}`,
      };
    } catch (_) {
      return null;
    }
  }
  function repeatsSummary(title, summary, repository) {
    const cleanTitle = text(title).normalize('NFKC').replace(/\s+/g, ' ').toLowerCase();
    const cleanSummary = text(summary).normalize('NFKC').replace(/\s+/g, ' ').toLowerCase();
    const prefix = cleanTitle.split(':',1)[0];
    const intro = cleanTitle.includes(':') && [repository, repository.split('/')[1]].includes(prefix)
      ? cleanTitle.slice(prefix.length + 1).trim() : cleanTitle;
    return intro.length >= 12 && cleanSummary.startsWith(intro);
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
  function lessonRows(english) {
    const source = Array.isArray(english.lessons) ? english.lessons : [english];
    return source
      .map((item) => record(item))
      .filter((item) => day(item.date))
      .map((item) => ({
        ...item,
        date: day(item.date),
        words: list(item.words).map(record).filter((word) => text(word.word)),
      }))
      .filter((item) => item.words.length > 0)
      .sort((a, b) => b.date.localeCompare(a.date));
  }
  function wordKeys(lesson) {
    return lesson.words.map((item) =>
      hash([day(lesson.date), text(item.word), text(item.definition_cn)].join('\u001f'))
    );
  }
  function editionOf(lesson) {
    return hash(wordKeys(lesson).join(','));
  }
  function selectedLesson(lessons, state) {
    if (!lessons.length) return null;
    const savedEdition = state?.cursor?.edition;
    return lessons.find((lesson) => editionOf(lesson) === savedEdition) || lessons[0];
  }
  function progressFor(data, state) {
    const english = record(record(data).english);
    const lessons = lessonRows(english);
    const lesson = selectedLesson(lessons, state);
    if (!lesson) return null;
    const keys = wordKeys(lesson);
    const edition = editionOf(lesson);
    const index =
      state?.cursor?.edition === edition
        ? Math.min(state.cursor.index, lesson.words.length - 1)
        : 0;
    const learned = new Set(keys.filter((key) => list(state?.learned).includes(key))).size;
    return {
      date: lesson.date,
      total: lesson.words.length,
      learned,
      index,
      word: text(lesson.words[index]?.word),
      readingCount: new Set(list(state?.reading)).size,
    };
  }
  function stateFingerprint(state) {
    return JSON.stringify({
      learned: [...list(state?.learned)].sort(),
      reading: [...list(state?.reading)].sort(),
      cursor: state?.cursor ? { edition: state.cursor.edition, index: state.cursor.index } : null,
    });
  }
  function validProgressRecord(item) {
    return !!item && typeof item === 'object' && !Array.isArray(item) &&
      day(item.learned) && day(item.due) && Array.isArray(item.reviewed) &&
      item.reviewed.every((value) => !!day(value)) &&
      typeof item.interval === 'number' && Number.isFinite(item.interval) && item.interval >= 0 &&
      (item.stage === undefined || (Number.isInteger(item.stage) && item.stage >= 0 && item.stage <= 6));
  }
  function dailyWordIndex(lessons) {
    const index = new Map();
    for (const lesson of lessons) {
      for (const word of lesson.words) {
        const id = text(word.id);
        if (!id) continue;
        const separator = id.indexOf(':');
        if (separator <= 0 || day(id.slice(0, separator)) !== lesson.date || !id.slice(separator + 1)) continue;
        const mark = hash([lesson.date, text(word.word), text(word.definition_cn)].join('\u001f'));
        if (index.has(id) && index.get(id) !== mark) throw new Error('当前词库存在重复词条标识，无法安全匹配。');
        index.set(id, mark);
      }
    }
    return index;
  }
  function vocabularyFingerprint(lessons) {
    const pairs = [];
    for (const lesson of lessons) {
      const keys = wordKeys(lesson);
      lesson.words.forEach((word, index) => {
        if (text(word.id)) pairs.push(text(word.id) + ':' + keys[index]);
      });
    }
    return hash(pairs.sort().join('\u001f'));
  }
  function prepareImportState(view) {
    if (!Object.hasOwn(view, 'importPreview')) view.importPreview = null;
    if (!Object.hasOwn(view, 'importStatus')) view.importStatus = '';
    if (!Number.isSafeInteger(view.importReadToken)) view.importReadToken = 0;
  }
  function parseDailyBackup(raw, lessons, learned) {
    let payload;
    try {
      payload = JSON.parse(raw);
    } catch (_) {
      throw new Error('文件不是有效 JSON；未修改 OPS 记录。');
    }
    if (
      !payload || typeof payload !== 'object' || Array.isArray(payload) ||
      payload.app !== 'liuji' || payload.version !== 1 ||
      typeof payload.exportedAt !== 'string' || !Number.isFinite(Date.parse(payload.exportedAt)) ||
      !payload.dailyRecords || typeof payload.dailyRecords !== 'object' || Array.isArray(payload.dailyRecords)
    ) throw new Error('备份格式不受支持；请从六级原站导出 JSON 备份。');

    const records = Object.entries(payload.dailyRecords);
    if (records.length > MAX_IMPORT_RECORDS) throw new Error('备份记录数量超出安全上限；未修改 OPS 记录。');
    for (const [id, item] of records) {
      const split = id.indexOf(':');
      if (split <= 0 || !day(id.slice(0, split)) || !id.slice(split + 1) || !validProgressRecord(item))
        throw new Error('备份含有损坏的学习记录；未修改 OPS 记录。');
    }

    const byId = dailyWordIndex(lessons);
    const targets = new Set();
    let matched = 0;
    let ignored = 0;
    for (const [id] of records) {
      const mark = byId.get(id);
      if (mark) {
        matched += 1;
        targets.add(mark);
      } else ignored += 1;
    }
    const existing = new Set(learned);
    const added = [...targets].filter((mark) => !existing.has(mark));
    if (new Set([...existing, ...targets]).size > MAX_MARKS)
      throw new Error('合并后会超过本机标记上限；未修改 OPS 记录。');
    return { hashes: [...targets], matched, added: added.length, ignored, already: targets.size - added.length };
  }
  function emitProgress(view) {
    if (typeof global.dispatchEvent !== 'function' || typeof global.CustomEvent !== 'function') return;
    const progress = progressFor(view.data, view.state);
    if (!progress) return;
    // Keep task consumers on counts and position only; do not send word or definition text.
    const { date, total, learned, index, readingCount } = progress;
    global.dispatchEvent(
      new global.CustomEvent('ops:reader-progress', {
        detail: { date, total, learned, index, readingCount },
      })
    );
  }
  function renderImportPanel(study, view, lessons, redraw) {
    if (!lessons.length) return;
    prepareImportState(view);
    const details = element('details', 'hub-reader-import');
    details.open = !!view.importStatus || !!view.importPreview;
    const summary = element('summary', '', '导入六级原站进度');
    const instructions = element(
      'p',
      'hub-reader-import-help',
      '仅合并原站中已开始学习的词条为本机“已学”标记；不导入原站复习日期、间隔或界面偏好，也不修改原站。文件只在此浏览器本地读取，不会上传。'
    );
    const steps = element(
      'p',
      'hub-reader-import-help',
      '导出方法：打开六级原站 → 个人中心 → 学习记录备份与跨设备同步 → 导出 JSON 备份，然后在此选择该文件。'
    );
    const fileLabel = element('label', 'hub-reader-import-file-label', '选择 JSON 备份');
    const file = element('input', 'hub-reader-import-file');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.setAttribute('aria-label', '选择六级原站 JSON 备份文件');
    fileLabel.appendChild(file);
    const status = element('p', 'hub-reader-import-status', view.importStatus);
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    status.hidden = !view.importStatus;
    const preview = element('div', 'hub-reader-import-preview');
    preview.setAttribute('role', 'group');
    preview.setAttribute('aria-label', '进度导入预览');
    preview.hidden = !view.importPreview;
    if (view.importPreview) {
      const counts = view.importPreview;
      preview.appendChild(
        element(
          'p',
          '',
          `匹配 ${counts.matched} 项 · 新增 ${counts.added} 个 OPS 已学标记 · 忽略 ${counts.ignored} 项（不在当前词库） · 已存在 ${counts.already} 项`
        )
      );
      const confirm = button('确认合并', () => commitImport(), 'hub-reader-button hub-reader-import-confirm');
      const cancel = button('取消', () => cancelImport(), 'hub-reader-button hub-reader-import-cancel');
      add(preview, confirm, cancel);
    }
    file.addEventListener('change', async () => {
      const token = ++view.importReadToken;
      view.importPreview = null;
      view.importStatus = '';
      const selected = file.files?.[0];
      if (!selected) {
        redraw();
        return;
      }
      if (Number.isFinite(selected.size) && selected.size > MAX_IMPORT_BYTES) {
        fail('备份文件超过 2 MiB 安全上限；未修改 OPS 记录。');
        return;
      }
      let snapshot;
      try {
        snapshot = readSnapshot();
      } catch (error) {
        fail(error.message);
        return;
      }
      details.open = true;
      status.hidden = false;
      status.textContent = '正在本机读取 JSON 文件…';
      try {
        if (typeof selected.text !== 'function') throw new Error('此浏览器无法本地读取所选文件；未修改 OPS 记录。');
        const raw = await selected.text();
        if (token !== view.importReadToken) return;
        if (typeof raw !== 'string' || raw.length > MAX_IMPORT_BYTES)
          throw new Error('备份文件超过 2 MiB 安全上限；未修改 OPS 记录。');
        const current = readSnapshot();
        if (current.raw !== snapshot.raw || current.fingerprint !== snapshot.fingerprint)
          throw new Error('读取期间 OPS 记录发生变化；未写入，请重新选择备份。');
        const counts = parseDailyBackup(raw, lessons, snapshot.state.learned);
        view.importPreview = {
          ...counts,
          capturedRaw: snapshot.raw,
          capturedFingerprint: snapshot.fingerprint,
          vocabulary: vocabularyFingerprint(lessons),
        };
        view.importStatus = '';
        redraw();
      } catch (error) {
        if (token !== view.importReadToken) return;
        fail(error.message || '读取备份文件失败；OPS 旧记录保持不变。');
      }
    });
    add(details, summary, instructions, steps, fileLabel, status, preview);
    study.appendChild(details);

    function readSnapshot() {
      let raw;
      try {
        raw = global.localStorage.getItem(STORAGE_KEY);
      } catch (_) {
        throw new Error('无法读取 OPS 本机记录；未修改任何数据。');
      }
      const persisted = loadState();
      if (persisted.blocked || view.state.blocked)
        throw new Error('OPS 本机记录无法安全读取；原记录已保留，未执行导入。');
      const fingerprint = stateFingerprint(persisted);
      if (stateFingerprint(view.state) !== fingerprint)
        throw new Error('OPS 页面中有尚未保存或刚变更的记录；请刷新后重新预览。');
      return { raw, state: persisted, fingerprint };
    }
    function fail(message) {
      view.importPreview = null;
      view.importStatus = message;
      details.open = true;
      redraw();
    }
    function cancelImport() {
      view.importReadToken += 1;
      view.importPreview = null;
      view.importStatus = '已取消；没有写入 OPS 记录。';
      redraw();
    }
    function commitImport() {
      const pending = view.importPreview;
      if (!pending) return;
      let latestRaw;
      try {
        latestRaw = global.localStorage.getItem(STORAGE_KEY);
      } catch (_) {
        fail('无法复核 OPS 本机记录；未写入任何数据。');
        return;
      }
      if (latestRaw !== pending.capturedRaw) {
        fail('预览后 OPS 记录已变化；为保留新记录，本次未写入，请重新选择备份。');
        return;
      }
      let current;
      try {
        current = readSnapshot();
      } catch (error) {
        fail(error.message);
        return;
      }
      if (current.raw !== pending.capturedRaw || current.fingerprint !== pending.capturedFingerprint) {
        fail('预览后 OPS 记录已变化；为保留新记录，本次未写入，请重新选择备份。');
        return;
      }
      const latestLessons = lessonRows(record(view.data?.english));
      if (vocabularyFingerprint(latestLessons) !== pending.vocabulary) {
        fail('预览后词库发生变化；本次未写入，请重新选择备份。');
        return;
      }
      const merged = [...new Set([...current.state.learned, ...pending.hashes])];
      if (merged.length > MAX_MARKS) {
        fail('合并后会超过本机标记上限；未修改 OPS 记录。');
        return;
      }
      if (pending.added > 0) {
        const next = {
          ...current.state,
          learned: merged,
          reading: [...current.state.reading],
          cursor: current.state.cursor ? { ...current.state.cursor } : null,
          notice: '',
          blocked: false,
        };
        if (!saveState(next)) {
          view.state.notice = next.notice;
          fail('浏览器未能写入 OPS 记录；旧记录保持不变，导入未完成。');
          return;
        }
        view.state = next;
      } else view.state = current.state;
      view.importPreview = null;
      view.importStatus = `合并完成：匹配 ${pending.matched} 项，新增 ${pending.added} 个已学标记，忽略 ${pending.ignored} 项，已存在 ${pending.already} 项。`;
      redraw();
      emitProgress(view);
    }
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
    if (state.blocked) return false;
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
      return true;
    } catch (_) {
      state.notice = '浏览器未能保存练习记录；本次操作仅在当前页面有效。';
      return false;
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
    prepareImportState(view);
    activeView = view;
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
      lessons = lessonRows(record(data.english)),
      lesson = selectedLesson(lessons, view.state),
      words = lesson ? lesson.words : [],
      keys = lesson ? wordKeys(lesson) : [],
      edition = lesson ? editionOf(lesson) : '',
      selectedEnglish = lesson
        ? { ...english, ...lesson, updatedAt: lesson.updatedAt || (lesson.date === english.date ? english.updatedAt : null) }
        : english,
      originalNews = record(data.news),
      editions = list(originalNews.editions).filter((item) => day(item?.date) && Array.isArray(item.items)),
      news = editions.find((item) => item.date === view.newsDate) || originalNews,
      knowledge = record(data.knowledge);
    const allNews = view.newsDate === 'all' && editions.length > 0;
    const articles = (allNews ? editions.flatMap((edition) => edition.items.map((row) =>
      ({ ...record(row), editionDate: edition.date }))) : list(news.items))
      .map(record)
      .filter((item) => text(item.title));
    const catalog = list(knowledge.catalog).map(record).filter((item) => text(item.title));
    const entries = (catalog.length ? catalog : list(knowledge.items))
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
            knowledge: '搜索已收录的技术文章，按日期查看来源和摘要。',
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
        link('六级原站 ↗', sites.english),
        link('到期复习 ↗', sites.review)
      )
    );
    const imageUrl = safeImage(selectedEnglish.image);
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
    add(visual, element('figcaption', 'hub-reader-meta', stamp(selectedEnglish, '内容日期')));
    if (text(english.error)) visual.appendChild(element('p', 'hub-reader-boundary', text(english.error)));
    const study = element('div', 'hub-reader-study');
    let wordIndex = keys.indexOf(view.wordId);
    if (wordIndex < 0)
      wordIndex =
        view.state.cursor && view.state.cursor.edition === edition
          ? Math.min(view.state.cursor.index, Math.max(0, words.length - 1))
          : 0;
    view.edition = edition;
    view.lessonDate = lesson?.date || '';
    view.wordId = keys[wordIndex] || '';

    if (lessons.length > 1) {
      const course = element('div', 'hub-reader-course');
      course.setAttribute('aria-label', '每日词表课程选择');
      const older = button('← 上一期', () => chooseLesson(lessons[Math.min(lessons.length - 1, lessons.indexOf(lesson) + 1)]), 'hub-reader-button hub-reader-course-step');
      older.disabled = lessons.indexOf(lesson) >= lessons.length - 1;
      const newer = button('下一期 →', () => chooseLesson(lessons[Math.max(0, lessons.indexOf(lesson) - 1)]), 'hub-reader-button hub-reader-course-step');
      newer.disabled = lessons.indexOf(lesson) <= 0;
      const selectLabel = element('label', 'hub-reader-course-label', '日期');
      const select = element('select', 'hub-reader-course-select');
      select.setAttribute('aria-label', '选择每日词表日期');
      for (const item of lessons) {
        const number = text(item.title).match(/第\s*\d+\s*期/);
        const option = element('option', '', item.date + (number ? ' · ' + number[0] : ''));
        option.title = text(item.title) || item.date;
        option.value = item.date;
        if (item.date === lesson?.date) option.setAttribute('selected', 'selected');
        select.appendChild(option);
      }
      select.value = lesson?.date || '';
      selectLabel.appendChild(select);
      const latest = button('回到最新一期', () => chooseLesson(lessons[0]), 'hub-reader-button hub-reader-course-latest');
      latest.disabled = lessons.indexOf(lesson) <= 0;
      select.addEventListener('change', (event) => {
        chooseLesson(lessons.find((item) => item.date === day(event.target.value)));
      });
      add(course, older, selectLabel, newer, latest);
      study.appendChild(course);

      function chooseLesson(nextLesson) {
        if (!nextLesson) return;
        const nextEdition = editionOf(nextLesson);
        view.state.cursor = { edition: nextEdition, index: 0 };
        view.wordId = '';
        saveState(view.state);
        emitProgress(view);
        redraw();
      }
    }


    if (words.length) {
      const search = element('input', 'hub-reader-search');
      search.type = 'search';
      search.placeholder = '查找单词或释义';
      search.setAttribute('aria-label', '查找当前词表的单词或释义');
      const results = element('div', 'hub-reader-search-results');
      results.hidden = true;
      function updateSearch() {
        const query = text(search.value).toLocaleLowerCase();
        results.replaceChildren();
        results.hidden = !query;
        if (!query) return;
        const matches = words
          .map((item, index) => ({ item, index }))
          .filter(({ item }) =>
            [item.word, item.definition_cn].some((value) => text(value).toLocaleLowerCase().includes(query))
          );
        if (!matches.length) {
          results.appendChild(element('p', 'hub-reader-search-empty', '没有找到匹配词条'));
          return;
        }
        matches.slice(0, 12).forEach(({ item, index }) => {
          const result = button(
            [text(item.word), text(item.definition_cn)].filter(Boolean).join(' · '),
            () => {
              wordIndex = index;
              view.wordId = keys[index];
              view.state.cursor = { edition, index: wordIndex };
              saveState(view.state);
              emitProgress(view);
              redraw();
            },
            'hub-reader-search-result'
          );
          results.appendChild(result);
        });
      }
      search.addEventListener('input', updateSearch);
      add(study, search, results);
    }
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
      const memory = element('p', 'hub-reader-memory');
      let showMemory = false;
      const memoryButton = button('查看记忆提示 ＋', () => {
        showMemory = !showMemory;
        updateWord();
      }, 'hub-reader-memory-toggle');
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
      add(content, word, phonetic, definition, meaning, memoryButton, memory);
      const learned = button(
        '',
        () => {
          view.state.cursor = { edition, index: wordIndex };
          toggleMark(view.state, 'learned', keys[wordIndex]);
          updateWord();
          if (!view.state.notice && view.state.learned.includes(keys[wordIndex])) global.OpsMotion?.confirm(learned);
          syncStatus();
          emitProgress(view);
        },
        'hub-reader-learn'
      );
      const progress = element('span');
      const meter = element('progress');
      meter.max = words.length;
      meter.setAttribute('aria-label', '本期工作台独立本机练习进度');
      function updateWord() {
        const current = words[wordIndex];
        view.wordId = keys[wordIndex];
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
        const marked = view.state.learned.includes(keys[wordIndex]);
        learned.textContent = marked ? '已学 · 取消标记 ✓' : '标记已学 ＋';
        learned.setAttribute('aria-pressed', String(marked));
        const total = new Set(keys.filter((key) => view.state.learned.includes(key))).size;
        progress.textContent = '本期已学 ' + total + ' / ' + words.length;
        meter.value = total;
        const memoryText = text(current.memory);
        memoryButton.hidden = !memoryText;
        memory.hidden = !showMemory || !memoryText;
        memory.textContent = memoryText;
        memoryButton.textContent = showMemory ? '收起记忆提示 −' : '查看记忆提示 ＋';
        memoryButton.setAttribute('aria-expanded', String(showMemory));
      }
      function move(step) {
        wordIndex = (wordIndex + step + words.length) % words.length;
        view.state.cursor = { edition, index: wordIndex };
        saveState(view.state);
        showMemory = false;
        updateWord();
        global.OpsMotion?.word(content, step);
        syncStatus();
        emitProgress(view);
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
    renderImportPanel(study, view, lessons, redraw);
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
        element('p', 'hub-reader-meta', allNews ? '全部日报 · ' + editions.length + ' 期' : stamp(news, '内容日期')),
        articleCount
      )
    );
    const editionBar = element('div', 'hub-reader-archive-head');
    if (editions.length > 1) {
      const choose = element('select', 'hub-reader-editions');
      choose.setAttribute('aria-label', '选择 AI 日报日期');
      const allOption = element('option', '', '全部日期');
      allOption.value = 'all';
      choose.appendChild(allOption);
      editions.forEach((item) => {
        const option = element('option', '', item.date + ' · ' + item.items.length + ' 条');
        option.value = item.date;
        choose.appendChild(option);
      });
      choose.value = allNews ? 'all' : news.date;
      choose.addEventListener('change', () => {
        if (choose.value !== 'all' && !editions.some((item) => item.date === choose.value)) return;
        view.newsDate = choose.value === originalNews.date ? '' : choose.value;
        view.newsPage = 0;
        view.category = '';
        view.pendingOnly = false;
        redraw();
        container.querySelector('.hub-reader-editions')?.focus();
      });
      add(editionBar, element('span', 'hub-reader-meta', '历史日报'), choose);
    }
    const newsSearch = element('input', 'hub-reader-catalog-search');
    newsSearch.type = 'search';
    newsSearch.placeholder = '搜索资讯、摘要或来源';
    newsSearch.setAttribute('aria-label', '搜索资讯');
    newsSearch.value = view.newsQuery || '';
    newsSearch.addEventListener('input', () => {
      view.newsQuery = newsSearch.value;
      view.newsPage = 0;
      updateFeed();
    });
    add(editionBar, newsSearch, link('打开独立日报 ↗', 'https://news.insistgang.top/'));
    newsPanel.appendChild(editionBar);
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
      return hash(safeLink(item.url) || [text(item.title), text(item.source), day(item.editionDate || news.date)].join('\u001f'));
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
      const terms = newsSearch.value.normalize('NFKC').trim().toLowerCase().split(/\s+/);
      const filtered = articles.filter(
        (item) =>
          terms.every((part) => [item.title, item.summary, item.source, item.category].map(text).join(' ').normalize('NFKC').toLowerCase().includes(part)) &&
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
        const meta = [day(item.editionDate), text(item.category) || '未分类', text(item.source)].filter(Boolean).join(' · ');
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
      const chart = element('details', 'hub-reader-history');
      chart.open = !global.matchMedia?.('(max-width: 760px)').matches;
      chart.appendChild(element('summary', 'hub-reader-chart-title', '最近入库记录'));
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
    const archiveBar = element('div', 'hub-reader-archive-head');
    const archiveSearch = element('input', 'hub-reader-catalog-search');
    archiveSearch.type = 'search';
    archiveSearch.value = view.knowledgeQuery || '';
    archiveSearch.placeholder = '搜索文章、标签或来源';
    archiveSearch.setAttribute('aria-label', '搜索技术知识库');
    const archiveDay = element('select', 'hub-reader-editions');
    archiveDay.setAttribute('aria-label', '按收录日期筛选');
    const options = [...new Set(entries.map((item) => day(item.date)).filter(Boolean))].sort().reverse();
    for (const date of ['', ...options]) {
      const option = element('option', '', date || '全部日期');
      option.value = date;
      archiveDay.appendChild(option);
    }
    archiveDay.value = options.includes(view.knowledgeDay) ? view.knowledgeDay : '';
    const archiveResult = element('span', 'hub-reader-meta');
    archiveResult.setAttribute('role', 'status');
    if (catalog.length) {
      add(archiveBar, archiveSearch, archiveDay, archiveResult);
      knowledgePanel.appendChild(archiveBar);
    }
    function filterArchive() {
      view.knowledgeDay = archiveDay.value;
      view.knowledgeQuery = archiveSearch.value;
      view.knowledgePage = 0;
      updateEntries();
    }
    archiveSearch.addEventListener('input', filterArchive);
    archiveDay.addEventListener('change', filterArchive);
    function updateEntries() {
      entryList.replaceChildren();
      const terms = archiveSearch.value.normalize('NFKC').trim().toLowerCase().split(/\s+/);
      const matches = catalog.length ? entries.filter((row) => {
        if (archiveDay.value && row.date !== archiveDay.value) return false;
        const fields = [row.title, row.summary, row.source, ...list(row.tags)].map(text).join(' ').normalize('NFKC').toLowerCase();
        return terms.every((part) => fields.includes(part));
      }) : entries;
      archiveResult.textContent = matches.length + ' / ' + entries.length + ' 篇';
      if (catalog.length && !matches.length) {
        entryList.appendChild(element('p', 'hub-reader-meta', '没有匹配的文章，请调整时间或关键词。'));
      }
      view.knowledgePage = Math.min(view.knowledgePage, Math.max(0, Math.ceil(matches.length / 6) - 1));
      matches.slice(view.knowledgePage * 6, (view.knowledgePage + 1) * 6).forEach((item) => {
        const entry = element('article', 'hub-reader-entry');
        const url = safeLink(item.url);
        const repository = catalog.length ? githubRepository(item.url) : null;
        const summaryText = text(item.summary) || '本条收录未提供摘要。';
        const displayTitle = repository && repeatsSummary(item.title, summaryText, repository.name) ? repository.name : text(item.title);
        let source = text(item.source);
        if (!source && url) source = new URL(url).hostname;
        add(
          entry,
          element('p', 'hub-reader-article-meta', [day(item.date), source || '来源未提供', ...list(item.tags).map(text).slice(0, 3)].filter(Boolean).join(' · ')),
          element('h4', '', displayTitle),
          element('p', 'hub-reader-entry-summary' + (repository ? ' hub-reader-entry-summary--repository' : ''), summaryText)
        );
        const actions = element('div', 'hub-reader-entry-actions');
        if (repository) {
          actions.appendChild(
            link('阅读分析 ↗', sites.knowledge + '#read=' + encodeURIComponent(repository.url))
          );
          actions.appendChild(link('打开原始仓库 ↗', url));
        } else {
          actions.appendChild(url ? link('打开原始来源 ↗', url) : link('到知识库查阅 ↗', sites.knowledge));
        }
        entry.appendChild(actions);
        entryList.appendChild(entry);
      });
      paginate(
        knowledgePages,
        matches.length,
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
  function selectLesson(container, rawData, date) {
    if (!container || typeof container.appendChild !== 'function') return false;
    const sources = record(rawData);
    const english = record(sources.english);
    const lesson = lessonRows(english).find((item) => item.date === day(date));
    if (!lesson) return false;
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
    view.section = 'english';
    view.data = sources.news?.private && list(sources.knowledge?.publicReading).length
      ? {
          ...sources,
          news: {
            publicReading: true,
            date: sources.knowledge.date,
            updatedAt: sources.knowledge.updatedAt,
            items: list(sources.knowledge.publicReading),
          },
        }
      : sources;
    view.state.cursor = { edition: editionOf(lesson), index: 0 };
    view.wordId = '';
    activeView = view;
    saveState(view.state);
    paint(container, view);
    emitProgress(view);
    return true;
  }
  function getProgress(data) {
    const sameData = activeView && (activeView.data === data || activeView.data?.english === data?.english);
    return progressFor(data, sameData ? activeView.state : loadState());
  }
  global.OpsReader = Object.freeze({ render, getProgress, selectLesson });
})(window);
