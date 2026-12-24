"""End-to-end checks against a running stack: python3 tests/smoke.py [http://127.0.0.1:8931]

Uses throwaway projects named smoke-a and smoke-b, and wipes them afterwards. Needs two free browser slots.
"""
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.request

BASE = (sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8931').rstrip('/')
TOKEN = os.environ.get('MCP_AUTH_TOKEN', '')
failures = []


def post(method, params=None, headers=None, raw=None):
    body = raw if raw is not None else json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params or {}}).encode()
    base = {'Content-Type': 'application/json', **({'Authorization': f'Bearer {TOKEN}'} if TOKEN else {})}
    request = urllib.request.Request(BASE + '/mcp', body, {**base, **(headers or {})})
    try:
        with urllib.request.urlopen(request, timeout=180) as r: return r.status, json.loads(r.read() or b'null')
    except urllib.error.HTTPError as e: return e.code, None


def call(name, **args):
    result = post('tools/call', {'name': name, 'arguments': args})[1]['result']
    return bool(result.get('isError')), '\n'.join(c.get('text', '') for c in result['content'])


def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {str(detail)[:400]}'), flush=True)
    if not ok: failures.append(name)


def evaluate(project, js):
    return call('browser_evaluate', project=project, function=js)


def page(project, html):
    return call('browser_navigate', project=project, url='data:text/html;charset=utf-8,' + urllib.request.quote(html))


# --- protocol and access rules ---
with urllib.request.urlopen(BASE + '/health', timeout=10) as r: check('health', json.load(r)['ok'])
check('initialize', post('initialize')[1]['result']['serverInfo']['name'] == 'agent-browser-pw')
tools = [t['name'] for t in post('tools/list')[1]['result']['tools']]
check('tools listed', 'browser_session' in tools and len(tools) > 20, tools)
check('unsafe code hidden', 'browser_run_code_unsafe' not in tools)
check('unsafe code refused', call('browser_run_code_unsafe', project='smoke-a', code='1')[0])
check('unknown Host refused', post('ping', headers={'Host': 'evil.example'})[0] == 403)
check('browser Origin refused', post('ping', headers={'Origin': 'http://evil.example'})[0] == 403)
check('bad JSON refused', post('', raw=b'{')[0] == 400)
check('bad project name refused', call('browser_session', project='../x', action='open')[0])
if TOKEN: check('missing token refused', post('ping', headers={'Authorization': ''})[0] == 401)

# --- two projects starting together, with separate saved profiles ---
for p in ('smoke-a', 'smoke-b'): call('browser_session', project=p, action='reset')
results = {}
threads = [threading.Thread(target=lambda k=k, p=p: results.update({k: call('browser_session', project=p, action='open')})) for k, p in enumerate(('smoke-a', 'smoke-b', 'smoke-a'))]
start = time.time()
for t in threads: t.start()
for t in threads: t.join()
check(f'concurrent open ({time.time() - start:.0f}s)', len(results) == 3 and not any(e for e, _ in results.values()), results)
links = [r[1].split('/?embed')[0][-3:] for _, r in sorted(results.items())]
check('one slot per project', links[0] == links[2] != links[1], links)

for p in ('smoke-a', 'smoke-b'):
    error, text = call('browser_navigate', project=p, url='https://example.com')
    check(f'{p} loads a site', not error and 'Example Domain' in text, text)
    evaluate(p, f"() => {{ localStorage.setItem('who', '{p}'); document.cookie = 'who={p}; max-age=86400'; }}")
error, text = evaluate('smoke-a', '() => [localStorage.who, document.cookie].join()')
check('profiles are separate', 'smoke-a,who=smoke-a' in text, text)

error, text = page('smoke-a', '<h1>H\u00e9llo</h1><button onclick="this.textContent=\'clicked\'">Go</button><input aria-label=Name>')
check('snapshot keeps accents', 'H\u00e9llo' in text or 'H\u00e9llo' in call('browser_snapshot', project='smoke-a')[1], text)
evaluate('smoke-a', "() => document.querySelector('button').click()")
check('page responds', 'clicked' in call('browser_snapshot', project='smoke-a')[1])
check('screenshot', not call('browser_take_screenshot', project='smoke-a', type='png')[0])

# --- phone view, then back ---
size = '() => innerWidth + "x" + innerHeight'
for view, want in (('phone', '502x710'), ('desktop', '1440x900')):
    error, text = call('browser_session', project='smoke-a', action='open', view=view)
    got = evaluate('smoke-a', size)[1]
    check(f'{view} view', not error and want in got, text + got)

# --- fingerprint, then persistence across close and reopen ---
identity = '() => [navigator.userAgent, navigator.language, Intl.DateTimeFormat().resolvedOptions().timeZone, screen.width, navigator.hardwareConcurrency, navigator.webdriver].join("|")'
call('browser_navigate', project='smoke-a', url='https://example.com')
before = evaluate('smoke-a', identity)[1]
check('no automation flag', '|false' in before and 'Windows' in before, before)
call('browser_session', project='smoke-a', action='close')
call('browser_navigate', project='smoke-a', url='https://example.com')
check('profile survives close', 'smoke-a,who=smoke-a' in evaluate('smoke-a', '() => [localStorage.who, document.cookie].join()')[1])
check('fingerprint survives close', evaluate('smoke-a', identity)[1] == before)

# --- closing during a call ends it at once and frees the project ---
slow = {}
t = threading.Thread(target=lambda: slow.update(r=call('browser_wait_for', project='smoke-b', time=25)))
t.start(); time.sleep(3); start = time.time()
error, text = call('browser_session', project='smoke-b', action='close')
t.join()
check('close interrupts a running call', not error and slow['r'][0] and time.time() - start < 15, (text, slow, time.time() - start))
check('project reopens after that', not call('browser_session', project='smoke-b', action='open')[0])

# --- reset wipes ---
call('browser_session', project='smoke-a', action='reset')
call('browser_navigate', project='smoke-a', url='https://example.com')
text = evaluate('smoke-a', '() => "who:" + (localStorage.who || "nobody") + document.cookie')[1]
check('reset wipes the profile', 'who:nobody' in text and 'who=smoke' not in text, text)
for p in ('smoke-a', 'smoke-b'): call('browser_session', project=p, action='reset')

print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(bool(failures))
