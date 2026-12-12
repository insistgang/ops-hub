/* Motion is progressive enhancement. Counts and navigation never depend on an animation. */
(function (scope) {
  'use strict';
  const preference = 'ops_hub_motion';
  const ease = 'cubic-bezier(.22,.78,.26,1)';
  function metric(done, total, available = true) {
    if (
      !available ||
      !Number.isSafeInteger(done) ||
      !Number.isSafeInteger(total) ||
      done < 0 ||
      total < 0 ||
      done > total
    ) {
      return { label: '—', percent: null };
    }
    if (!total) return { label: '未安排', percent: null };
    return { label: `${done} / ${total}`, percent: (done * 100) / total };
  }
  function setup(win) {
    const doc = win.document;
    const root = doc.documentElement;
    const hero = doc.getElementById('ops-glance');
    const ringBox = doc.getElementById('glance-progress');
    const system = win.matchMedia?.('(prefers-reduced-motion: reduce)');
    const running = new Set();
    const byTarget = new WeakMap();
    const seen = new Map();
    let quiet = false;
    let scheduled = 0;
    let day = '';
    let habits = null;

    const enabled = () => !quiet && !system?.matches && !doc.hidden;
    function stop() {
      for (const animation of running) animation.cancel();
      running.clear();
      if (scheduled) win.cancelAnimationFrame(scheduled);
      scheduled = 0;
      if (hero) {
        hero.style.removeProperty('--glance-x');
        hero.style.removeProperty('--glance-y');
      }
    }
    function sync() {
      root.dataset.opsMotion = enabled() ? 'on' : 'off';
      if (!enabled()) stop();
    }
    function readPreference() {
      try {
        quiet = win.localStorage.getItem(preference) === 'off';
      } catch {
        quiet = false;
      }
      sync();
    }
    function setQuiet(value) {
      quiet = value;
      sync();
      try {
        if (quiet) win.localStorage.setItem(preference, 'off');
        else win.localStorage.removeItem(preference);
        return true;
      } catch {
        return false;
      }
    }
    function animate(target, frames, duration, delay = 0) {
      if (!enabled() || !target?.animate) return;
      byTarget.get(target)?.cancel();
      const effect = target.animate(frames, { duration, delay, easing: ease, fill: 'backwards' });
      byTarget.set(target, effect);
      running.add(effect);
      effect.onfinish = effect.oncancel = () => running.delete(effect);
    }
    function draw(key, value) {
      if (!ringBox) return;
      const band = ringBox.querySelector('.glance-band.band-' + key);
      const label = ringBox.querySelector('.glance-key .band-' + key + ' b');
      if (!band || !label) return;
      const previous = seen.get(key);
      if (previous?.label === value.label) return;
      const arc = band.querySelector('.glance-arc');
      const offset = 100 - (value.percent ?? 0);
      label.textContent = value.label;
      // Update the real end state first so disabled, interrupted or background motion stays correct.
      band.dataset.state = value.percent === null ? 'empty' : value.percent === 100 ? 'complete' : 'active';
      arc.setAttribute('stroke-dashoffset', String(offset));
      seen.set(key, value);
      if (value.percent === null || doc.body.dataset.hubRoute !== 'today') return;
      const old = previous?.percent ?? 0;
      if (old === value.percent) return;
      const first = previous?.percent == null;
      const delay = first ? { tasks: 0, english: 70, habits: 140 }[key] : 0;
      animate(
        arc,
        [{ strokeDashoffset: String(100 - old) }, { strokeDashoffset: String(offset) }],
        first ? 720 : 400,
        delay
      );
      if (!first)
        animate(
          label,
          [
            { transform: 'translateY(3px)', opacity: 0.65 },
            { transform: 'none', opacity: 1 },
          ],
          235
        );
    }
    function update(state, lesson) {
      if (day !== state.day) {
        seen.clear();
        day = state.day;
      }
      draw('tasks', metric(state.done, state.total, state.available && state.ready));
      draw('english', metric(lesson?.learned, lesson?.total, !!lesson?.total));
      draw('habits', metric(habits?.done, habits?.total, habits?.day === day && habits?.valid));
    }
    function checks(date, done, total, valid) {
      habits = { day: date, done, total, valid };
      if (date === day && doc.body.dataset.hubRoute === 'today') draw('habits', metric(done, total, valid));
    }
    function enter(route) {
      const area = doc.getElementById(
        route === 'today' ? 'hub-home' : route === 'plans' ? 'hub-plans' : 'tab-' + route
      );
      if (!area || !enabled()) return;
      if (route === 'today') {
        Array.from(area.querySelectorAll('#day-board .day-panel')).forEach((panel, index) => {
          animate(
            panel,
            [
              { transform: 'translateY(9px)', opacity: 0.68 },
              { transform: 'none', opacity: 1 },
            ],
            280,
            45 * index
          );
        });
      } else {
        animate(
          area,
          [
            { transform: 'translateY(5px)', opacity: 0.78 },
            { transform: 'none', opacity: 1 },
          ],
          215
        );
      }
    }
    function confirm(button) {
      if (!enabled() || !button) return;
      const mark = button.querySelector('svg') || button;
      animate(
        mark,
        [{ transform: 'scale(.72)' }, { transform: 'scale(1.18)', offset: 0.6 }, { transform: 'scale(1)' }],
        285
      );
    }
    function word(target, direction) {
      animate(
        target,
        [
          { transform: `translateX(${direction < 0 ? -9 : 9}px)`, opacity: 0.48 },
          { transform: 'none', opacity: 1 },
        ],
        210
      );
    }
    if (hero) {
      const fine = win.matchMedia?.('(hover: hover) and (pointer: fine)');
      let x = 0,
        y = 0;
      hero.addEventListener(
        'pointermove',
        (event) => {
          if (!enabled() || !fine?.matches || event.pointerType === 'touch') return;
          x = event.clientX;
          y = event.clientY;
          if (scheduled) return;
          scheduled = win.requestAnimationFrame(() => {
            scheduled = 0;
            const rect = hero.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            const unit = (n) => Math.min(0.5, Math.max(-0.5, n - 0.5));
            hero.style.setProperty('--glance-x', unit((x - rect.left) / rect.width) * 46 + 'px');
            hero.style.setProperty('--glance-y', unit((y - rect.top) / rect.height) * 28 + 'px');
          });
        },
        { passive: true }
      );
      hero.addEventListener('pointerleave', () => {
        if (scheduled) win.cancelAnimationFrame(scheduled);
        scheduled = 0;
        hero.style.removeProperty('--glance-x');
        hero.style.removeProperty('--glance-y');
      });
    }
    readPreference();
    system?.addEventListener?.('change', sync);
    doc.addEventListener('visibilitychange', sync);
    win.addEventListener('storage', (event) => {
      if (event.key === null || event.key === preference) readPreference();
    });
    return {
      update,
      checks,
      enter,
      confirm,
      word,
      setQuiet,
      isQuiet: () => quiet,
      reduced: () => !!system?.matches,
    };
  }
  if (typeof module === 'object' && module.exports) module.exports = { metric, setup };
  else scope.OpsMotion = setup(scope);
})(typeof window === 'object' ? window : globalThis);
