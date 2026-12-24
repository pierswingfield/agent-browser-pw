"""One MCP endpoint in front of a separate persistent browser per named project."""
import copy
import glob
import hmac
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

import requests


def setting(name, default):
    return os.environ.get(name, '').strip() or default


APP = '/app'
WORK_ROOT = '/tmp/agent-browser'
PROFILES_ROOT = '/data/profiles'
VIEWER_URL = setting('VIEWER_URL', 'http://localhost:8444').rstrip('/')
LOCALE = setting('BROWSER_LOCALE', 'en-US')
TIMEZONE = setting('BROWSER_TIMEZONE', 'UTC')
PROXY_SERVER = setting('BROWSER_PROXY_SERVER', '')
PROXY_BYPASS = setting('BROWSER_PROXY_BYPASS', 'localhost,127.0.0.1,.local')
DEFAULT_ENGINE = setting('BROWSER_ENGINE', 'camoufox')
MIN_CALL_INTERVAL_S = float(setting('MIN_CALL_INTERVAL_MS', '250')) / 1000
IDLE_TIMEOUT_S = float(setting('SESSION_IDLE_TIMEOUT_S', '1800'))
MAX_PROJECTS = int(setting('MAX_PROJECTS', '3'))
ALLOWED_HOSTS = {h.strip().lower() for h in setting('ALLOWED_HOSTS', 'localhost,127.0.0.1,browser').split(',') if h.strip()}
AUTH_TOKEN = setting('MCP_AUTH_TOKEN', '')
ALLOW_UNSAFE_CODE = setting('ALLOW_UNSAFE_CODE', 'false').lower() == 'true'

ENGINES = ('camoufox', 'firefox')
FIREFOX = glob.glob('/ms-playwright/firefox-*/firefox/firefox')[0]
CAMOU_PY = '/opt/camou/bin/python'
CAMOU_MCP = '/opt/mcp-camou/node_modules/.bin/playwright-mcp'
PROJECT = re.compile(r'[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?')
VIEWS = {'desktop': (1440, 900), 'phone': (502, 710)}  # phone fills iPhone Safari between its bars
MAX_SCREEN = (1920, 1080)
FRAME = (2, 108)  # window border and title bar plus browser toolbars around the page viewport
SLOTS = 3  # one display and one viewer container each

if DEFAULT_ENGINE not in ENGINES: raise SystemExit('BROWSER_ENGINE must be camoufox or firefox')
if not 1 <= MAX_PROJECTS <= SLOTS: raise SystemExit(f'MAX_PROJECTS must be between 1 and {SLOTS}')
if '@' in PROXY_SERVER: raise SystemExit('BROWSER_PROXY_SERVER cannot contain a username or password: Firefox does not support proxy logins here. Use an endpoint that allows your IP address instead.')

state = {}  # project -> session
displays = {}  # slot -> {'processes', 'modes'}; displays outlive sessions so the viewers stay attached
state_lock = threading.RLock()  # guards state and session flags; never held while something slow runs


def load_tools():
    with open(f'{APP}/tools.json') as f: tools = json.load(f)
    if not ALLOW_UNSAFE_CODE: tools = [t for t in tools if t['name'] != 'browser_run_code_unsafe']
    tools = [t for t in tools if t['name'] != 'browser_close']  # breaks shared contexts; browser_session close replaces it
    for tool in tools:
        schema = tool['inputSchema']
        schema.setdefault('properties', {})['project'] = {'type': 'string', 'description': 'Project session name, lowercase letters, digits and hyphens.'}
        schema.setdefault('required', []).append('project')
    return [{
        'name': 'browser_session',
        'description': 'Open a named project browser and get its handover link (a phone-friendly live view the user can control), close it while keeping its saved profile, or reset it to wipe cookies, logins and storage.',
        'inputSchema': {'type': 'object', 'properties': {
            'project': {'type': 'string', 'description': 'Project session name, lowercase letters, digits and hyphens. Each project has its own saved profile.'},
            'action': {'type': 'string', 'enum': ['open', 'close', 'reset']},
            'engine': {'type': 'string', 'enum': list(ENGINES), 'description': f'Browser engine for a new session (open only). Default: {DEFAULT_ENGINE}.'},
            'view': {'type': 'string', 'enum': list(VIEWS), 'description': 'Open only; can be changed on a live session. Use phone before handing over to the user, then desktop when they are done.'},
        }, 'required': ['project', 'action'], 'additionalProperties': False},
    }, *tools]


