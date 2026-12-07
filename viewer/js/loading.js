// The loading screen (round 13, Ben 2026-12-04: "make a loading screen for while everything is loading in").
// The splash itself is plain HTML in index.html, so it shows before any script has loaded. This drives it: anything
// that loads registers a STAGE with a weight, reports its progress (0..1, with a line of detail) and says when it is
// done; the bar and the tower's four polygons (32, 16, 8 and 4 sides, drawn in turn, then the point at the centre)
// follow the weighted total. finish() fades the splash out; fail() keeps it up with the error and a way in anyway.
export class Loading {
  constructor() {
    this.el = document.getElementById('splash');
    this.stages = []; this.t0 = performance.now(); this.done = false; this._raf = 0;
    if (!this.el) return;
    this.bar = this.el.querySelector('.splash-bar > div');
    this.line = this.el.querySelector('.splash-line');
    this.list = this.el.querySelector('.splash-steps');
    this.polys = [...this.el.querySelectorAll('.splash-mark .poly')];
    this.dot = this.el.querySelector('.splash-mark .dot');
    this.timer = setInterval(() => this.draw(), 250);
  }

  // a stage: { progress(p, detail), done(detail), fail(err) }
  stage(name, weight = 1) {
    const s = { name, weight, p: 0, detail: '', state: 'wait', li: null, t0: 0, t1: 0 };
    const now = () => (performance.now() - this.t0) / 1000;
    if (this.list) { s.li = document.createElement('li'); this.list.appendChild(s.li); }
    this.stages.push(s);
    const api = {
      rec: s,
      start: (detail = '') => { if (s.state === 'wait') { s.state = 'run'; s.t0 = now(); } s.detail = detail; this.queue(); return api; },
      progress: (p, detail) => { if (s.state === 'wait') s.t0 = now(); s.state = 'run'; s.p = Math.max(s.p, Math.min(1, p)); if (detail !== undefined) s.detail = detail; this.queue(); },
      done: (detail) => { if (!s.t0) s.t0 = now(); s.t1 = now(); s.state = 'done'; s.p = 1; if (detail !== undefined) s.detail = detail; this.queue(); },
      skip: (detail = 'skipped') => { s.state = 'skip'; s.p = 1; s.detail = detail; this.queue(); },
      fail: (err) => { s.state = 'fail'; s.p = 1; s.detail = String(err?.message || err); this.queue(); },
    };
    this.queue();
    return api;
  }

  // wrap a promise as a stage
  track(name, weight, promise) {
    const st = this.stage(name, weight).start();
    return promise.then(v => { if (v === false) st.skip('not found'); else st.done(); return v; }, e => { st.fail(e); throw e; });
  }

  // seconds each stage took (from its start to done), and the total
  report() { const o = {}; for (const s of this.stages) o[s.name] = s.t1 ? +(s.t1 - s.t0).toFixed(2) : s.state; o.total = +((performance.now() - this.t0) / 1000).toFixed(2); return o; }

  get fraction() {
    let w = 0, s = 0; for (const st of this.stages) { w += st.weight; s += st.weight * st.p; }
    return w ? s / w : 0;
  }

  queue() { if (!this._raf) this._raf = requestAnimationFrame(() => { this._raf = 0; this.draw(); }); }

  draw() {
    if (!this.el || this.done) return;
    const f = this.fraction;
    if (this.bar) this.bar.style.width = `${(f * 100).toFixed(1)}%`;
    // the four polygons draw in turn, outermost first
    this.polys.forEach((p, i) => { const q = Math.min(1, Math.max(0, f * 4 - i)); p.style.strokeDashoffset = String(1 - q); });
    if (this.dot) this.dot.style.opacity = f >= 0.999 ? '1' : '0';
    const run = this.stages.find(s => s.state === 'run') || this.stages.find(s => s.state === 'wait');
    const secs = ((performance.now() - this.t0) / 1000).toFixed(0);
    if (this.line) this.line.textContent = run ? `${run.name}${run.detail ? ': ' + run.detail : ''}` : 'Ready';
    if (this.list) for (const s of this.stages) {
      const mark = { wait: '·', run: '◦', done: '✓', skip: '–', fail: '✕' }[s.state];
      const pct = s.state === 'run' && s.p > 0 ? ` ${Math.round(s.p * 100)}%` : '';
      s.li.className = s.state; s.li.textContent = `${mark}  ${s.name}${pct}${s.state === 'done' || s.state === 'skip' || s.state === 'fail' ? (s.detail ? '  ' + s.detail : '') : ''}`;
    }
    const t = this.el.querySelector('.splash-time'); if (t) t.textContent = `${Math.round(f * 100)}%  ·  ${secs} s`;
  }

  finish({ instant = false } = {}) {
    if (!this.el || this.done) return;
    this.draw(); this.done = true; clearInterval(this.timer);
    if (instant) { this.el.remove(); return; }
    this.el.classList.add('out');
    setTimeout(() => this.el.remove(), 900);
  }

  fail(err) {
    if (!this.el) return;
    this.draw(); clearInterval(this.timer);
    this.el.classList.add('failed');
    if (this.line) this.line.textContent = 'Could not load: ' + String(err?.message || err);
    const b = document.createElement('button'); b.textContent = 'Enter anyway'; b.onclick = () => this.finish();
    this.el.querySelector('.splash-box')?.appendChild(b);
  }
}
