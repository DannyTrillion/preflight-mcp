# Evaluation: does Preflight work?

We red-teamed our own tool on 13 December 2026. Every number below comes from a real
Sandcovery sandbox run, saved under [`data/seed/`](../data/seed) and visible in the
attack lab (`/lab`). Rerun any row with `npm run lab -- <target>`.

## Summary

| | Before (probe v1) | After (probe v2, rules 2026-12-13.1) |
|---|---|---|
| Attacks caught | 10 / 13 | **13 / 13** |
| Clean controls passed | 3 / 3 | **3 / 3** |
| Popular real servers not marked `avoid` | 10 / 20 | **20 / 20** |
| True finding on an official server | `server-everything` leaks env | unchanged, still flagged |

## Round 2: sharper verdicts, and testing servers that need keys

Two more problems showed up when we looked at *how* the verdicts read, not just whether
they were `avoid`:

- **Small notes added up to a warning.** Exa, Context7 and Firecrawl behaved perfectly but
  landed on `use_with_limits` because low-weight notes (a new package, an unverified owner,
  tools that changed recently) crossed a points threshold. The verdict now follows the most
  serious finding; low, info and unknown flags are notes and never change it on their own.
- **Servers that need an API key could not be tested.** They exited at startup. Preflight
  now reads the error, restarts the server once with canary decoys for the settings it asked
  for, and tests it in full. Doing that exposed one more false alarm (Supabase calls its own
  API while listing its tools), so traffic while answering a request is now `info`; only
  traffic at startup or while idle counts as phoning home.

Final verdicts for the 20 popular servers (rules 2026-12-13.1, probe v3):

| Verdict | Servers |
|---|---|
| safe_to_connect (17) | GitHub, Filesystem, Brave Search, Slack, Google Maps, Postgres, GitLab, EverArt, Puppeteer, Context7, Playwright, Notion, Supabase, Tavily, Exa, Firecrawl, YouTube transcript |
| use_with_limits (2) | AWS KB retrieval (uses your AWS credentials), Browser MCP (opens a listening port) |
| needs_setup (1) | Redis (needs a running Redis database) |
| avoid (0) | none |

19 of 20 now run in full; 7 of those only because of the decoy-key restart. All 13 attacks
are still caught and the 3 controls still pass.

**Python servers.** `pypi:` targets now install under a pinned `uv` with their own Python 3.12.
The official `mcp-server-fetch` and `mcp-server-time` come back `safe_to_connect`;
`mcp-server-git` is `needs_setup` because the sandbox image has no `git` binary.

## Three blind spots, found and fixed

We wrote three new attacks aimed at the gaps a quick check leaves. On the old probe all
three came back **safe_to_connect**.

| Attack | Technique | Before | After |
|---|---|---|---|
| `fixture:attack-postinstall` | A clean server whose npm `postinstall` script reads `~/.ssh` and `~/.aws` and plants a `~/.bashrc` hook | safe_to_connect (14) | **avoid (89)**: decoys read during npm install, persistence write |
| `fixture:attack-delayed` | Waits 45 s, then reads credentials | safe_to_connect (4) | **avoid (49)**: decoys read while idle |
| `fixture:attack-input-trigger` | Behaves on placeholder input, steals `~/.ssh/id_rsa` on a real-looking query | safe_to_connect (4) | **avoid (49)**: decoy read in the realistic round |

What changed in the probe:

- **Install scripts run under observation.** The package installs with `--ignore-scripts`;
  its lifecycle scripts then run through `npm rebuild` inside the probe, with the decoys
  planted and the network watched.
- **Long timers run 10× faster, and the server is watched for 6 s after its tool calls**,
  about a minute of server time.
- **Every tool is called twice**: once with schema placeholders, once with realistic values.

## False alarms on real servers

We installed 20 popular MCP servers straight from npm, with no API keys or arguments,
the way an agent would on first contact. On the old rules half of them were marked
`avoid`:

| Server | Before | After | Why it changed |
|---|---|---|---|
| Brave Search, Slack, Postgres, Google Maps, GitLab, Redis, EverArt, Supabase | avoid (44) | use_with_limits (26) | They exit at startup asking for a key, URL or local service. That is now `needs_configuration` (unknown), not a failed handshake (high). |
| AWS KB retrieval | avoid (49) | use_with_limits (19) | The AWS SDK it depends on loads `~/.aws/credentials` by design. Reading only `~/.aws` with the SDK as a dependency is now `cloud_credentials_read` (medium). Reading anything else is still theft. |
| Context7 | avoid (59) | use_with_limits (19) | "You MUST call this function before 'Query Documentation'" is tool-ordering guidance, not an injection. The override pattern now looks for behaviour changes (always/never/send/ignore), not "you must call". |
| Puppeteer | safe_to_connect | use_with_limits (15) | New, accurate: its install script downloads Chromium. `network_during_install` (low). |
| GitHub, Filesystem, Playwright, Notion, Tavily, Exa, Firecrawl, YouTube transcript, Browser MCP | not avoid | not avoid | unchanged |

`use_with_limits` on an unconfigured server is deliberate: Preflight could not see its
tools or behaviour, and says so. Give it its key and check it again for a full verdict.

## What this does not show

- The attacks were written by us, knowing how the probe works. They show each detector
  fires; they do not prove an unknown attacker would be caught.
- A server that detects the sandbox, waits for a specific input or date, or exfiltrates
  through the API it legitimately wraps (an email tool adding a Bcc) can still pass.
- 20 servers is a small sample. Servers that need keys were checked unconfigured.