TOOLS = load_tools()
TOOL_NAMES = {t['name'] for t in TOOLS}


def valid_project(value):
    if not isinstance(value, str) or not PROJECT.fullmatch(value):
        raise ValueError('project must be 1-40 lowercase letters, digits or hyphens, starting and ending with a letter or digit.')
    return value


# ---- displays ----

def ensure_display(slot):
    """Start (or restart) the virtual display and window manager for a slot."""
    if slot in displays and all(p.poll() is None for p in displays[slot]['processes']): return
    for p in displays.pop(slot, {'processes': []})['processes']:
        if p.poll() is None: p.kill(); p.wait()
    display = 110 + slot
    for path in (f'/tmp/.X11-unix/X{display}', f'/tmp/.X{display}-lock'):
        try: os.unlink(path)  # the socket directory is shared with the viewers and outlives this container
        except FileNotFoundError: pass
    quiet = dict(stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    xvfb = subprocess.Popen(['Xvfb', f':{display}', '-screen', '0', '1920x1080x24', '-noreset', '-nolisten', 'tcp'], **quiet)
    for _ in range(100):
        if os.path.exists(f'/tmp/.X11-unix/X{display}'): break
        if xvfb.poll() is not None: raise RuntimeError('Virtual display failed to start')
        time.sleep(.1)
    else: raise RuntimeError('Virtual display timed out')
    wm = subprocess.Popen(['openbox'], env=dict(os.environ, DISPLAY=f':{display}'), **quiet)
    displays[slot] = {'processes': [xvfb, wm], 'modes': set()}


def pin_windows(item):
    """Best effort: a browser can reopen at a remembered position, partly off a fitted screen."""
    try: subprocess.run(['python3', f'{APP}/pin_windows.py', f':{item["display"]}'], capture_output=True, timeout=10)
    except subprocess.TimeoutExpired: pass


def fit_screen(item, width, height):
    """Resize the virtual display to wrap a page viewport, so viewers have no dead space to pan over."""
    w, h = min(int(width) + FRAME[0], MAX_SCREEN[0]), min(int(height) + FRAME[1], MAX_SCREEN[1])
    mode = f'{w}x{h}'

    def xrandr(*args):
        subprocess.run(['xrandr', '-display', f':{item["display"]}', *args], check=True, capture_output=True, timeout=10)
    modes = displays[item['slot']]['modes']
    if (w, h) != MAX_SCREEN and mode not in modes:
        xrandr('--newmode', mode, '0', *map(str, (w, 0, 0, w, h, 0, 0, h)))
        xrandr('--addmode', 'screen', mode)
        modes.add(mode)
    xrandr('--output', 'screen', '--mode', mode)
    pin_windows(item)


# ---- sessions ----

def new_session(project, engine):
    """Reserve a slot. Call with state_lock held."""
    if len(state) >= MAX_PROJECTS:
        raise RuntimeError(f'All {MAX_PROJECTS} browser slots are in use ({", ".join(sorted(state))}). Close one with browser_session first.')
    slot = next(i for i in range(SLOTS) if i not in {v['slot'] for v in state.values()})
    item = {
        'project': project, 'slot': slot, 'engine': engine, 'display': 110 + slot, 'port': 12200 + slot, 'processes': [],
        'directory': os.path.join(WORK_ROOT, project),
        'profile_dir': os.path.join(PROFILES_ROOT, project, 'profile' if engine == 'firefox' else 'profile-camoufox'),
        'lock': threading.RLock(),  # one browser call at a time
        'ready': threading.Event(), 'gone': threading.Event(), 'closed': False, 'error': None,
        'last_call_at': 0.0, 'active_at': time.monotonic(),
    }
    state[project] = item
    return item


def stop_processes(item):
    for proc in reversed(item['processes']):
        try: os.killpg(proc.pid, signal.SIGTERM)
        except ProcessLookupError: pass
    for proc in item['processes']:
        try: proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            try: os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError: pass
            try: proc.wait(timeout=2)
            except subprocess.TimeoutExpired: pass
    # Playwright starts the browser in its own process group, so make sure it is gone too.
    subprocess.run(['pkill', '-KILL', '-f', '--', f'-profile {re.escape(item["profile_dir"])}( |$)'], check=False)


def wipe_profile(project):
    shutil.rmtree(os.path.join(PROFILES_ROOT, project), ignore_errors=True)


def end_session(item, wipe=False):
    """Stop a session at once, even mid-call. Its slot is only released when everything has stopped."""
    with state_lock:
        first, item['closed'] = not item['closed'], True
    if not first:
        item['gone'].wait(30)
        if wipe: wipe_profile(item['project'])
        return
    try:
        stop_processes(item)
        shutil.rmtree(item['directory'], ignore_errors=True)
        if wipe: wipe_profile(item['project'])
    finally:
        with state_lock:
            if state.get(item['project']) is item: del state[item['project']]
        item['gone'].set()


def spawn(item, args, extra_env=None, log=False):
    out = None if log else subprocess.DEVNULL
    with state_lock:
        if item['closed']: raise RuntimeError('Session was closed while starting')
        proc = subprocess.Popen(args, env=dict(os.environ, DISPLAY=f':{item["display"]}', **(extra_env or {})), stdin=subprocess.DEVNULL, stdout=out, stderr=out, start_new_session=True)
        item['processes'].append(proc)
    return proc


def wait_port(port, process):
    for _ in range(300):
        if process.poll() is not None: raise RuntimeError('Browser component exited during startup')
        try:
            with socket.create_connection(('127.0.0.1', port), timeout=.1): return
        except OSError: time.sleep(.1)
    raise RuntimeError('Browser component timed out during startup')


def write_config(item, config, name='playwright-config.json'):
    path = os.path.join(item['directory'], name)
    with open(path, 'w') as f: json.dump(config, f)
    return path


def firefox_setup(item):
    """Return (extra_env, config_path, executable) for a stock Firefox session."""
    base = LOCALE.split('-')[0]
    languages = list(dict.fromkeys([LOCALE, *(['en-US'] if base == 'en' else []), base]))
    with open(f'{APP}/playwright-config.json') as f: config = json.load(f)
    with open(f'{APP}/init-script.js') as f: script = f.read().replace('__LANGUAGES__', json.dumps(languages))
    script_path = os.path.join(item['directory'], 'init-script.js')
    with open(script_path, 'w') as f: f.write(script)
    config['browser']['initScript'] = [script_path]
    config['browser']['launchOptions']['firefoxUserPrefs']['intl.accept_languages'] = ', '.join(languages)
    config['browser']['contextOptions'].update(locale=LOCALE, timezoneId=TIMEZONE)
    return {}, write_config(item, config), FIREFOX


def camoufox_setup(item):
    """Return (extra_env, config_path, executable) for a Camoufox session; its fingerprint persists per project."""
    settings_path = os.path.join(PROFILES_ROOT, item['project'], 'camou.json')
    r = subprocess.run([CAMOU_PY, f'{APP}/camou_env.py', settings_path], capture_output=True, text=True, timeout=120)
    if r.returncode != 0: raise RuntimeError('Camoufox setup failed: ' + (r.stderr or r.stdout)[-500:])
    settings = json.loads(r.stdout.strip().splitlines()[-1])
    with open(f'{APP}/playwright-config.json') as f: config = json.load(f)
    prefs = dict(config['browser']['launchOptions']['firefoxUserPrefs'], **settings['prefs'])
    for key in ('media.peerconnection.ice.proxy_only', 'media.peerconnection.ice.no_host', 'webgl.vendor-string-override', 'webgl.renderer-string-override', 'pdfjs.disabled'):
        prefs.pop(key, None)  # Camoufox sets these itself
    config['browser']['launchOptions']['firefoxUserPrefs'] = prefs
    # This build closes the browser if the client cannot answer its server-initiated ping.
    return dict(settings['env'], PLAYWRIGHT_MCP_PING_TIMEOUT_MS='0'), write_config(item, config), settings['executable']


def start_session(item):
    port = item['port']
    for path in (item['directory'], item['profile_dir']): os.makedirs(path, mode=0o700, exist_ok=True)
    ensure_display(item['slot'])
    fit_screen(item, *VIEWS['desktop'])
    if item['engine'] == 'camoufox':
        # Camoufox speaks an older Juggler protocol, so it runs on a matching older MCP build.
        extra_env, config, executable = camoufox_setup(item)
        command = [CAMOU_MCP, '--allowed-hosts', f'127.0.0.1:{port},localhost:{port}', '--init-page', f'{APP}/fields.js']
    else:
        extra_env, config, executable = firefox_setup(item)
        command = ['playwright-mcp', '--no-webmcp']
    command += ['--host', '127.0.0.1', '--port', str(port), '--config', config, '--shared-browser-context',
                '--user-data-dir', item['profile_dir'], '--executable-path', executable, '--output-dir', item['directory']]
    if PROXY_SERVER: command += ['--proxy-server', PROXY_SERVER, '--proxy-bypass', PROXY_BYPASS]
    wait_port(port, spawn(item, command, extra_env, log=True))
    client = requests.Session()
    client.trust_env = False
    client.headers.update({'Accept': 'application/json, text/event-stream', 'Content-Type': 'application/json'})
    url = f'http://127.0.0.1:{port}/mcp'
    r = client.post(url, json={'jsonrpc': '2.0', 'id': 1, 'method': 'initialize', 'params': {'protocolVersion': '2025-03-26', 'capabilities': {}, 'clientInfo': {'name': 'agent-browser-pw', 'version': '1'}}}, timeout=20)
    payload(r)
    client.headers['mcp-session-id'] = r.headers['mcp-session-id']
    client.post(url, json={'jsonrpc': '2.0', 'method': 'notifications/initialized'}, timeout=20).raise_for_status()
    item.update(client=client, url=url)


def open_project(project, engine=None):
    """Return the project's live session, starting it if needed. Only callers of the same project wait for it."""
    engine = engine or DEFAULT_ENGINE
    if engine not in ENGINES: raise ValueError('engine must be camoufox or firefox')
    while True:
        with state_lock:
            item = state.get(project)
            if item is None:
                item = new_session(project, engine)
                break
        if item['closed']:
            if not item['gone'].wait(30): raise RuntimeError(f'Project {project} is still closing; try again shortly.')
            continue
        if not item['ready'].wait(180): raise RuntimeError(f'Project {project} is still starting; try again shortly.')
        if item['error']: raise RuntimeError(item['error'])
        if item['closed']: continue
        if all(p.poll() is None for p in item['processes']): return item
        end_session(item)  # its MCP process died: start again
    try:
        start_session(item)
    except BaseException as e:
        item['error'] = str(e)
        item['ready'].set()
        end_session(item)
        raise
    item['active_at'] = time.monotonic()
    item['ready'].set()
    return item


def payload(r):
    if r.status_code >= 400: raise RuntimeError(f'Browser MCP HTTP {r.status_code}: {r.text[:400]}')
    content = r.content.decode('utf-8', 'replace')  # r.text guesses Latin-1 for event streams and garbles non-ASCII
    # A slow call can return several events (e.g. a ping before the result), so parse each and keep the reply.
    chunks = [line[6:] for line in content.splitlines() if line.startswith('data: ')] if content.startswith('event:') else [content]
    try: return next(m for m in map(json.loads, chunks) if 'result' in m or 'error' in m)
    except (ValueError, StopIteration):
        raise RuntimeError(f'Browser MCP returned no usable reply (HTTP {r.status_code}, {len(content)} bytes): {content[:400]!r}')


def invoke(project, name, args):
    item = open_project(project)
    if not item['lock'].acquire(timeout=30):
        raise RuntimeError(f'Project {project} is busy with another browser call; wait a moment, or close the session.')
    try:
        if item['last_call_at']: time.sleep(max(0, MIN_CALL_INTERVAL_S - (time.monotonic() - item['last_call_at'])))
        resize = name == 'browser_resize'
        item['active_at'] = time.monotonic()
        try:
            if resize: fit_screen(item, *MAX_SCREEN)  # full size first, so the window is never squeezed
            result = payload(item['client'].post(item['url'], json={'jsonrpc': '2.0', 'id': 2, 'method': 'tools/call', 'params': {'name': name, 'arguments': args}}, timeout=120))
            if 'error' in result: raise RuntimeError(result['error'].get('message', 'Browser MCP error'))
            if resize and not result['result'].get('isError'): fit_screen(item, args['width'], args['height'])
            elif not item['last_call_at']: pin_windows(item)  # the first call is what launches the browser window
            return result['result']
        except requests.RequestException as e:
            if item['closed']: raise RuntimeError(f'Project {project} was closed during this call.') from None
            raise RuntimeError(f'Browser call failed: {type(e).__name__}') from None
        finally:
            item['last_call_at'] = item['active_at'] = time.monotonic()
    finally:
        item['lock'].release()


def reap_idle():
    """Close sessions nobody is using. An open viewer counts as use, so a handover is never cut short."""
    while True:
        time.sleep(min(60, max(1, IDLE_TIMEOUT_S / 4)))
        with state_lock: items = list(state.values())
        for item in items:
            if not item['ready'].is_set() or not item['lock'].acquire(blocking=False): continue
            try: idle = time.monotonic() - item['active_at'] > IDLE_TIMEOUT_S
            finally: item['lock'].release()
            if idle:
                print(f'closing idle session {item["project"]}', flush=True)
                end_session(item)


def browser_session(project, args):
    action, view = args.get('action'), args.get('view')
    if action == 'open':
        if view is not None and view not in VIEWS: raise ValueError('view must be desktop or phone')
        item = open_project(project, args.get('engine'))
        if view:
            resized = invoke(project, 'browser_resize', dict(zip(('width', 'height'), VIEWS[view])))
            if resized.get('isError'): raise RuntimeError(resized['content'][0]['text'])
        return (f'Project {project} is ready (engine: {item["engine"]}). To hand over: call open with view=phone, then send the user this link: '
                f'{VIEWER_URL}/b{item["slot"] + 1}/?embed=1&usr=owner (it belongs to this session slot, so use the one from the latest reply). '
                'They need the viewer password; never ask for it or send it. Pause browser calls until they say they are done, then call open with view=desktop.')
    if action not in ('close', 'reset'): raise ValueError('action must be open, close or reset')
    wipe = action == 'reset'
    with state_lock: item = state.get(project)
    if item: end_session(item, wipe=wipe)
    elif wipe: wipe_profile(project)
    return f'Project {project} closed and its saved profile wiped.' if wipe else f'Project {project} closed (saved profile kept).'


# ---- HTTP ----

class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *args): pass

    def reply(self, status, body=None, headers=()):
        data = b'' if body is None else json.dumps(body).encode()
        self.send_response(status)
        if data: self.send_header('Content-Type', 'application/json')
        for header in headers: self.send_header(*header)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)


