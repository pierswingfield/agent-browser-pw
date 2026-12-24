// Runs inside the browser MCP process for every page. Serves WHERE the visible text fields are, never what is in them.
const http = require('http'), { spawn } = require('child_process');
const g = globalThis.__fields || (globalThis.__fields = { ctx: null, win: null, server: null });
function scan() { // evaluated in each frame
  const W = window.__fw || (window.__fw = { ids: new WeakMap(), n: 0 });
  const out = [], sel = 'input,textarea,[contenteditable=""],[contenteditable=true]', skip = /^(hidden|checkbox|radio|button|submit|reset|file|image|range|color|date|time|month|week|datetime-local)$/;
  const roots = [document]; for (let i = 0; i < roots.length && i < 40; i++) for (const e of roots[i].querySelectorAll('*')) if (e.shadowRoot) roots.push(e.shadowRoot);
  const all = roots.flatMap(r => [...r.querySelectorAll(sel)]), hintOf = e => [e.autocomplete, e.name, e.id, e.getAttribute('aria-label'), e.placeholder].join(' ').toLowerCase();
  // Payment card fields. They are often type=tel, so this has to win over the input type.
  const cardNumber = /cc-?num|card-?_? ?(number|num|no)\b|credit.?card|debit.?card|\b(\d{4} ){3}\d{4}\b/, notCard = /gift|loyalty|reward|member|library|identity/;
  const cards = all.some(e => { const h = hintOf(e); return /\bcc-/.test(h) || (cardNumber.test(h) && !notCard.test(h)); });
  const card = h => {
    if (/one-time/.test(h) || (notCard.test(h) && !/\bcc-/.test(h))) return null;
    const own = cards || /card/.test(h), year = /yyyy/.test(h) ? '4' : '';
    if (/cc-csc|\bcv[cv]2?\b|cvc|cvv|card.?verification/.test(h) || (own && /security.?code|\bcsc\b/.test(h))) return 'cc-csc';
    if (/cc-exp-month/.test(h) || (own && /exp\w*[-_ ]?(month|mm)\b(?!.*(yy|year))/.test(h))) return 'cc-exp-month';
    if (/cc-exp-year/.test(h) || (own && /exp\w*[-_ ]?(year|yy|yyyy)\b/.test(h))) return 'cc-exp-year';
    if (/cc-exp/.test(h) || (own && /expir|exp.?date|\bexp\b|mm ?\/ ?yy/.test(h))) return 'cc-exp' + year;
    if (/cc-(name|given|family)/.test(h) || (own && /name.?on.?card|card.?holder|cardname/.test(h))) return 'cc-name';
    return cardNumber.test(h) ? 'cc-number' : null;
  };
  for (const e of all) {
    if (out.length >= 40 || (e.tagName === 'INPUT' && skip.test(e.type)) || e.disabled || e.readOnly) continue;
    const b = e.getBoundingClientRect(); if (b.width < 20 || b.height < 10 || b.bottom <= 0 || b.right <= 0 || b.top >= innerHeight || b.left >= innerWidth) continue;
    const cs = getComputedStyle(e); if (cs.visibility === 'hidden' || cs.pointerEvents === 'none') continue;
    const x = Math.min(Math.max(b.left + b.width / 2, 1), innerWidth - 1), y = Math.min(Math.max(b.top + b.height / 2, 1), innerHeight - 1);
    const hit = e.getRootNode().elementFromPoint(x, y); if (hit && hit !== e && !e.contains(hit) && !(hit.closest && hit.closest('label') && hit.closest('label').contains(e)) && !hit.contains(e)) continue;
    const hint = hintOf(e);
    const kind = card(hint) || (e.type === 'password' ? (/new-password/.test(hint) ? 'new' : 'password') : /one-time|otp|verification.?code/.test(hint) ? 'otp' : e.type === 'email' || /user|email|login/.test(hint) ? (e.type === 'email' ? 'email' : 'username') : e.tagName !== 'INPUT' ? 'multi' : /^(tel|number|search|url)$/.test(e.type) ? e.type : e.inputMode === 'numeric' ? 'number' : 'text');
    if (!W.ids.has(e)) W.ids.set(e, ++W.n);
    out.push([W.ids.get(e), kind, b.left, b.top, b.width, b.height].map(v => typeof v === 'number' ? Math.round(v) : v));
  }
  let a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
  return { f: out, h: innerHeight, w: innerWidth, sx: window.mozInnerScreenX, sy: window.mozInnerScreenY, focus: a && W.ids.get(a) || null };
}
const quick = (p, ms, d) => Promise.race([p.catch(() => d), new Promise(r => setTimeout(() => r(d), ms))]);
async function offset(frame) {
  let x = 0, y = 0;
  for (let f = frame; f.parentFrame(); f = f.parentFrame()) { const el = await f.frameElement(), b = await el.boundingBox(); if (!b) return null; x += b.x; y += b.y; break; } // boundingBox is already relative to the main viewport
  return [x, y];
}
async function current() {
  const pages = g.ctx.pages(); if (pages.length < 2 || !g.win) return pages[0];
  for (const p of [...pages].reverse()) { const t = await quick(p.title(), 300, null); if (t !== null && g.win.name.startsWith(t || 'Mozilla Firefox') && (t || pages.length)) return p; }
  return pages[pages.length - 1];
}
async function fields() {
  const page = await current(); if (!page || !g.win) return { fields: [] };
  const main = await quick(page.mainFrame().evaluate(scan), 900, null); if (!main) return { fields: [], busy: true };
  // mozInnerScreen* is where page content really starts, including any notification banner above it.
  const real = typeof main.sy === 'number' && main.sy >= g.win.y && main.sy < g.win.y + g.win.h;
  const ox = real ? main.sx : g.win.x + Math.max(0, g.win.w - main.w), oy = real ? main.sy : g.win.y + Math.max(0, g.win.h - main.h);
  let focus = main.focus ? 'm' + main.focus : null;
  const res = main.f.map(([id, ...r]) => ['m' + id, ...r]);
  const kids = page.frames().filter(f => f.parentFrame()).slice(0, 12);
  await Promise.all(kids.map(async (f, i) => { const s = await quick(f.evaluate(scan), 400, null); if (!s || !s.f.length) return; if (s.focus && !focus && await quick(f.frameElement().then(e => e.evaluate(x => x === x.ownerDocument.activeElement)), 400, false)) focus = `f${i}-${s.focus}`; const o = await quick(offset(f), 400, null); if (!o) return; for (const [id, k, x, y, w, h] of s.f) if (o[1] + y < main.h && o[0] + x < main.w) res.push([`f${i}-${id}`, k, x + o[0], y + o[1], w, h]); }));
  return { fields: res.map(([id, k, x, y, w, h]) => [id, k, Math.round(x + ox), Math.round(y + oy), w, h]), focus: focus && focus + (res.find(q => q[0] === focus) || ['', ''])[1], screen: g.win.screen };
}
exports.default = async ({ page }) => {
  g.ctx = page.context(); if (g.server) return;
  const port = 12300 + Number(process.env.DISPLAY.slice(1)) - 110;
  const w = spawn('python3', ['/app/active_window.py', process.env.DISPLAY], { stdio: ['ignore', 'pipe', 'ignore'] });
  let buf = ''; w.stdout.on('data', d => { buf += d; const l = buf.split('\n'); buf = l.pop(); if (l.length) try { g.win = JSON.parse(l[l.length - 1]); } catch {} });
  process.on('exit', () => w.kill());
  let busy = null;
  g.server = http.createServer(async (q, r) => { try { busy = busy || fields().finally(() => { busy = null; }); const j = JSON.stringify(await busy); r.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); r.end(j); } catch (e) { r.writeHead(500); r.end('{"fields":[],"error":' + JSON.stringify(String(e.message).slice(0, 150)) + '}'); } }).listen(port, '127.0.0.1');
};
