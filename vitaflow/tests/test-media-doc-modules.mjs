import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('schedule-system-2.0.html', 'utf8');

assert.ok(html.includes('const mediaDocModules = {'), 'shared media doc module config should exist');
assert.ok(html.includes('function createMediaDoc(moduleName)'), 'shared create helper should exist');
assert.ok(html.includes('function renderMediaDocs(moduleName)'), 'shared render helper should exist');
assert.ok(html.includes('function openMediaDoc(moduleName, id)'), 'shared open helper should exist');
assert.ok(html.includes('function saveMediaDoc(moduleName)'), 'shared save helper should exist');

[
  ['createWriting', "createMediaDoc('writing')"],
  ['renderWritingDocs', "renderMediaDocs('writing')"],
  ['openWritingDoc', "openMediaDoc('writing', id)"],
  ['saveWriting', "saveMediaDoc('writing')"],
  ['createIdeas', "createMediaDoc('ideas')"],
  ['renderIdeasDocs', "renderMediaDocs('ideas')"],
  ['openIdeasDoc', "openMediaDoc('ideas', id)"],
  ['saveIdeas', "saveMediaDoc('ideas')"],
].forEach(([functionName, call]) => {
  const idArg = functionName.startsWith('open') ? 'id' : '';
  assert.ok(
    html.includes(`function ${functionName}(${idArg}) { ${call}; }`),
    `${functionName} should remain as a small compatibility wrapper`
  );
});

for (const retired of ['createLazyy', 'createAds', 'openLazyyDoc', 'openAdsDoc', 'lazyyPage', 'adsPage']) {
  assert.ok(!html.includes(retired), `retired module must be removed: ${retired}`);
}

const template = fs.readFileSync('src/schedule-template.html', 'utf8');
const skillsSkeletonMatch = template.match(/^ {8}<div id="ideas-skills" class="tab-content">\n([\s\S]*?)\n {8}<\/div>/m);
assert.ok(skillsSkeletonMatch, 'template should contain the initial #ideas-skills skeleton');
const skillsSkeletonHtml = skillsSkeletonMatch[1];

const mediaDocsSource = fs.readFileSync('src/modules/media-docs.js', 'utf8');
const mediaPlanningSource = fs.readFileSync('src/modules/media-planning.js', 'utf8');

class MemoryStorage {
  constructor(values = {}) { this.values = { ...values }; }
  getItem(key) { return Object.prototype.hasOwnProperty.call(this.values, key) ? this.values[key] : null; }
  setItem(key, value) { this.values[key] = String(value); }
}

class FakeElement {
  constructor(id, env) {
    this.id = id;
    this._innerHTML = '';
    this.value = '';
    this.dataset = {};
    this.childIds = [];
    this.listeners = {};
    this.env = env;
  }
  get innerHTML() { return this._innerHTML; }
  set innerHTML(value) {
    this._innerHTML = String(value);
    for (const childId of this.childIds) {
      const child = this.env.elements.get(childId);
      if (child) this.env.elements.delete(childId);
    }
    this.childIds = [];
    for (const match of this._innerHTML.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)) {
      const tag = match[0];
      const id = match[1];
      const child = new FakeElement(id, this.env);
      const valueMatch = tag.match(/\bvalue="([^"]*)"/);
      if (valueMatch) child.value = valueMatch[1];
      this.env.elements.set(id, child);
      this.childIds.push(id);
    }
  }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  contains() { return true; }
}

function createMediaContext(initialStorage = {}) {
  const env = { elements: new Map(), storage: new MemoryStorage(initialStorage), alerts: [] };
  const ideasSkills = new FakeElement('ideas-skills', env);
  env.elements.set('ideas-skills', ideasSkills);
  const document = {
    getElementById(id) { return env.elements.get(id) || null; },
  };
  const context = vm.createContext({
    document,
    localStorage: env.storage,
    alert: message => env.alerts.push(message),
    escapeHtml: value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    inlineHandlerArg: value => JSON.stringify(value),
    switchMediaTab() {},
    updateMediaCounts() {},
  });
  vm.runInContext(mediaDocsSource, context);
  vm.runInContext(mediaPlanningSource, context);
  return { env, context, document };
}

