import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('src/app.js', 'utf8');

class FakeStorage {
  constructor(initial) {
    this.store = { ...initial };
  }

  getItem(key) {
    return Object.prototype.hasOwnProperty.call(this.store, key) ? this.store[key] : null;
  }

  setItem(key, value) {
    this.store[key] = String(value);
  }
}

const start = source.indexOf('function deleteDeepseekCategory(');
const end = source.indexOf('function renderDeepSeekDocs(', start);
assert.notEqual(start, -1, 'deleteDeepseekCategory should exist');
assert.notEqual(end, -1, 'renderDeepSeekDocs boundary should exist');

const storage = new FakeStorage({
  vitaflow_deepseek_categories: JSON.stringify([
    { id: 'a', name: 'A' },
    { id: 'b', name: 'B' },
  ]),
  vitaflow_deepseek_docs: JSON.stringify([
    { id: 'doc-a', category: 'a' },
    { id: 'doc-b', category: 'b' },
  ]),
});
let confirmCalls = 0;
let renderCalls = 0;
const context = vm.createContext({
  localStorage: storage,
  deepseekCurrentCategory: 'a',
  document: { getElementById: () => ({ textContent: '' }) },
  console,
  confirm() {
    confirmCalls++;
    return true;
  },
  renderDeepSeekCategories() {
    renderCalls++;
  },
  renderDeepSeekDocs() {
    renderCalls++;
  },
});

vm.runInContext(source.slice(start, end), context);
vm.runInContext("deleteDeepseekCategory('missing')", context);

assert.deepEqual(
  JSON.parse(storage.getItem('vitaflow_deepseek_categories')),
  [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
  'a missing category id must not delete an existing category'
);
assert.deepEqual(
  JSON.parse(storage.getItem('vitaflow_deepseek_docs')),
  [{ id: 'doc-a', category: 'a' }, { id: 'doc-b', category: 'b' }],
  'a missing category id should be a no-op for docs'
);
assert.equal(confirmCalls, 0, 'a missing category should not open a destructive confirmation');
assert.equal(renderCalls, 0, 'a missing category should not trigger rerenders');

vm.runInContext("deleteDeepseekCategory('a')", context);
assert.deepEqual(JSON.parse(storage.getItem('vitaflow_deepseek_categories')), [{ id: 'b', name: 'B' }]);
assert.deepEqual(
  JSON.parse(storage.getItem('vitaflow_deepseek_docs')),
  [{ id: 'doc-a', category: null }, { id: 'doc-b', category: 'b' }],
  'deleting a category unlinks its docs instead of deleting them'
);
assert.equal(confirmCalls, 1);
assert.equal(renderCalls, 2);
assert.equal(context.deepseekCurrentCategory, null, 'active category reset when deleted');

for (const retired of ['deleteLearningCategory', 'deleteReadingCategory', 'deleteFilmCategory', 'deleteLiteratureCategory']) {
  assert.ok(!source.includes(`function ${retired}(`), `retired category handler must be removed: ${retired}`);
}

console.log('category deletion tests passed');
