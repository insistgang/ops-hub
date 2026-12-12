const test = require('node:test');
const assert = require('node:assert/strict');
const { metric, setup } = require('../js/hub-motion.js');

function harness(reduce = false) {
  const calls = [],
    events = {},
    memory = new Map(),
    nodes = {};
  const system = {
    matches: reduce,
    addEventListener(name, cb) {
      events.system = cb;
    },
  };
  const make = () => ({
    dataset: {},
    attrs: {},
    setAttribute(key, value) {
      this.attrs[key] = value;
    },
    animate(frames, options) {
      const animation = {
        frames,
        options,
        cancelled: false,
        cancel() {
          this.cancelled = true;
          this.oncancel?.();
        },
      };
      calls.push(animation);
      return animation;
    },
  });
  for (const k of ['tasks', 'english', 'habits']) {
    const arc = make();
    nodes['.glance-band.band-' + k] = {
      ...make(),
      querySelector() {
        return arc;
      },
      arc,
    };
    nodes['.glance-key .band-' + k + ' b'] = make();
  }
  const doc = {
    hidden: false,
    body: { dataset: { hubRoute: 'today' } },
    documentElement: { dataset: {} },
    addEventListener(name, cb) {
      events[name] = cb;
    },
    getElementById(id) {
      return id === 'glance-progress' ? { querySelector: (s) => nodes[s] } : null;
    },
  };
  const win = {
    document: doc,
    addEventListener(name, cb) {
      events[name] = cb;
    },
    matchMedia() {
      return system;
    },
    localStorage: {
      getItem: (k) => memory.get(k),
      setItem: (k, v) => memory.set(k, v),
      removeItem: (k) => memory.delete(k),
    },
  };
  const motion = setup(win);
  const offset = (k) => +nodes['.glance-band.band-' + k].arc.attrs['stroke-dashoffset'];
  const value = (k) => nodes['.glance-key .band-' + k + ' b'].textContent;
  return { motion, offset, value, calls, system, events, doc, win, memory };
}
const state = { day: '2030-03-01', ready: true, available: true, done: 2, total: 4 };
const lesson = { learned: 7, total: 20 };

test('unknown, empty and zero progress are distinct and impossible counts are never painted', () => {
  assert.equal(metric(0, 0).label, '未安排');
  assert.deepEqual(metric(0, 4), { label: '0 / 4', percent: 0 });
  assert.equal(metric(1, 4).percent, 25);
  for (const args of [
    [1, 1, false],
    [1, 0],
    [4, 3],
    [-1, 2],
    [2, Infinity],
    [NaN, 1],
    [3.1, 4],
    ['1', 4],
  ])
    assert.deepEqual(metric(...args), { label: '—', percent: null });
});

test('rings project actual counts, accept reversals and skip redundant animations', () => {
  const { motion, offset, value, calls } = harness();
  motion.checks(state.day, 3, 4, true);
  motion.update(state, lesson);
  assert.deepEqual(['tasks', 'english', 'habits'].map(offset), [50, 65, 25]);
  assert.deepEqual(
    calls.map((a) => a.options.delay),
    [0, 70, 140]
  );
  motion.update(state, lesson);
  assert.equal(calls.length, 3);
  motion.update({ ...state, done: 4 }, lesson);
  assert.equal(offset('tasks'), 0);
  motion.update({ ...state, done: 0 }, lesson);
  assert.equal(offset('tasks'), 100);
  motion.update({ ...state, day: '2030-03-02', ready: false }, null);
  assert.equal(value('habits'), '—');
  assert.equal(value('tasks'), '—');
  assert.equal(value('english'), '—');
  motion.checks('2030-03-02', 1, 4, true);
  assert.equal(offset('habits'), 75);
  motion.checks('2030-03-02', 1, 4, false);
  assert.equal(value('habits'), '—');
});

test('OS and manual settings cancel running effects while the data remains live', () => {
  const { motion, offset, calls, events, system, doc, memory, win } = harness();
  motion.update(state, lesson);
  system.matches = true;
  events.system();
  assert.equal(doc.documentElement.dataset.opsMotion, 'off');
  assert.ok(calls.every((a) => a.cancelled));
  const before = calls.length;
  motion.update({ ...state, done: 1 }, lesson);
  assert.equal(calls.length, before);
  assert.equal(offset('tasks'), 75);
  motion.setQuiet(true);
  assert.deepEqual([...memory.keys()], ['ops_hub_motion']);
  system.matches = false;
  events.system();
  assert.equal(doc.documentElement.dataset.opsMotion, 'off');
  memory.clear();
  events.storage({ key: 'ops_hub_motion' });
  assert.equal(doc.documentElement.dataset.opsMotion, 'on');
  doc.hidden = true;
  events.visibilitychange();
  assert.equal(doc.documentElement.dataset.opsMotion, 'off');
  doc.hidden = false;
  events.visibilitychange();
  win.localStorage.setItem = () => {
    throw Error('blocked');
  };
  assert.equal(motion.setQuiet(true), false);
  assert.equal(doc.documentElement.dataset.opsMotion, 'off');
  motion.update(state, lesson);
  assert.equal(offset('tasks'), 50);
});