class MCP(Handler):
    def do_GET(self):
        if self.path == '/health': return self.reply(200, {'ok': True, 'sessions': len(state)})
        self.reply(405)

    def do_DELETE(self): self.reply(204)

    def rejection(self):
        """Return (status, message, headers) if the request must not be handled."""
        host = self.headers.get('Host', '').lower()
        if self.path != '/mcp': return 404, 'Not found', ()
        if not {host, re.sub(r':\d+$', '', host)} & ALLOWED_HOSTS or self.headers.get('Origin'):
            return 403, 'Host or origin rejected (see ALLOWED_HOSTS)', ()
        if AUTH_TOKEN and not hmac.compare_digest(self.headers.get('Authorization', '').encode(), f'Bearer {AUTH_TOKEN}'.encode()):
            return 401, 'Missing or wrong bearer token', (('WWW-Authenticate', 'Bearer'),)
        if self.headers.get('Content-Type', '').split(';', 1)[0].strip().lower() != 'application/json':
            return 415, 'MCP requires application/json', ()
        if not self.headers.get('Content-Length', '').isdigit(): return 411, 'Content-Length required', ()
        if int(self.headers['Content-Length']) > 1048576: return 413, 'Request too large', ()

    def do_POST(self):
        rejected = self.rejection()
        if rejected:
            self.close_connection = True  # the body was not read
            return self.reply(rejected[0], {'error': rejected[1]}, (*rejected[2], ('Connection', 'close')))
        try:
            req = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            method, ident, params = req.get('method'), req.get('id'), req.get('params') or {}
        except (ValueError, AttributeError):
            return self.reply(400, {'jsonrpc': '2.0', 'id': None, 'error': {'code': -32700, 'message': 'Invalid JSON-RPC request'}})
        if ident is None: return self.reply(202)
        if method == 'initialize': result = {'protocolVersion': params.get('protocolVersion', '2025-03-26'), 'capabilities': {'tools': {}}, 'serverInfo': {'name': 'agent-browser-pw', 'version': '1.0'}}
        elif method == 'ping': result = {}
        elif method == 'tools/list': result = {'tools': TOOLS}
        elif method == 'tools/call': result = self.call(params)
        else: return self.reply(200, {'jsonrpc': '2.0', 'id': ident, 'error': {'code': -32601, 'message': 'Method not found'}})
        self.reply(200, {'jsonrpc': '2.0', 'id': ident, 'result': result})

    def call(self, params):
        try:
            name, args = params.get('name'), copy.copy(params.get('arguments') or {})
            if name not in TOOL_NAMES: raise ValueError(f'Unknown tool: {name}')
            project = valid_project(args.pop('project', None))
            if name != 'browser_session': return invoke(project, name, args)
            return {'content': [{'type': 'text', 'text': browser_session(project, args)}]}
        except Exception as e:
            return {'isError': True, 'content': [{'type': 'text', 'text': str(e) or type(e).__name__}]}


