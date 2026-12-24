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
// A checkout where every field is type=tel, as many are, plus a real phone field and a card number inside a frame.
const FRAME = `<input name=cardnumber type=tel placeholder="1234 1234 1234 1234" style="width:250px;height:30px">`;
const CARD = `<body style="margin:0;font:18px sans-serif">` + [['n', 'name=cardNumber'], ['e', 'name=expiry placeholder="MM / YY" maxlength=5'], ['c', 'name=securityCode aria-label="Security code"'], ['t', 'name=phone autocomplete=tel']]
  .map(([id, a]) => `<p><input id=${id} type=tel ${a} style="width:300px;height:36px">`).join('') + `<p><input id=a name=city style="width:300px;height:36px"><p><iframe width=300 height=60 srcdoc='${FRAME}'></iframe>`;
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

  // Payment cards: managers send each value several times as ordinary typed text, sometimes reformatted.
  await call('browser_navigate', { url: 'data:text/html;charset=utf-8,' + encodeURIComponent(CARD) });
  const ov = ac => page.locator(`#ov input[autocomplete="${ac}"]`);
  check('card fields recognised', await until(async () => await ov('cc-number').count() === 2 && await ov('cc-exp').count() === 1 && await ov('cc-csc').count() === 1), await page.locator('#ov input').evaluateAll(l => l.map(e => e.name)));
  const phone = page.locator('#ov input[name^="tel-"]'), city = page.locator('#ov input[name^="text-"]');
  check('phone field is still a phone field', await phone.count() === 1);
  const fill = (l, values) => l.evaluate(async (e, values) => { e.focus(); for (const v of values) { e.value = v; e.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' })); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); await new Promise(r => setTimeout(r, 400)); } }, values);
  await fill(ov('cc-number').first(), ['4242424242424242', '4242 4242 4242 4242', '4242424242424242']);
  await fill(ov('cc-exp'), ['12/2031', '12/2031', '12/2031']);
  await fill(ov('cc-csc'), ['123', '123', '123']);
  await fill(phone, ['07700900123', '07700900123', '07700900123']);
  await fill(city, ['London', 'London', 'London']);
  await fill(ov('cc-number').last(), ['5555555555554444', '5555555555554444', '5555555555554444']);
  await city.evaluate(async e => { e.focus(); for (const v of [...' aa']) { e.value = v; e.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' })); await new Promise(r => setTimeout(r, 60)); } });
  const card = () => call('browser_evaluate', { function: '() => [..."necta"].map(i => document.getElementById(i).value).concat(document.querySelector("iframe").contentDocument.querySelector("input").value).join("|")' });
  const want = '4242424242424242|12/31|123|07700900123|London aa|5555555555554444';
  check('each value arrives exactly once', await until(async () => (await card()).includes(want)), await card()); await wait(1500);
  check('and stays that way', (await card()).includes(want), await card());
  await call('browser_session', { action: 'open', view: 'desktop' });
  check('view follows back to desktop', await until(() => page.evaluate(() => { const v = document.querySelector('#neko video'); return v.videoWidth > v.videoHeight; })));
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await browser.close();
})().catch(e => { failed++; console.log('FAIL ' + (e.stack || e)); }).finally(async () => { await call('browser_session', { action: 'reset' }).catch(() => {}); console.log(failed ? `\n${failed} failed` : '\nall passed'); process.exit(failed ? 1 : 0); });
