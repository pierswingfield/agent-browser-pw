// Phone-friendly layer over neko: real inputs over the remote page's fields, tap/swipe as mouse/wheel, and a fold-away tool bar. Nothing is stored or logged.
(() => {
  const K = { ctrl: 65507, a: 97, bksp: 65288, tab: 65289, enter: 65293, shift: 65505 };
  const css = document.createElement('style');
  css.textContent = `
    :root { --bar: 52px }
    #neko { height: 100dvh !important; max-height: none !important }
    #neko main ul { display: none !important }
    #tb, #tl { position: fixed; left: 0; right: 0; z-index: 5000; background: #1e1f22; color: #fff; font: 16px -apple-system, sans-serif; box-sizing: border-box }
    #tb { bottom: 0; height: var(--bar); display: flex; gap: 6px; padding: 6px }
    #tl { bottom: var(--bar); padding: 10px; display: none; border-top: 1px solid #444 }
    #tl.open { display: block }
    #tb:not(.open) { display: none }
    #fab { position: fixed; right: 10px; bottom: 12px; z-index: 4500; width: 46px; height: 46px; border: 0; border-radius: 23px; font-size: 22px; line-height: 46px; padding: 0; color: #fff; background: rgba(40,42,48,.72); box-shadow: 0 1px 6px rgba(0,0,0,.35); -webkit-tap-highlight-color: transparent }
    #fab.off { display: none }
    #none { position: fixed; inset: 40% 24px auto; z-index: 4200; padding: 16px; border-radius: 12px; background: #1e1f22; color: #fff; font: 16px -apple-system, sans-serif; text-align: center }
    #none[hidden] { display: none }
    #tb input, #tl input { font-size: 16px; color: #fff; background: #383a40; border: 0; border-radius: 9px; padding: 0 12px; height: 40px; min-width: 0; box-sizing: border-box; user-select: text; -webkit-user-select: text }
    #tb input { flex: 1 } #tl input { width: 100%; margin-bottom: 8px }
    #tb button, #tl button { font-size: 16px; color: #fff; background: #4a4d55; border: 0; border-radius: 9px; height: 40px; min-width: 42px; padding: 0 10px }
    #tl div { display: flex; gap: 6px } #tl div button { flex: 1; font-size: 14px } #tl .go { background: #3b6fe0 }
    #tb.text [data-k=bksp], #tb.text [data-k=enter], #tb:not(.text) [data-k=send] { display: none }
    #ov { position: fixed; inset: 0 0 auto 0; height: 0; z-index: 4000; margin: 0 }
    #ov input, #ov textarea { position: absolute; margin: 0; padding: 0 8px; border: 0; border-radius: 6px; outline: 0; resize: none; font-size: 16px !important; background: transparent !important; color: transparent !important; -webkit-text-fill-color: transparent !important; caret-color: transparent; box-shadow: none; -webkit-appearance: none; appearance: none; user-select: text; -webkit-user-select: text; -webkit-tap-highlight-color: transparent }
    #ov input:-webkit-autofill { transition: background-color 99999s; -webkit-box-shadow: none }
    #tb.live [data-k=live] { background: #3b6fe0 }
    #tb #tk { position: absolute; left: 50%; top: 6px; width: 2px; height: 40px; padding: 0; flex: none; opacity: 0.01; pointer-events: none }`;
  document.head.append(css);
  document.body.insertAdjacentHTML('beforeend', `
    <form id="tl" autocomplete="on"><input id="tu" name="username" type="text" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Username or email">
      <input id="tp" name="password" type="password" autocomplete="current-password" placeholder="Password">
      <div><button type="button" data-l="u">Username only</button><button type="button" data-l="p">Password only</button><button type="button" class="go" data-l="b">Fill both</button></div></form>
    <form id="ov" autocomplete="on"></form>
    <div id="none" hidden>No browser is open here. Ask the agent for a new link.</div>
    <button id="fab" aria-label="Keyboard and login tools">⌨︎</button>
    <div id="tb"><input id="tt" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="send" placeholder="Type or paste"><input id="tk" type="text" tabindex="-1" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="Live typing">
      <button data-k="send">Send</button><button data-k="live" aria-label="Keyboard">⌨︎</button><button data-k="bksp" aria-label="Delete">⌫</button><button data-k="enter" aria-label="Return">⏎</button><button data-k="login" aria-label="Login">🔑</button></div>`);
  const $ = id => document.getElementById(id), bar = $('tb'), sheet = $('tl'), text = $('tt'), notice = $('none');
  const client = () => window.__neko && window.__neko.client;
  const wait = ms => new Promise(r => setTimeout(r, ms));
  async function control() {
    const c = client(); if (!c) return null;
    if (!c.controlling) { c.request(); for (let i = 0; i < 20 && !c.controlling; i++) await wait(50); }
    return c.controlling ? c.input : null;
  }
  const press = (i, k) => { i.key(k, true); i.key(k, false); };
  let queue = Promise.resolve();
  const run = fn => (queue = queue.then(async () => { const i = await control(); if (i) await fn(i); }).catch(() => {}));
  async function type(i, s) {
    for (const ch of s) {
      const cp = ch.codePointAt(0), k = ch === '\n' ? K.enter : ch === '\t' ? K.tab : cp < 256 ? cp : 0x1000000 + cp;
      const cap = ch !== ch.toLowerCase();
      if (cap) i.key(K.shift, true); press(i, k); if (cap) i.key(K.shift, false);
      await wait(15);
    }
  }
  const send = () => { const s = text.value; text.value = ''; bar.classList.remove('text'); settle(); if (s) run(i => type(i, s)); };
  // The bar only exists while it is being used: the round button opens it with the keyboard, and it folds away once neither is needed.
  const fab = $('fab'), inTools = e => !!e && (bar.contains(e) || sheet.contains(e));
  const expand = on => { bar.classList.toggle('open', on); fab.classList.toggle('off', on || ov.contains(document.activeElement)); layout(); };
  const settle = () => setTimeout(() => expand(inTools(document.activeElement) || sheet.classList.contains('open') || !!text.value), 250);
  fab.addEventListener('mousedown', e => e.preventDefault());
  fab.addEventListener('click', () => { expand(true); live.focus(); reset(); }); // focus must happen inside the tap, or iOS will not open the keyboard
  document.addEventListener('focusin', settle); document.addEventListener('focusout', settle);
  const keep = e => e.preventDefault(); // keep the keyboard open when a button is tapped
  bar.querySelectorAll('button').forEach(b => { b.addEventListener('mousedown', keep); b.addEventListener('click', () => {
    const k = b.dataset.k;
    if (k === 'send') send(); else if (k === 'live') { if (document.activeElement === live) live.blur(); else { sheet.classList.remove('open'); live.focus(); reset(); } } else if (k === 'login') { sheet.classList.toggle('open'); layout(); settle(); } else run(i => press(i, K[k]));
  }); });
  text.addEventListener('input', () => bar.classList.toggle('text', !!text.value));
  text.addEventListener('focus', () => { sheet.classList.remove('open'); });
  // Live typing: the hidden field always holds PAD, so a shorter value means Delete and anything extra is new text.
  const live = $('tk'), PAD = '....'; let composing = false;
  const reset = () => { live.value = PAD; live.setSelectionRange(PAD.length, PAD.length); };
  const flush = () => { const v = live.value; reset(); if (v.length < PAD.length) run(async i => { for (let c = v.length; c < PAD.length; c++) press(i, K.bksp); }); else if (v.length > PAD.length) { const s = v.startsWith(PAD) ? v.slice(PAD.length) : v.replace(PAD, ''); run(i => type(i, s)); } };
  live.addEventListener('compositionstart', () => { composing = true; });
  live.addEventListener('compositionend', () => { composing = false; flush(); });
  live.addEventListener('input', () => { if (!composing) flush(); });
  live.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); run(i => press(i, e.key === 'Enter' ? K.enter : K.tab)); } });
  live.addEventListener('focus', () => bar.classList.add('live')); live.addEventListener('blur', () => bar.classList.remove('live'));
  text.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); send(); } });
  sheet.addEventListener('submit', keep);
  sheet.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
    const u = $('tu').value, p = $('tp').value, l = b.dataset.l;
    const fu = byKind('username', 'email'), fp = byKind('password', 'new');
    if ((l === 'p' || fu) && (l === 'u' || fp)) run(async i => { if (l !== 'p' && !await fillInto(i, fu, u)) return; if (l !== 'u') await fillInto(i, fp, p); });
    else run(async i => { if (l !== 'p') await type(i, u); if (l === 'b') { press(i, K.tab); await wait(150); } if (l !== 'u') await type(i, p); });
    if (l !== 'u') { $('tu').value = $('tp').value = ''; }
    if (document.activeElement) document.activeElement.blur(); sheet.classList.remove('open'); layout(); settle();
  }));
  // Sit the bar on top of the keyboard, and slide the picture up if the last tapped spot would be hidden.
  const vv = window.visualViewport; let tapY = 0;
  // With the keyboard up, iPhone Safari floats its address bar over the last ~52px it still reports as visible.
  const LIFT = /iPhone/.test(navigator.userAgent) && !navigator.standalone ? 52 : 0;
  function layout() {
    const neko = $('neko'); if (!neko || !vv) return;
    const kb = Math.max(0, innerHeight - vv.height - vv.offsetTop), open = kb > 80, login = sheet.classList.contains('open');
    const base = open ? kb + LIFT : 0;
    bar.style.visibility = open && login ? 'hidden' : ''; // the login sheet takes the bar's place above the keyboard
    bar.style.bottom = base + 'px'; sheet.style.bottom = open ? base + 'px' : 'var(--bar)';
    const visible = vv.height - (open ? LIFT : 0) - (login ? sheet.offsetHeight + (open ? 0 : bar.offsetHeight) : bar.classList.contains('open') ? bar.offsetHeight : 0);
    ov.style.transform = neko.style.transform = open || login ? `translateY(${Math.round(vv.offsetTop - Math.max(0, tapY - visible + 50))}px)` : '';
    if (!open) scrollTo(0, 0);
  }
  // ---- picture geometry: viewer points <-> remote screen pixels ----
  const ov = $('ov'); let screenSize = [504, 750];
  // The picture changes shape live when the remote view does (phone/desktop), but neko only reads the size on connecting: keep its layout in step.
  const fit = d => { notice.hidden = d.open !== false; if (!d.screen) return; screenSize = d.screen; const s = client().state.screen, [width, height] = d.screen; if (s.size.width !== width || s.size.height !== height) client().store.setState({ screen: { ...s, size: { ...s.size, width, height } } }); };
  const connected = () => { const c = client(); return !!c && c.state.connection.status === 'connected'; };
  const pic = () => { if (!connected()) return null; const v = document.querySelector('#neko video'); if (!v) return null; const r = v.getBoundingClientRect(); return r.width ? { r, k: r.width / screenSize[0] } : null; };
  const toRemote = (x, y) => { const p = pic(); return p && [Math.max(0, Math.min(screenSize[0] - 1, Math.round((x - p.r.left) / p.k))), Math.max(0, Math.min(screenSize[1] - 1, Math.round((y - p.r.top) / p.k)))]; };
  const click = async (i, [x, y]) => { i.move(x, y); await wait(35); i.button(1, true); await wait(45); i.button(1, false); await wait(60); };
  // ---- gestures: tap = mouse click, swipe = wheel. No touch events ever reach the remote browser. ----
  const TICK = 38; let g = null, spin = 0, scrolledAt = 0, tapped = { el: null, at: 0 };
  const wheel = (x, y, d) => { const i = client() && client().controlling && client().input; if (!i) return; const p = toRemote(x, y); if (p) i.move(p[0], p[1]); i.scroll(Math.sign(d[0]), Math.sign(d[1]), false); scrolledAt = Date.now(); };
  const spend = s => { for (const a of [0, 1]) while (Math.abs(s.acc[a]) >= TICK) { const q = Math.sign(s.acc[a]); s.acc[a] -= q * TICK; wheel(s.x0, s.y0, a ? [0, q] : [q, 0]); } };
  const mine = e => { const n = $('neko'); return pic() && ((n && n.contains(e.target)) || ov.contains(e.target)); };
  window.addEventListener('touchstart', e => {
    if (!mine(e)) return; e.stopImmediatePropagation(); cancelAnimationFrame(spin); spin = 0;
    const t = e.touches[0]; g = { x0: t.clientX, y0: t.clientY, x: t.clientX, y: t.clientY, t: e.timeStamp, start: e.timeStamp, moved: e.touches.length > 1, acc: [0, 0], v: 0, el: ov.contains(e.target) && e.target !== ov ? e.target : null };
  }, { capture: true, passive: true });
  window.addEventListener('touchmove', e => {
    if (!g || !mine(e)) return; e.stopImmediatePropagation(); if (e.cancelable) e.preventDefault();
    const t = e.touches[0], dx = t.clientX - g.x, dy = t.clientY - g.y;
    if (!g.moved && Math.hypot(t.clientX - g.x0, t.clientY - g.y0) < 9) return;
    if (!g.moved) { g.moved = true; ov.style.visibility = 'hidden'; }
    g.acc[0] += dx; g.acc[1] += dy; const dt = Math.max(1, e.timeStamp - g.t); g.v = 0.7 * (dy / dt) + 0.3 * g.v; g.x = t.clientX; g.y = t.clientY; g.t = e.timeStamp; spend(g);
  }, { capture: true, passive: false });
  window.addEventListener('touchend', e => {
    if (!g || !mine(e)) return; e.stopImmediatePropagation(); const s = g; g = null;
    if (s.moved) { if (e.cancelable) e.preventDefault(); let v = e.timeStamp - s.t < 60 ? s.v : 0, then = performance.now(); // glide on after a flick
      const step = now => { const dt = now - then; then = now; v *= Math.pow(0.996, dt); s.acc[1] += v * dt; spend(s); if (Math.abs(v) > 0.12) spin = requestAnimationFrame(step); else { spin = 0; scrolledAt = Date.now(); } };
      if (Math.abs(v) > 0.25) spin = requestAnimationFrame(step); return; }
    tapY = s.y0 - ($('neko') ? $('neko').getBoundingClientRect().top : 0); setTimeout(layout, 300);
    const p = toRemote(s.x0, s.y0); remoteFocus = null; run(i => click(i, p)); soon();
    if (s.el) tapped = { el: s.el, at: Date.now() }; // let iOS focus the real field: this is what opens the keyboard
    else { if (e.cancelable) e.preventDefault(); if (document.activeElement !== live && document.activeElement !== document.body) document.activeElement.blur(); }
  }, { capture: true, passive: false });
  window.addEventListener('touchcancel', () => { g = null; }, true);
  for (const ev of ['mousedown', 'mouseup', 'mousemove', 'contextmenu']) window.addEventListener(ev, e => { const n = $('neko'); if (pic() && n && n.contains(e.target)) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);
  // ---- native fields: one real input over each remote field. Contents are forwarded as key presses and cleared at once. ----
  const AC = { username: 'username', email: 'username', password: 'current-password', new: 'new-password', otp: 'one-time-code', 'cc-number': 'cc-number', 'cc-exp': 'cc-exp', 'cc-exp4': 'cc-exp', 'cc-exp-month': 'cc-exp-month', 'cc-exp-year': 'cc-exp-year', 'cc-csc': 'cc-csc', 'cc-name': 'cc-name' }, MODE = { 'cc-number': 'numeric', 'cc-exp': 'numeric', 'cc-exp4': 'numeric', 'cc-exp-month': 'numeric', 'cc-exp-year': 'numeric', 'cc-csc': 'numeric', number: 'numeric', otp: 'numeric', tel: 'tel', search: 'search', url: 'url', email: 'email' };
  const known = new Map(); let gone = 0;
  const centre = f => [Math.round(f.box[0] + f.box[2] / 2), Math.round(f.box[1] + f.box[3] / 2)];
  let remoteFocus = null, sureAt = 0;
  const ask = async () => { const d = await (await fetch('./fields', { cache: 'no-store', signal: AbortSignal.timeout(3000) })).json(); fit(d); for (const [id, kind, ...box] of d.fields) { const k = known.get(id + kind); if (k) { k.box = box; place(k); } } return d; };
  const say = m => { text.placeholder = m; setTimeout(() => { text.placeholder = 'Type or paste'; }, 5000); };
  // Nothing is typed until the browser itself confirms this exact field has focus. Returns false (and types nothing) if it never does.
  async function ensure(i, f) {
    if (remoteFocus === f.id && Date.now() - sureAt < 2500) return true;
    for (let n = 0; n < 4; n++) {
      const d = await ask().catch(() => null);
      if (d && d.focus === f.id) { remoteFocus = f.id; sureAt = Date.now(); return true; }
      if (d && !d.busy) { await click(i, centre(f)); }
      await wait(150);
    }
    remoteFocus = null; say('Field not confirmed, nothing typed'); return false;
  }
  async function fillInto(i, f, v) { sureAt = 0; if (!await ensure(i, f)) return false; i.key(K.ctrl, true); press(i, K.a); i.key(K.ctrl, false); await wait(30); await type(i, v); return true; }
  const byKind = (...k) => [...known.values()].find(f => k.includes(f.kind));
  function make(id, kind) {
    const el = document.createElement(kind === 'multi' ? 'textarea' : 'input'), f = { id, kind, el, box: [0, 0, 0, 0], composing: false };
    if (el.tagName === 'INPUT') el.type = kind === 'password' || kind === 'new' ? 'password' : kind === 'email' ? 'email' : 'text';
    el.name = kind + '-' + id; el.id = 'f-' + kind + '-' + id; el.autocomplete = AC[kind] || 'off'; if (MODE[kind]) el.inputMode = MODE[kind];
    for (const a of ['autocapitalize', 'autocorrect']) el.setAttribute(a, 'off'); el.spellcheck = false;
    // Password managers send the whole value as ordinary typed text, several times over and sometimes reformatted: ignore the repeats
    // everywhere, and replace what is there in fields that are only ever filled whole (logins, codes, cards).
    const plain = kind === 'text' || kind === 'multi' || kind === 'search', same = v => kind === 'cc-number' || kind === 'tel' ? v.replace(/\D/g, '') : v;
    const flush = e => { let v = el.value; if (!v) return; el.value = '';
      if (kind === 'cc-exp') v = v.replace(/^(\d\d?)\s*[/-]\s*20(\d\d)$/, '$1/$2'); // MM/YYYY would be cut off by a MM/YY field
      const how = (e && e.inputType) || '', login = kind in AC, fill = [...v].length > 1 && (login || !/^insert(Text|CompositionText|FromPaste|FromDictation|FromComposition)$/.test(how));
      if ([...v].length > 1) { const key = same(v), gap = plain && !fill ? 2000 : 4000; if (f.last === key && Date.now() - f.lastAt < gap) { f.lastAt = Date.now(); return; } f.last = key; f.lastAt = Date.now(); setTimeout(() => { if (Date.now() - f.lastAt >= 4000) f.last = null; }, 9000); }
      else f.last = null; // real typing in between, so the same text again is meant
      run(async i => { if (fill) await fillInto(i, f, v); else if (await ensure(i, f)) await type(i, v); }); };
    el.addEventListener('compositionstart', () => { f.composing = true; }); el.addEventListener('compositionend', e => { f.composing = false; flush({ inputType: 'insertText' }); });
    el.addEventListener('input', e => { if (!f.composing) flush(e); }); el.addEventListener('change', () => flush(null));
    el.addEventListener('keydown', e => { const k = { Backspace: K.bksp, Enter: K.enter, Tab: K.tab }[e.key]; if (k && !f.composing) { e.preventDefault(); run(async i => { if (await ensure(i, f)) press(i, k); }); if (k === K.enter && kind !== 'multi') setTimeout(() => el.blur(), 50); } });
    el.addEventListener('focus', () => { sheet.classList.remove('open'); if (tapped.el !== el || Date.now() - tapped.at > 1200) { tapY = f.box[1] * (pic() ? pic().k : 1); setTimeout(layout, 300); } run(i => ensure(i, f)); });
    ov.append(el); known.set(id, f); return f;
  }
  const place = f => { const p = pic(), n = $('neko'); if (!p || !n) return; const o = n.getBoundingClientRect(), k = p.k, [x, y, w, h] = f.box; Object.assign(f.el.style, { left: p.r.left - o.left + x * k + 'px', top: p.r.top - o.top + y * k + 'px', width: w * k + 'px', height: h * k + 'px' }); };
  let timer = 0, polling = false;
  const soon = () => { clearTimeout(timer); timer = setTimeout(poll, 250); };
  async function poll() {
    if (polling) return; polling = true; clearTimeout(timer);
    try { if (!document.hidden && pic() && !g && !spin && Date.now() - scrolledAt > 200) {
      const asked = Date.now(), d = await (await fetch('./fields', { cache: 'no-store', signal: AbortSignal.timeout(3000) })).json();
      if (asked > scrolledAt && !g && !d.busy) { fit(d);
        const seen = new Set(); for (const [id, kind, ...box] of d.fields) { const key = id + kind; seen.add(key); const f = known.get(key) || make(key, kind); f.box = box; place(f); }
        for (const [key, f] of known) if (!seen.has(key)) { if (document.activeElement === f.el && ++gone < 4) continue; gone = 0; f.el.remove(); known.delete(key); }
        ov.style.visibility = ''; } } } catch {}
    polling = false; timer = setTimeout(poll, 450);
  }
  poll();
  const gate = () => { const on = connected(); bar.style.display = on ? '' : 'none'; ov.style.display = on ? '' : 'none'; if (!on) notice.hidden = true; if (!on) sheet.classList.remove('open'); fab.style.display = on ? '' : 'none'; };
  gate(); setInterval(gate, 400);
  if (vv) { vv.addEventListener('resize', layout); vv.addEventListener('scroll', layout); }
  // Take control once connected, so the first tap already works.
  const t = setInterval(() => { const c = client(); if (c && c.state.connection.status === 'connected') { clearInterval(t); if (!c.controlling) c.request(); } }, 300);
})();
