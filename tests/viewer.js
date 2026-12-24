// Drives a handover end to end as an iPhone: signs in to the viewer, checks live video, and logs in to a page through the native fields.
// Usage: MCP=http://127.0.0.1:8931 VIEWER_PASSWORD=... node viewer.js   (needs the playwright package with Chromium)
const { chromium, devices } = require(process.env.PLAYWRIGHT || 'playwright');
const MCP = process.env.MCP || 'http://127.0.0.1:8931', PASSWORD = process.env.VIEWER_PASSWORD, project = 'smoke-viewer';
const wait = ms => new Promise(r => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, detail = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + JSON.stringify(detail))); if (!ok) failed++; };
async function call(name, args) {
  const headers = { 'content-type': 'application/json', ...(process.env.MCP_AUTH_TOKEN && { authorization: 'Bearer ' + process.env.MCP_AUTH_TOKEN }) };
  const r = await (await fetch(MCP + '/mcp', { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { project, ...args } } }) })).json();
  const text = r.result.content.map(c => c.text || '').join('\n');
  if (r.result.isError) throw new Error(name + ': ' + text);
  return text;
}
const until = async (fn, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(300)) { const v = await fn().catch(() => null); if (v) return v; } return null; };
const LOGIN = `<body style="margin:0;font:20px sans-serif"><form onsubmit="event.preventDefault();document.title='sent'"><p><input id=u type=email autocomplete=username placeholder=Email style="width:300px;height:40px"><p><input id=p type=password autocomplete=current-password placeholder=Password style="width:300px;height:40px"><p><button style="width:200px;height:50px">Sign in</button></form><div style="height:3000px">`;
(async () => {
  await call('browser_session', { action: 'open' });
  await call('browser_navigate', { url: 'data:text/html;charset=utf-8,' + encodeURIComponent(LOGIN) });
  const link = (await call('browser_session', { action: 'open', view: 'phone' })).match(/https?:\S+/)[0];
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  const { defaultBrowserType, ...iphone } = devices['iPhone 14'];
  const page = await (await browser.newContext(iphone)).newPage();
  await page.goto(link);
  await page.locator('input[type=password]').first().fill('wrong-password');
  await page.keyboard.press('Enter'); await wait(2000);
  check('wrong password refused', !await page.evaluate(() => window.__neko?.client?.state.connection.status === 'connected'));
  await page.goto(link);
  await page.locator('input[type=password]').first().fill(PASSWORD);
  await page.keyboard.press('Enter');
  const connected = await until(() => page.evaluate(() => window.__neko?.client?.state.connection.status === 'connected'));
  check('viewer connects', connected, await page.evaluate(() => document.body.innerText.slice(0, 200)));
  const video = await until(() => page.evaluate(() => { const v = document.querySelector('#neko video'); return v && v.videoWidth && v.currentTime > 0 && [v.videoWidth, v.videoHeight]; }));
  check('live video plays', video, video);
  const u = page.locator('#ov input[autocomplete=username]'), p = page.locator('#ov input[autocomplete=current-password]');
  check('native fields appear', await until(async () => await u.count() === 1 && await p.count() === 1), await page.locator('#ov input').count());
  await u.tap(); await wait(1500);
  await u.evaluate((e, v) => { e.value = v; e.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' })); }, 'Test.User@example.com'); // how password managers fill
  await wait(3000);
  await p.evaluate((e, v) => { e.focus(); e.value = v; e.dispatchEvent(new InputEvent('input', { bubbles: true })); }, 'S3cret-Päss!');
  const values = () => call('browser_evaluate', { function: '() => document.getElementById("u").value + " / " + document.getElementById("p").value' });
  check('autofill reaches the remote page', await until(async () => (await values()).includes('Test.User@example.com / S3cret-Päss!')), await values());
  check('viewer keeps no typed values', (await u.inputValue()) + (await p.inputValue()) === '');
  const fields = await (await fetch(link.split('?')[0] + 'fields')).text();
  check('field positions carry no contents', !/Test\.User|S3cret/.test(fields), fields);
  await call('browser_session', { action: 'open', view: 'desktop' });
  check('view follows back to desktop', await until(() => page.evaluate(() => { const v = document.querySelector('#neko video'); return v.videoWidth > v.videoHeight; })));
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await browser.close();
})().catch(e => { failed++; console.log('FAIL ' + (e.stack || e)); }).finally(async () => { await call('browser_session', { action: 'reset' }).catch(() => {}); console.log(failed ? `\n${failed} failed` : '\nall passed'); process.exit(failed ? 1 : 0); });