// P1-1: openSkillDetail replaces #ideas-skills and destroys #skillsList; renderSkillsList must rebuild it.
{
  const skills = [{ id: 11, name: 'CUDA 笔记', category: 'CUDA', progress: 70, resources: 'docs', notes: '实验结论正文', created: '2026-12-10T08:00:00Z' }];
  const { env, context, document } = createMediaContext({ vitaflow_skills: JSON.stringify(skills) });
  document.getElementById('ideas-skills').innerHTML = skillsSkeletonHtml;
  assert.ok(document.getElementById('skillsList'), 'precondition: #skillsList starts in the list skeleton');

  vm.runInContext('openSkillDetail(11)', context);
  assert.equal(document.getElementById('skillsList'), null, 'editor replaces #skillsList');
  assert.equal(document.getElementById('skillName').value, 'CUDA 笔记');

  vm.runInContext('renderSkillsList()', context);
  const listEl = document.getElementById('skillsList');
  assert.ok(listEl, 'renderSkillsList() must recreate #skillsList after editor view');
  assert.ok(listEl.innerHTML.includes('CUDA 笔记'), 'recreated list must render skill cards');
  assert.ok(listEl.innerHTML.includes('掌握度: 70%'), 'recreated list must render progress');
  const containerHtml = document.getElementById('ideas-skills').innerHTML;
  assert.ok(containerHtml.includes('+ 新建技术笔记'), 'restored skeleton keeps the create button');
  assert.ok(containerHtml.includes('技术栈笔记、实验方法与踩坑方法沉淀'), 'restored skeleton keeps the description');

  vm.runInContext('openSkillDetail(11)', context);
  vm.runInContext('ensureSkillsListContainer()', context);
  assert.equal(
    document.getElementById('ideas-skills').innerHTML.replace(/\s+/g, ' ').trim(),
    skillsSkeletonHtml.replace(/\s+/g, ' ').trim(),
    'restored skeleton must match the initial #ideas-skills template structure'
  );
  vm.runInContext('renderSkillsList()', context);

  // saveSkill() while in editor view must also restore through the shared skeleton logic.
  vm.runInContext('openSkillDetail(11)', context);
  document.getElementById('skillName').value = '更新后的 CUDA 笔记';
  document.getElementById('skillCategory').value = 'GPU';
  document.getElementById('skillProgress').value = '85';
  document.getElementById('skillResources').value = 'new docs';
  document.getElementById('skillNotes').value = 'new notes';
  vm.runInContext('saveSkill(11)', context);
  const savedList = document.getElementById('skillsList');
  assert.ok(savedList, 'saveSkill() must also restore #skillsList');
  assert.ok(savedList.innerHTML.includes('更新后的 CUDA 笔记'));
  assert.ok(env.alerts.includes('技术笔记已保存'));
}

// P2-5: missing or invalid timestamps must not fabricate today's date.
{
  const { context, document } = createMediaContext();
  const missingMeta = vm.runInContext('formatMediaDocMeta({ id: 1, title: "旧文档" }, mediaDocModules.writing)', context);
  assert.equal(missingMeta, '', 'missing created/updated must return empty meta string');
  const invalidMeta = vm.runInContext('formatMediaDocMeta({ id: 2, created: "not-a-date", updated: "also-bad" }, mediaDocModules.writing)', context);
  assert.equal(invalidMeta, '', 'invalid created/updated must return empty meta string');
  const missingIdeasMeta = vm.runInContext('formatMediaDocMeta({ id: 3, title: "旧灵感" }, mediaDocModules.ideas)', context);
  assert.equal(missingIdeasMeta, '', 'ideas without dates must return empty meta string');

  const validMeta = vm.runInContext('formatMediaDocMeta({ created: "2026-05-06T12:00:00Z" }, mediaDocModules.writing)', context);
  assert.ok(validMeta.includes('2026') && !validMeta.includes('Invalid Date'), 'valid created date should still be formatted');

  vm.runInContext(`localStorage.setItem('vitaflow_skills', JSON.stringify([
    { id: 1, name: '无时间笔记', notes: 'n1' },
    { id: 2, name: '坏时间笔记', notes: 'n2', created: 'invalid-date' }
  ]))`, context);
  document.getElementById('ideas-skills').innerHTML = skillsSkeletonHtml;
  vm.runInContext('renderSkillsList()', context);
  const rendered = document.getElementById('skillsList').innerHTML;
  assert.ok(!rendered.includes('Invalid Date'), 'skill list must not render Invalid Date');
  const metaBlocks = [...rendered.matchAll(/<div class="doc-meta">([^<]*)<\/div>/g)].map(m => m[1]);
  assert.deepEqual(metaBlocks, ['', ''], `skills without valid created must render empty meta, got ${JSON.stringify(metaBlocks)}`);
}

console.log('media doc module tests passed');
