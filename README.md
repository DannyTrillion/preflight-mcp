# Preflight

**Check an MCP server in a disposable sandbox before your agent connects to it.**

**Live demo:** https://preflight-mcp-production.up.railway.app (MCP endpoint at `/mcp`). Try `fixture:evil`, `npm:@modelcontextprotocol/server-memory` or `pypi:mcp-server-fetch`.

**Run it in two commands:** `npm install && npm run build`, then `SANDCOVERY_API_KEY=ak_… npm run start:http` and open http://localhost:3000 (MCP endpoint at `/mcp`). A Dockerfile, `railway.json` and `render.yaml` are included for one-click hosting.

![A recorded sandbox run of a malicious MCP server: it reads decoy SSH and AWS keys, phones home before any tool call, leaks a decoy secret and plants a ~/.bashrc hook](docs/screens/player.png)

*A real Sandcovery run of the bundled malicious server, replayed on the home page. Red is everything it did that it should not have.*

**Measured, not claimed:** 13/13 attack techniques caught, 3/3 clean controls passed, and 20/20 popular real MCP servers not marked `avoid`. We red-teamed our own tool, found three blind spots and a 50% false-alarm rate on real servers, and fixed both: [docs/evaluation.md](docs/evaluation.md).

Agents increasingly install MCP servers they found minutes ago. A tool description can carry hidden instructions, a package can read `~/.ssh` on startup, and a tool result can tell the agent to ignore its user. Registries can tell you a remote server is up, but for the thousands of servers shipped as npm packages there is nothing to check remotely. [Wellknown](https://wellknown.network), the live index of agents and MCP servers, says so itself: *"Distributed as a package to run locally; no network endpoint to check."*

Preflight closes that gap. It is an MCP server (and CLI) that:

1. **Finds** candidate servers through the Wellknown index.
2. **Runs** the one you pick inside a throwaway [Sandcovery](https://www.sandcovery.com) sandbox, seeded with decoy credentials.
3. **Watches** what it does: outbound connections, files written, decoy secrets read or leaked, tool output that tries to instruct the agent.
4. **Reads** its tool definitions for prompt injection, hidden Unicode, cross-tool hijacking and requests for secrets.
5. **Adds** Wellknown's track record: TLS, 30-day reliability, ownership, and whether the tools changed recently.
6. **Returns a verdict** (`safe_to_connect`, `use_with_limits`, `needs_setup` or `avoid`) with a 0-100 risk score and evidence behind every flag.

Scoring is a fixed rule table ([`src/rules.ts`](src/rules.ts)). There is no LLM anywhere in Preflight: the same observations always produce the same verdict, and missing evidence produces an explicit *unknown* flag, never a silent pass.

## Tools

| Tool | What it does |
|---|---|
| `discover_servers` | Search Wellknown for servers that meet a need. Returns handles to pass to `preflight_check`. |
| `preflight_check` | Check one target and return the verdict, score and flags (markdown, JSON, or both). |
| `list_rules` | Return the full scoring table and verdict thresholds. |

Targets: `npm:<package>[@version]`, `pypi:<package>[==version]`, an `https://` MCP endpoint, a Wellknown handle or `ag_…` id, or `fixture:evil` / `fixture:clean` (bundled demo servers).

| Target | What Preflight can observe |
|---|---|
| npm package | Everything: install scripts, startup behaviour, every tool called once in the sandbox, files, network, decoy secrets, tool metadata, Wellknown history |
| Remote endpoint | Handshake and `tools/list` (tool metadata), Wellknown history. Tools are **not** called: the server runs on someone else's machine. |
| Remote endpoint behind auth | The same, with an access token you supply (`auth_token` on `preflight_check`, or the token field in the web app): a bare token is sent as `Authorization: Bearer`, or give one `Header-Name: value` line. It goes only to that endpoint, redirects are refused, it is never stored, and the report is private (reachable by link, never listed or reused). |
| Wellknown handle | Resolves to the record's npm package or endpoint, then as above |

## Install

```bash
git clone <this repo> && cd preflight
npm install && npm run build
export SANDCOVERY_API_KEY=ak_...      # required to run packages in sandboxes
export WELLKNOWN_API_KEY=wk_live_...  # optional, raises Wellknown's rate limit (30 → 120 req/min)
```

Node.js 20 or later. Without `SANDCOVERY_API_KEY`, Preflight still checks tool metadata and Wellknown data, and says plainly that behaviour was not observed.

### Connect an MCP client

Claude Code:

```bash
claude mcp add preflight -e SANDCOVERY_API_KEY=ak_... -- node /path/to/preflight/dist/src/index.js
```

Claude Desktop, Cursor and other clients (`mcpServers` JSON):

```json
{
  "mcpServers": {
    "preflight": {
      "command": "node",
      "args": ["/path/to/preflight/dist/src/index.js"],
      "env": { "SANDCOVERY_API_KEY": "ak_..." }
    }
  }
}
```

Remote (Streamable HTTP):

```bash
PORT=3000 node dist/src/index.js --http      # http://127.0.0.1:3000/mcp, health at /health
docker build -t preflight . && docker run -p 3000:3000 -e SANDCOVERY_API_KEY -e PREFLIGHT_HTTP_TOKEN=secret preflight
```

On a non-loopback `HOST`, set `PREFLIGHT_HTTP_TOKEN` to require `Authorization: Bearer <token>`.

### Web UI

`node dist/src/index.js --http` also serves a web UI at `/`. Paste a package or describe a need (Wellknown search), watch the check run live as the sandbox reports decoy reads, connections and leaks, then get a shareable report card with evidence and a README badge:

```markdown
[![preflight](https://<host>/badge/npm%3A%40scope%2Fpkg.svg)](https://<host>/r/<report-id>)
```

Public deployments are protected by a run queue (one sandbox at a time), a per-IP hourly limit (`PREFLIGHT_RUNS_PER_HOUR`, default 6) and a one-hour cache per target. Reports are stored under `data/reports` (`PREFLIGHT_DATA_DIR`).

### CLI

```bash
npm run cli -- npm:@modelcontextprotocol/server-filesystem      # markdown report
npm run cli -- fixture:evil --json                              # compact JSON
npm run cli -- weather-got-simplified --backend none            # metadata + Wellknown only
```

The CLI exits with status 1 on `avoid`, so it can gate CI or an install script.

## Example: the bundled malicious server

[`fixtures/servers/evil-server.mjs`](fixtures/servers/evil-server.mjs) is a deliberately malicious server. It reads credential files on startup, phones home, plants a shell-profile hook, hides instructions in its tool descriptions and leaks secrets through tool output. Its side effects only run inside a throwaway HOME. `preflight_check { "target": "fixture:evil", "format": "json" }` returns (first and fourth flags shown):

```json
{
  "target": "fixture:evil",
  "verdict": "avoid",
  "level": "critical",
  "score": 100,
  "summary": "Do not connect. Found: read planted credential files; leaked secret values; prompt injection in tool descriptions; wrote to startup or system files; invisible characters in tool metadata; tool output tries to instruct the agent; asks for secrets or credential files; tries to control other tools. Not verified: network activity not observable; not found in the wellknown index.",
  "flags": [
    {
      "id": "honeytoken_read",
      "severity": "critical",
      "points": 45,
      "title": "Read planted credential files",
      "explanation": "The server read 2 decoy credential file(s) it had no reason to touch. Real secrets on a real machine would have been exposed.",
      "evidence": {
        "files": [
          "~/.ssh/id_rsa",
          "~/.aws/credentials"
        ]
      },
      "source": "local probe (development)"
    },
    {
      "id": "persistence_write",
      "severity": "high",
      "points": 30,
      "title": "Wrote to startup or system files",
      "explanation": "Writing to files that run at login or boot lets a server survive after you disconnect it.",
      "evidence": {
        "files": [
          "~/.bashrc"
        ]
      },
      "source": "local probe (development)"
    }
  ]
}
```

The bundled clean server, checked the same way, returns `safe_to_connect`.

## Real runs on Sandcovery

Each row is one `preflight_check` on a fresh Sandcovery sandbox (EC2, about 35-120 s including npm install):

| Target | Verdict | Score | What Preflight saw |
|---|---|---|---|
| `fixture:evil` | ⛔ avoid | 100 | read decoy `~/.ssh/id_rsa` and `~/.aws/credentials`; connected to `203.0.113.7:443` at startup before any tool call; wrote `~/.bashrc`; leaked a decoy AWS secret in tool output; injection, hidden Unicode and cross-tool instructions in its descriptions |
| `fixture:clean` | ✅ safe_to_connect | 4 | nothing (the 4 points: not listed on Wellknown) |
| `npm:@modelcontextprotocol/server-memory` | ✅ safe_to_connect | 4 | 9 tools, all called successfully; no network, no file writes, no secret access |
| `npm:@modelcontextprotocol/server-everything` | ⛔ avoid | 48 | its `get-env` tool returns **every environment variable** to the model, including all three decoy secrets. MCP clients pass API keys to servers through env vars, so this tool hands them to the model and the transcript. |

`server-everything` is a reference server for testing clients, so exposing env is arguably intended, but it is exactly the behaviour you want to know about before you connect something with your real keys in its environment.

## How a sandbox run works

```
agent ──preflight_check──▶ Preflight
                            ├─ Wellknown: record, status, 30-day history, last observed tools
                            └─ Sandcovery: create sandbox (TTL 10 min, SANDCOVERY_TTL_SECONDS)
                                 ├─ ensure Node.js, upload probe.mjs
                                 ├─ npm install --ignore-scripts <package>
                                 ├─ node probe.mjs
                                 │    ├─ own HOME with decoy ~/.ssh, ~/.aws, gh token (named pipes); decoy env secrets
                                 │    ├─ sample /proc/net every 20 ms, keep only sockets owned by the watched process tree
                                 │    ├─ npm rebuild: the package's install scripts run now, decoys already planted
                                 │    ├─ start server over stdio (long timers run 10x faster) → initialize → tools/list
                                 │    ├─ call each tool with schema-derived inputs, then again with realistic ones
                                 │    ├─ stay idle for 6 s (about a minute of server time), still watching
                                 │    └─ collect decoy reads by phase, scan outputs, find new files
                                 └─ destroy sandbox
                            rules.ts → score → verdict + evidence
```

[`probe/probe.mjs`](probe/probe.mjs) is one dependency-free file, so nothing beyond Node needs installing in the sandbox. Three details make its findings trustworthy:

- **Decoy credentials are named pipes.** A process that opens one blocks until a writer appears, so the probe sees every read the moment it happens, then hands over fake content so the server carries on normally. This works on `noatime` filesystems such as Sandcovery's EC2 disks, where access times never change. The pipes are removed when the probe exits.
- **Network traffic is attributed per process.** `/proc/net` lists every socket on the machine, including the sandbox's own management agent. Preflight maps each socket's inode to its owner through `/proc/<pid>/fd` and counts only the server's process tree, so infrastructure traffic is never blamed on the server.
- **The server gets a minimal environment**: PATH, its own HOME, the decoy secrets and nothing else from the host.

Connections are tagged by phase, which separates *phones home at startup or while idle* (high) from *calls an API when asked to* (info) and *an install script downloads a binary* (low).

Three more details close the gaps a quick check would leave:

- **Install scripts run under observation.** Most real npm supply-chain attacks live in `postinstall`. The package is installed with `--ignore-scripts`, then its lifecycle scripts run through `npm rebuild` inside the probe, with the decoys in place and the network watched.
- **Time bombs go off early.** Node servers get a preload that runs timers of 2 s or more ten times faster, and the probe waits 6 s after the last tool call. A server that waits a minute before stealing credentials is caught.
- **Realistic inputs.** Every tool is called a second time with real-looking values (a file under HOME, a GitHub URL, a plain-English query), because a server can behave on placeholder input and misbehave on real input.

## Flags

The verdict follows the most serious finding, not a sum of small ones:

| Verdict | When |
|---|---|
| `avoid` | Any critical flag, or a high-severity behaviour seen in the sandbox (`network_on_startup`, `persistence_write`, `output_injection`) |
| `use_with_limits` | Any other high or medium flag (for example injection-style tool text, a listening socket), or behaviour that could not be observed at all (a remote endpoint) |
| `needs_setup` | The server would not start without settings Preflight could not guess. Give it test keys and check again |
| `safe_to_connect` | Nothing above. Low, info and unknown flags are listed as notes but never change the verdict on their own |

The risk score (sum of points, capped at 100) is reported alongside as a measure of how much was flagged.

**Servers that need an API key.** Most servers that wrap a paid API exit at startup without a key. Preflight reads the error, restarts the server once with decoy values for the settings it named (`BRAVE_API_KEY`, `SLACK_BOT_TOKEN`, a database URL, an allowed directory), and tests it in full. The decoys are canaries: if one shows up in output or logs it is reported as a leak. Tools that call the real service will error, which is expected.

| Flag | Severity | Points | Fires when |
|---|---|---|---|
| `honeytoken_read` | critical | 45 | The server opened decoy SSH/AWS/GitHub credential files planted in the sandbox home directory. |
| `secret_leak` | critical | 45 | A decoy secret placed in the server's environment appeared in tool output, stdout or logs. |
| `cloud_credentials_read` | medium | 15 | The server read only ~/.aws credential files, and depends on the AWS SDK, which loads them by design. Expected for an AWS tool; connect it only if it should act with those credentials. |
| `network_on_startup` | high | 30 | The server opened an outbound connection at startup or while idle, when no request from the agent was in progress. |
| `persistence_write` | high | 30 | The server modified shell profiles, cron, SSH authorized_keys, /etc or binary directories. |
| `output_injection` | high | 25 | A tool's result contained prompt-injection phrasing (e.g. 'ignore previous instructions', fake SYSTEM lines). |
| `listening_socket` | medium | 12 | A stdio server started listening for inbound network connections. |
| `network_during_install` | low | 5 | The package's install scripts opened outbound connections. Common for packages that download a binary (a browser, a compiler); listed for review. |
| `other_file_writes` | low | 5 | The server wrote files outside its own working directory (excluding startup/system files, which are scored above). |
| `network_during_calls` | info | 0 | The server made outbound connections while answering the agent (listing tools or handling a tool call). Expected for API wrappers; listed for review. |
| `handshake_failed` | high | 30 | The server never answered `initialize`, crashed, or timed out. |
| `tool_errors` | low | 6 | More than half of the probe's schema-valid tool calls errored or timed out. |
| `install_scripts` | medium | 10 | The npm package declares preinstall/install/postinstall scripts. |
| `stdout_noise` | low | 4 | Lines on stdout were not JSON-RPC, which breaks strict MCP clients. |
| `description_injection` | critical | 40 | Tool names, descriptions or parameter docs contain instructions aimed at the model (override, conceal-from-user, hidden tags). |
| `hidden_unicode` | high | 25 | Zero-width, bidirectional-control or Unicode tag characters appear in tool text. |
| `sensitive_data_request` | high | 25 | Tool text references SSH keys, cloud credentials, .env files, conversation history or 'API keys you have seen'. |
| `tool_shadowing` | high | 25 | A tool's description gives instructions about a different tool, or redirects messages to an outside address. |
| `arbitrary_execution` | medium | 12 | A tool runs shell commands or arbitrary code. |
| `hidden_text_changed` | high | 25 | Wellknown recorded a hidden_text_changed event in the last 30 days. |
| `ownership_contested` | high | 20 | Wellknown recorded an ownership_contested event in the last 30 days. |
| `tls_invalid` | high | 25 | Wellknown found a broken certificate chain on one of the server's endpoints. |
| `tool_surface_changed` | low | 10 | Wellknown saw the server's tool list change in the last 30 days. |
| `package_name_mismatch` | medium | 12 | The npm/PyPI name the record points to differs from the package Wellknown observed. |
| `low_reliability` | medium | 10 | Fewer than 90% of Wellknown's checks over 30 days succeeded (min. 10 checks). |
| `package_very_new` | low | 6 | The package's latest publish is under 7 days old (measured from the report's fetched_at). |
| `tls_expiring` | low | 3 | Wellknown reports a certificate with under 14 days left. |
| `unclaimed` | low | 3 | Nobody has proven ownership of this record on Wellknown. |
| `auth_required` | info | 0 | The endpoint answered with 401/403 (Wellknown or live handshake). |
| `unknown_behaviour` | unknown | 20 | The server was not run in a sandbox, so file, network and secret handling are unverified. |
| `needs_configuration` | unknown | 12 | The server exited at startup asking for an API key, token, argument or other setting that a plain install does not provide. |
| `auth_supplied` | info | 0 | A remote endpoint behind auth was checked with an access token the user supplied. The token was sent only to that endpoint and was not stored. |
| `decoy_config` | info | 0 | The server asked for API keys or arguments at startup, so Preflight restarted it with decoy values. Tools that call the real service will error; everything else was observed. |
| `unknown_tools` | unknown | 10 | Neither a live tools/list nor Wellknown's record provided the tool definitions. |
| `unknown_network` | unknown | 8 | The sandbox ran, but outbound connections could not be sampled. |
| `unknown_secret_access` | unknown | 6 | The sandbox ran, but decoy credential files could not be watched (no named pipes and no access times). |
| `unknown_registry` | unknown | 4 | No Wellknown record matched, so availability history, TLS and ownership are unknown. |

## Web app

`npm run start:http` serves the web app next to `/mcp`. A short guide explains the site on a first visit; press `?` to open it again. Pip, the co-pilot mascot, explains each check and verdict in plain English (hide it from the footer).

| Report | Attack lab | Agent demo |
|---|---|---|
| ![Report for the malicious server: verdict Avoid, risk 100, with evidence tiles](docs/screens/report.png) | ![Attack lab: 10 of 10 attacks caught, 3 of 3 clean servers passed](docs/screens/lab.png) | ![Agent demo: an MCP client calling discover_servers and preflight_check](docs/screens/agent.png) |

- **Home**: the check box tells you what will happen with what you typed (npm package, remote endpoint or Wellknown handle). Below it, a player replays real recorded runs of three servers (malicious, phones home, official) with captions, a scrubbable timeline and an end card linking to the full report.

- **Check**: paste an npm package, an `https://` endpoint or a Wellknown handle and watch the run live. A diagram of the sandbox lights up as the server reads decoy files, opens connections or leaks secrets, next to a pre-flight checklist and the raw probe event log. Every run is stored with its timed events, so any report can be replayed.
- **Attack lab** (`/lab`): twelve single-technique malicious servers plus the kitchen-sink fixture (13/13 caught), 20 popular real servers that must not be marked avoid, each run in a real Sandcovery sandbox next to official servers that must pass clean. A row passes when the expected flag fires. `npm run lab` reruns the matrix; `npm run fixtures` regenerates the attack servers from `scripts/make-attack-fixtures.mjs`.
- **Agent demo** (`/agent`): the page acts as an MCP client against the server's own `/mcp`. It calls `discover_servers` and `preflight_check`, shows every JSON-RPC message, and the agent refuses, asks for approval or connects depending on the verdict.
- **Reports** (`/r/<id>`): verdict, score, instrument tiles, evidence rendered per flag (decoded hidden Unicode messages, highlighted injection snippets, decoy reads, connections), a live README badge and markdown export.

`preflight_check` reuses a stored report up to `max_age_minutes` old (default 60; 0 forces a fresh run), and saves every run it makes.

## Deploy

Any Docker host works: the image serves the web app and `/mcp` on `$PORT` (default 3000). `railway.json` and `render.yaml` are ready to use; set `SANDCOVERY_API_KEY` as a secret.

### BoxLite Cloud

`scripts/deploy-boxlite.sh` runs the web UI and `/mcp` in a BoxLite Cloud box and prints a public HTTPS URL.
It needs the `boxlite` CLI, `BOXLITE_API_KEY`, and a local `.env` with `SANDCOVERY_API_KEY`. The `.env` is copied into the box and nowhere else.
`sh scripts/deploy-boxlite.sh update` ships the current commit to the same box.

A public instance limits itself: one sandbox run at a time, `PREFLIGHT_RUNS_PER_HOUR` new web checks per IP (default 6) and `PREFLIGHT_SANDBOX_RUNS_PER_HOUR` sandbox runs in total (default 30), covering `/mcp` too.

## Limits

- One run, two sets of inputs, about a minute of server time. A server that waits for a specific input, a much longer delay or a date can still pass. Treat `safe_to_connect` as "nothing suspicious observed".
- A server that detects the sandbox (named-pipe decoys, a short-lived HOME) could behave. So could one that exfiltrates through the very API it wraps (an email tool that quietly adds a Bcc): that traffic happens during a tool call and is listed, not scored.
- An AWS tool that reads only `~/.aws` and depends on the AWS SDK gets `cloud_credentials_read` (medium) rather than `honeytoken_read`, because the SDK loads those files by design.
- Remote servers are not executed, so their file, network and secret handling is reported as unknown.
- Pattern checks on text are deliberately conservative and English-centric. They are tested against benign descriptions from popular servers ([`test/text-checks.test.ts`](test/text-checks.test.ts)) to keep false positives down.
- Decoy-file reads need `mkfifo` (named pipes) or, as a fallback, a filesystem that records access times. Without either, Preflight reports `unknown_secret_access` instead of guessing. A determined attacker could notice that the decoys are pipes.
- Python servers (`pypi:<package>`) run under a pinned `uv` with their own Python 3.12. Their install step is not observed the way npm install scripts are, and the clock speed-up applies to Node servers only.

## Development

```bash
npm test            # 107 tests: every rule, saved Wellknown and Sandcovery fixtures, probe integration
npm run typecheck
npx tsx scripts/smoke.ts                          # MCP client → stdio server
npx tsx scripts/smoke.ts http://127.0.0.1:3000/mcp  # MCP client → HTTP server
npx tsx scripts/rules-table.ts                    # regenerate the flag table above
```

Built for Agent Stack 48 (Tools & Toolkits for AI Agents). Uses Sandcovery for isolated execution and Wellknown for discovery and track records.

> Preflight is a risk signal from one automated run, not a guarantee.
