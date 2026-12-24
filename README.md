# agent-browser-pw

A self-hosted browser for AI agents, with a live view you can take over from your phone.

Agents drive it over [MCP](https://modelcontextprotocol.io). When a site needs you to sign in, the agent sends you a link. You open it on your phone, log in with your own password manager, and hand the browser back. The login is saved for next time.

- **Full browser control over MCP:** the [Playwright MCP](https://github.com/microsoft/playwright-mcp) tools (navigate, click, type, snapshot, screenshot and so on).
- **Handover:** a private live view of the same browser, for logins, codes, or checking the agent's work.
- **Works with phone password managers:** real input fields sit over the page's own fields, so your keyboard and password manager open as normal, for logins, one-time codes and payment cards.
- **Multiple profiles:** each named project gets its own browser, cookies, logins and fingerprint. Up to three run at once.
- **SOCKS5 proxy:** send browser traffic through a residential connection, such as a small proxy at home.
- **[Camoufox](https://camoufox.com) by default,** a Firefox build with a consistent fingerprint. Stock Firefox is also included.

## Quick start

You need Docker 25 or later with Compose v2.24 or later, on 64-bit Intel/AMD or ARM. Allow about 3 GB of free memory and 10 GB of disk.

```bash
git clone https://github.com/pierswingfield/agent-browser-pw
cd agent-browser-pw
cp .env.example .env      # then set VIEWER_PASSWORD
docker compose up -d --build
```

The first build downloads about 2 GB and takes several minutes. Then add the MCP server to your agent:

```bash
claude mcp add --transport http agent-browser http://127.0.0.1:8931/mcp
```

or, for clients that use a JSON config:

```json
{ "mcpServers": { "agent-browser": { "type": "http", "url": "http://127.0.0.1:8931/mcp" } } }
```

**Set your client's tool timeout to 60–120 seconds.** The first call to a project starts a browser, which some gateways' 10-second default will cut off.

## Using it

Every tool takes a `project` name (lowercase letters, digits and hyphens). Using a new name creates a new profile.

| Call | What it does |
|---|---|
| `browser_session` `{project, action: "open"}` | Start or resume a project's browser, and get its handover link |
| `browser_session` `{project, action: "open", view: "phone"}` | Switch to a phone-sized page, ready to hand over |
| `browser_session` `{project, action: "open", view: "desktop"}` | Switch back afterwards |
| `browser_session` `{project, action: "close"}` | Stop the browser and keep the profile |
| `browser_session` `{project, action: "reset"}` | Stop the browser and wipe the profile |

Add `engine: "firefox"` when opening to use stock Firefox. The two engines keep separate logins.

A browser closes by itself after 30 minutes with no calls and no open viewer. Its profile is kept.

## Handover

1. The agent opens the project with `view: "phone"` and sends you the link.
2. You open it, enter `VIEWER_PASSWORD`, and use the page. Tap a field to get your keyboard and password manager. The round ⌨︎ button types anywhere else.
3. You tell the agent you are done, and it switches back to `view: "desktop"`.

Pausing is a convention, not a lock: the agent can still act while you are connected. Always use the newest link, because links belong to browser slots rather than projects.

### Opening it from your phone

By default the viewer only works on the machine running it. For other devices you need two things:

- **An HTTPS address** for the viewer. Password managers generally only fill on HTTPS.
- **An IP address your phone can reach** for the video, which connects directly on ports 52111–52113 (TCP and UDP).

A private network such as [Tailscale](https://tailscale.com) gives you both. Run:

```bash
tailscale serve --bg --https=8444 http://127.0.0.1:8444
```

and set these in `.env`, then run `docker compose up -d`:

```bash
VIEWER_URL=https://your-machine.your-tailnet.ts.net:8444
WEBRTC_IP=100.x.y.z        # from: tailscale ip -4
```

Any HTTPS reverse proxy that supports WebSockets works too.

Your password manager will match logins to the viewer's address, not to the site shown inside it. Search for the site's entry by name the first time.

## Proxy

```bash
BROWSER_PROXY_SERVER=socks5://100.64.0.2:1080
```

All projects use the proxy, and DNS lookups go through it too. Set `BROWSER_LOCALE` and `BROWSER_TIMEZONE` to match its location.

Proxies that need a username and password are not supported. Use one that allows your IP address, or run your own (such as `microsocks` or `dante`) on a machine at home, reachable only over your VPN.

## Settings

All settings are in [`.env.example`](.env.example). Run `docker compose up -d` after changing them.

To connect from another container, join it to the `agent-browser-pw_default` network and use `http://browser:8931/mcp`.

## Security

- **Project names are labels, not access controls.** Any connected agent can use any project, including its logged-in accounts. Only connect agents you trust, and prefer accounts with limited access.
- Ports are only open on this machine unless you change `WEBRTC_IP`. **Do not expose the MCP server or viewer to the internet.** Set `MCP_AUTH_TOKEN` if others can use the machine.
- What you type in the viewer is passed to the page as key presses. The viewer does not store or log it, but an agent can read whatever the page shows it.
- Follow the terms of the sites you visit.

## Maintenance

- **After a reboot,** run `docker compose up -d` if a viewer has not come back. Docker cannot restart viewers before the browser they attach to.
- **Update** with `git pull && docker compose up -d --build`. Profiles are kept.
- **Back up** the `agent-browser-pw_profiles` volume. It contains live logins, so treat it like a password.
- **If a build fails with "rate limit exceeded",** wait an hour, or set `GITHUB_TOKEN` in your shell to any GitHub token and build again.
- **Upgrading Camoufox:** saved fingerprints point to an exact browser build. After changing `CAMOUFOX_VERSION`, reset your Camoufox projects.
- **Test** a running stack with `python3 tests/smoke.py`.

## How it fits together

```
agent ── MCP :8931 ──► browser   one MCP server, up to three browsers, each on its own display
                          ▲
you ─── HTTPS :8444 ─► gateway ─► viewer-1..3   live view and input (neko)
```

Built on [neko](https://github.com/m1k1o/neko), [Camoufox](https://github.com/daijro/camoufox) and [Playwright MCP](https://github.com/microsoft/playwright-mcp).

## Licence

[MIT](LICENSE). The projects it builds on have their own licences: see [NOTICE](NOTICE).