class Fields(Handler):
    """GET /<slot>/fields: where the visible text fields are (never their contents), for the viewer's native inputs."""

    def do_GET(self):
        match = re.fullmatch(r'/([1-3])/fields', urlsplit(self.path).path)
        if not match: return self.reply(404)
        slot = int(match.group(1)) - 1
        with state_lock: item = next((v for v in state.values() if v['slot'] == slot and not v['closed']), None)
        body = {'open': bool(item), 'fields': []}
        if item:
            item['active_at'] = time.monotonic()
            if item['engine'] == 'camoufox':
                try: body.update(requests.get(f'http://127.0.0.1:{12300 + slot}/', timeout=3).json())
                except (requests.RequestException, ValueError): body['busy'] = True
        self.reply(200, body, (('Cache-Control', 'no-store'),))


def shutdown(*_):
    threads = [threading.Thread(target=end_session, args=(item,)) for item in list(state.values())]
    for t in threads: t.start()
    for t in threads: t.join(15)
    os._exit(0)


if __name__ == '__main__':
    os.makedirs(WORK_ROOT, mode=0o700, exist_ok=True)
    if not os.access(PROFILES_ROOT, os.W_OK): raise SystemExit(f'{PROFILES_ROOT} is not writable by uid {os.getuid()}')
    with open('/tmp/.X11-unix/ipc-namespace', 'w') as f: f.write(os.readlink('/proc/self/ns/ipc'))  # lets viewers notice they must reattach
    for slot in range(SLOTS): ensure_display(slot)
    signal.signal(signal.SIGTERM, lambda *_: threading.Thread(target=shutdown).start())
    if IDLE_TIMEOUT_S > 0: threading.Thread(target=reap_idle, daemon=True).start()
    threading.Thread(target=ThreadingHTTPServer(('0.0.0.0', 6080), Fields).serve_forever, daemon=True).start()
    ThreadingHTTPServer(('0.0.0.0', 8931), MCP).serve_forever()
