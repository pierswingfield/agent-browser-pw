"""Add the phone layer to neko's web client at build time. Fails the build if a new neko version no longer matches."""
import glob

JS = [
    # bar.js needs neko's client object.
    ('constructor(e){this.client=e,this.canvas.style.cssText=', 'constructor(e){this.client=e,window.__neko=this,this.canvas.style.cssText='),
    # Phone keyboards send capital letters without Shift, which the remote browser would type in lower case.
    ('onKeyDown(e){return this.active?', 'onKeyDown(e){if(e===65505||e===65506)this.shiftHeld=!0;else if(this.active&&!this.shiftHeld&&!this.ctrlDown&&(e>=65&&e<=90||e>=192&&e<=222&&e!==215)){const k=this.client.input;k.key(65505,!0);k.key(e,!0);k.key(e,!1);k.key(65505,!1);this.noKeyUp.add(e);return!1}return this.active?'),
    ('onKeyUp(e){this.noKeyUp.delete(e)||', 'onKeyUp(e){(e===65505||e===65506)&&(this.shiftHeld=!1);this.noKeyUp.delete(e)||'),
]
HTML = [
    ('initial-scale=1.0"', 'initial-scale=1"'),
    ('</head>', '<link rel="stylesheet" href="./style.css"></head>'),
    ('</body>', '<script src="./bar.js"></script></body>'),
]


def patch(path, changes):
    text = open(path, encoding='utf-8').read()
    for old, new in changes:
        if text.count(old) != 1: raise SystemExit(f'{path}: expected one match for {old[:60]!r}, found {text.count(old)}')
        text = text.replace(old, new)
    open(path, 'w', encoding='utf-8').write(text)


bundles = glob.glob('/var/www/assets/index-*.js')
if len(bundles) != 1: raise SystemExit(f'expected one client bundle, found {bundles}')
patch(bundles[0], JS)
patch('/var/www/index.html', HTML)
