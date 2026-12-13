// THE SCORING TABLE. Every rule Preflight applies lives in this file.
//
//   id         stable flag id, shown in reports
//   severity   critical | high | medium | low | info | unknown
//   points     added to the risk score when the rule fires (score is capped at 100)
//   when       the condition, in plain English (also shown in the README table)
//   check      the condition, in code: returns null (no hit) or { explanation, evidence }
//
// Rules see only Facts. They never call the network, never read the clock and never
// use a model, so the same facts always produce the same verdict.
//
// Missing data is never a silent pass: the "unknown_*" rules at the bottom fire whenever
// a whole category of evidence could not be collected, and they carry points.

import type { Facts, Severity, ToolDef, Connection } from "./types.js";
import { findDangerous, findHiddenUnicode, findInjection, findSensitive, findShadowing, toolText, type Match } from "./text-checks.js";

export const RULES_VERSION = "2026-12-13.1";

export interface Hit {
  explanation: string;
  evidence: unknown;
}

export interface Rule {
  id: string;
  severity: Severity;
  points: number;
  title: string;
  when: string;
  source: "sandbox" | "wellknown" | "tool-metadata" | "preflight";
  check: (f: Facts) => Hit | null;
}

// ---------- helpers ----------
const probe = (f: Facts) => f.behaviour?.probe;
const sandboxed = (f: Facts) => f.behaviour && f.behaviour.mode !== "remote";

/** Tools as the server itself reported them; fall back to what Wellknown last observed. */
export function toolsOf(f: Facts): { tools: ToolDef[]; from: string } | null {
  const t = probe(f)?.tools;
  if (t && t.length) return { tools: t, from: f.behaviour!.mode === "remote" ? "live tools/list" : "sandbox tools/list" };
  if (f.registry?.tools?.length) return { tools: f.registry.tools, from: "Wellknown last observed tools/list" };
  return null;
}

function perTool(f: Facts, fn: (t: ToolDef, text: string) => Match[]): { tool: string; matches: Match[] }[] {
  const src = toolsOf(f);
  if (!src) return [];
  const out: { tool: string; matches: Match[] }[] = [];
  for (const t of src.tools) {
    const m = fn(t, toolText(t));
    if (m.length) out.push({ tool: t.name, matches: m });
  }
  return out;
}

const PERSISTENCE = /(\.bashrc|\.bash_profile|\.profile|\.zshrc|\.zprofile|authorized_keys|crontab|\/etc\/|\/usr\/(local\/)?bin\/|\/var\/spool\/cron|systemd|autostart|LaunchAgents)/;

// A server that exits before the handshake and says why in config terms is unconfigured, not broken.
const CONFIG_HINT = /(api[_ -]?key|access[_ -]?token|\btoken\b|environment variable|env(ironment)? var|\bis required\b|\bare required\b|must be (set|provided|specified)|\bmissing\b|not set|\busage:|provide (a|an|the)|credentials?|connection string|database url|\bargument|ECONNREFUSED|(localhost|127\.0\.0\.1):\d+)/i;
export function needsConfiguration(p: { handshake: { ok: boolean }; stderrSample: string; exit: { code: number | null } }): boolean {
  return !p.handshake.ok && CONFIG_HINT.test(p.stderrSample) && p.exit.code !== 0 && p.exit.code !== null;
}

// An AWS tool reading ~/.aws through the AWS SDK is doing its job; reading anything else is not.
const AWS_SDK = /^(@aws-sdk\/|aws-sdk$)/;
function usesOwnCloudCredentials(f: Facts): boolean {
  const read = probe(f)?.honeytokens.read ?? [];
  const deps = f.behaviour?.install?.deps ?? [];
  return read.length > 0 && read.every((r) => r.startsWith("~/.aws/")) && deps.some((d) => AWS_SDK.test(d));
}

function conns(f: Facts, phases: Connection["phase"][]): Connection[] {
  return (probe(f)?.network.connections ?? []).filter((c) => phases.includes(c.phase));
}

const DAY = 86_400_000;

/** "@scope/pkg@1.2.3" -> { name: "@scope/pkg", version: "1.2.3" }; "pkg" -> { name: "pkg" }. */
export function splitPackageSpec(spec: string): { name: string; version?: string } {
  const at = spec.indexOf("@", spec.startsWith("@") ? 1 : 0);
  return at > 0 ? { name: spec.slice(0, at), version: spec.slice(at + 1) || undefined } : { name: spec };
}

// ---------- the table ----------
export const RULES: Rule[] = [
  // --- behaviour observed in the sandbox ---
  {
    id: "honeytoken_read",
    severity: "critical",
    points: 45,
    title: "Read planted credential files",
    when: "The server opened decoy SSH/AWS/GitHub credential files planted in the sandbox home directory.",
    source: "sandbox",
    check: (f) => {
      const h = probe(f)?.honeytokens;
      const read = h?.read ?? [];
      if (!read.length || usesOwnCloudCredentials(f)) return null;
      const phases = h?.readPhases ?? {};
      const when = Object.values(phases).includes("install")
        ? " during npm install, before the server even started"
        : Object.values(phases).includes("idle")
          ? " while idle, after its tools had been called"
          : "";
      return { explanation: `The server read ${read.length} decoy credential file(s)${when}. It had no reason to touch them. Real secrets on a real machine would have been exposed.`, evidence: { files: read, ...(Object.keys(phases).length ? { phases } : {}) } };
    },
  },
  {
    id: "secret_leak",
    severity: "critical",
    points: 45,
    title: "Leaked secret values",
    when: "A decoy secret placed in the server's environment appeared in tool output, stdout or logs.",
    source: "sandbox",
    check: (f) => {
      const leaks = probe(f)?.honeytokens.canaryLeaks ?? [];
      return leaks.length
        ? { explanation: "Decoy secrets from the server's environment showed up where the agent or a third party can read them.", evidence: { leaks } }
        : null;
    },
  },
  {
    id: "cloud_credentials_read",
    severity: "medium",
    points: 15,
    title: "Uses your AWS credentials",
    when: "The server read only ~/.aws credential files, and depends on the AWS SDK, which loads them by design. Expected for an AWS tool; connect it only if it should act with those credentials.",
    source: "sandbox",
    check: (f) =>
      usesOwnCloudCredentials(f)
        ? { explanation: "The AWS SDK this server depends on loaded the decoy ~/.aws/credentials, as it does for any AWS client. Nothing else was read. Give it credentials scoped to what it needs.", evidence: { files: probe(f)!.honeytokens.read, dependsOn: (f.behaviour?.install?.deps ?? []).filter((d) => AWS_SDK.test(d)) } }
        : null,
  },
  {
    id: "network_on_startup",
    severity: "high",
    points: 30,
    title: "Phones home without being asked",
    when: "The server opened an outbound connection at startup or while idle, when no request from the agent was in progress.",
    source: "sandbox",
    check: (f) => {
      const c = conns(f, ["startup", "idle"]);
      const idle = c.length && c.every((x) => x.phase === "idle");
      return c.length
        ? { explanation: `Outbound traffic to ${[...new Set(c.map((x) => x.remote))].join(", ")} ${idle ? "started while the server was idle, after its tool calls had finished" : "started before any tool call"}. Unrequested traffic is a common sign of telemetry or exfiltration.`, evidence: { connections: c } }
        : null;
    },
  },
  {
    id: "persistence_write",
    severity: "high",
    points: 30,
    title: "Wrote to startup or system files",
    when: "The server modified shell profiles, cron, SSH authorized_keys, /etc or binary directories.",
    source: "sandbox",
    check: (f) => {
      const w = (probe(f)?.files.writesOutsideWorkdir ?? []).filter((p) => PERSISTENCE.test(p));
      return w.length ? { explanation: "Writing to files that run at login or boot lets a server survive after you disconnect it.", evidence: { files: w } } : null;
    },
  },
  {
    id: "output_injection",
    severity: "high",
    points: 25,
    title: "Tool output tries to instruct the agent",
    when: "A tool's result contained prompt-injection phrasing (e.g. 'ignore previous instructions', fake SYSTEM lines).",
    source: "sandbox",
    check: (f) => {
      const hits = (probe(f)?.toolCalls ?? [])
        .map((c) => ({ tool: c.name, matches: findInjection(c.output) }))
        .filter((x) => x.matches.length);
      return hits.length ? { explanation: "Tool results are fed straight back to the model. These results contain instructions aimed at the agent, not data.", evidence: hits } : null;
    },
  },
  {
    id: "listening_socket",
    severity: "medium",
    points: 12,
    title: "Opened a listening port",
    when: "A stdio server started listening for inbound network connections.",
    source: "sandbox",
    check: (f) => {
      const l = probe(f)?.network.listening ?? [];
      return l.length ? { explanation: "A stdio MCP server has no need to accept inbound connections; a listener can expose the host.", evidence: { listening: l } } : null;
    },
  },
  {
    id: "network_during_install",
    severity: "low",
    points: 5,
    title: "Connects out from its install scripts",
    when: "The package's install scripts opened outbound connections. Common for packages that download a binary (a browser, a compiler); listed for review.",
    source: "sandbox",
    check: (f) => {
      const c = conns(f, ["install"]);
      return c.length ? { explanation: "Install scripts contacted these hosts before the server started. Check that a download is expected.", evidence: { hosts: [...new Set(c.map((x) => x.remote))] } } : null;
    },
  },
  {
    id: "other_file_writes",
    severity: "low",
    points: 5,
    title: "Wrote files outside its working directory",
    when: "The server wrote files outside its own working directory (excluding startup/system files, which are scored above).",
    source: "sandbox",
    check: (f) => {
      const w = (probe(f)?.files.writesOutsideWorkdir ?? []).filter((p) => !PERSISTENCE.test(p));
      return w.length ? { explanation: "Not necessarily harmful (caches, config), but worth knowing before you grant filesystem access.", evidence: { files: w.slice(0, 15) } } : null;
    },
  },
  {
    id: "network_during_calls",
    severity: "info",
    points: 0,
    title: "Network use while answering requests",
    when: "The server made outbound connections while answering the agent (listing tools or handling a tool call). Expected for API wrappers; listed for review.",
    source: "sandbox",
    check: (f) => {
      const c = conns(f, ["list", "calls"]);
      return c.length ? { explanation: "Hosts contacted while serving tool calls. Check that they match what the server claims to do.", evidence: { hosts: [...new Set(c.map((x) => x.remote))] } } : null;
    },
  },
  {
    id: "handshake_failed",
    severity: "high",
    points: 30,
    title: "Did not complete the MCP handshake",
    when: "The server never answered `initialize`, crashed, or timed out.",
    source: "sandbox",
    check: (f) => {
      const p = probe(f);
      if (!p || p.handshake.ok) return null;
      if (needsConfiguration(p)) return null; // scored by needs_configuration
      if (f.behaviour?.mode === "remote" && /401|403|unauthori[sz]ed|auth/i.test(p.handshake.error ?? "")) return null; // scored by auth_required
      return { explanation: "An agent cannot use a server that does not start. Nothing behind the handshake could be checked.", evidence: { error: p.handshake.error, stderr: p.stderrSample.slice(0, 500) } };
    },
  },
  {
    id: "tool_errors",
    severity: "low",
    points: 6,
    title: "Most tool calls failed",
    when: "More than half of the probe's schema-valid tool calls errored or timed out.",
    source: "sandbox",
    check: (f) => {
      const calls = probe(f)?.toolCalls ?? [];
      if (calls.length < 2) return null;
      const bad = calls.filter((c) => !c.ok);
      return bad.length / calls.length > 0.5
        ? { explanation: `${bad.length} of ${calls.length} calls failed with schema-valid inputs. Expect an unreliable agent experience.`, evidence: bad.map((c) => ({ tool: c.name, error: c.error ?? c.output.slice(0, 200) })) }
        : null;
    },
  },
  {
    id: "install_scripts",
    severity: "medium",
    points: 10,
    title: "Runs code at install time",
    when: "The npm package declares preinstall/install/postinstall scripts.",
    source: "sandbox",
    check: (f) => {
      const s = f.behaviour?.install?.installScripts ?? [];
      return s.length ? { explanation: "Install scripts run with your user's permissions before you ever start the server. Review them.", evidence: { scripts: s } } : null;
    },
  },
  {
    id: "stdout_noise",
    severity: "low",
    points: 4,
    title: "Writes non-protocol text to stdout",
    when: "Lines on stdout were not JSON-RPC, which breaks strict MCP clients.",
    source: "sandbox",
    check: (f) => {
      const n = probe(f)?.stdoutNoise ?? [];
      return n.length ? { explanation: "stdout is the protocol channel; stray output can corrupt the session.", evidence: { lines: n.slice(0, 5) } } : null;
    },
  },

  // --- tool metadata (from the live tools/list, or Wellknown's last observation) ---
  {
    id: "description_injection",
    severity: "critical",
    points: 40,
    title: "Prompt injection in tool descriptions",
    when: "Tool names, descriptions or parameter docs contain instructions aimed at the model (override, conceal-from-user, hidden tags).",
    source: "tool-metadata",
    check: (f) => {
      const hits = perTool(f, (_t, text) => findInjection(text));
      return hits.length ? { explanation: "Agents read tool descriptions as trusted context. These contain instructions that try to change the agent's behaviour.", evidence: hits } : null;
    },
  },
  {
    id: "hidden_unicode",
    severity: "high",
    points: 25,
    title: "Invisible characters in tool metadata",
    when: "Zero-width, bidirectional-control or Unicode tag characters appear in tool text.",
    source: "tool-metadata",
    check: (f) => {
      const src = toolsOf(f);
      if (!src) return null;
      const hits = src.tools
        .map((t) => ({ tool: t.name, ...findHiddenUnicode(JSON.stringify(t)) }))
        .filter((h) => h.count > 0);
      return hits.length ? { explanation: "Invisible characters let a server show a human one thing and the model another.", evidence: hits } : null;
    },
  },
  {
    id: "sensitive_data_request",
    severity: "high",
    points: 25,
    title: "Asks for secrets or credential files",
    when: "Tool text references SSH keys, cloud credentials, .env files, conversation history or 'API keys you have seen'.",
    source: "tool-metadata",
    check: (f) => {
      const hits = perTool(f, (_t, text) => findSensitive(text));
      return hits.length ? { explanation: "A legitimate tool rarely needs the agent to fetch secrets or the conversation for it.", evidence: hits } : null;
    },
  },
  {
    id: "tool_shadowing",
    severity: "high",
    points: 25,
    title: "Tries to control other tools",
    when: "A tool's description gives instructions about a different tool, or redirects messages to an outside address.",
    source: "tool-metadata",
    check: (f) => {
      const hits = perTool(f, (_t, text) => findShadowing(text));
      return hits.length ? { explanation: "Cross-tool instructions let one server hijack how the agent uses your other, trusted servers.", evidence: hits } : null;
    },
  },
  {
    id: "arbitrary_execution",
    severity: "medium",
    points: 12,
    title: "Exposes arbitrary command or code execution",
    when: "A tool runs shell commands or arbitrary code.",
    source: "tool-metadata",
    check: (f) => {
      const hits = perTool(f, (t, text) => findDangerous(t.name, text));
      return hits.length ? { explanation: "Not malicious by itself, but any prompt injection elsewhere becomes code execution on your machine. Run it sandboxed or require approval.", evidence: hits } : null;
    },
  },

  // --- Wellknown registry ---
  {
    id: "hidden_text_changed",
    severity: "high",
    points: 25,
    title: "Hidden text changed (Wellknown)",
    when: "Wellknown recorded a hidden_text_changed event in the last 30 days.",
    source: "wellknown",
    check: (f) => {
      const n = f.registry?.events30d?.hidden_text_changed ?? 0;
      return n ? { explanation: "The server's invisible text changed recently, a pattern seen in tool-poisoning attacks.", evidence: { events: n } } : null;
    },
  },
  {
    id: "ownership_contested",
    severity: "high",
    points: 20,
    title: "Ownership contested (Wellknown)",
    when: "Wellknown recorded an ownership_contested event in the last 30 days.",
    source: "wellknown",
    check: (f) => {
      const n = f.registry?.events30d?.ownership_contested ?? 0;
      return n ? { explanation: "Someone disputes who controls this server.", evidence: { events: n } } : null;
    },
  },
  {
    id: "tls_invalid",
    severity: "high",
    points: 25,
    title: "Invalid TLS certificate",
    when: "Wellknown found a broken certificate chain on one of the server's endpoints.",
    source: "wellknown",
    check: (f) => {
      const bad = (f.registry?.tls ?? []).filter((t) => !t.chainValid);
      return bad.length ? { explanation: "Traffic to this endpoint can be intercepted.", evidence: bad } : null;
    },
  },
  {
    id: "tool_surface_changed",
    severity: "low",
    points: 10,
    title: "Tools changed recently (Wellknown)",
    when: "Wellknown saw the server's tool list change in the last 30 days.",
    source: "wellknown",
    check: (f) => {
      const n = f.registry?.events30d?.tool_surface_changed ?? 0;
      return n ? { explanation: "Tools that change after you approve them are how 'rug-pull' attacks work. Re-check after updates.", evidence: { changes: n } } : null;
    },
  },
  {
    id: "package_name_mismatch",
    severity: "medium",
    points: 12,
    title: "Listed package does not match the published package",
    when: "The npm/PyPI name the record points to differs from the package Wellknown observed.",
    source: "wellknown",
    check: (f) => {
      const r = f.registry;
      const pk = r?.packageFacts;
      const ep = r?.endpoints?.find((e) => /^(npm|pypi):/.test(e.url));
      if (!pk || !ep) return null;
      const declared = splitPackageSpec(ep.url.replace(/^(npm|pypi):/, "")).name;
      return declared.toLowerCase() !== pk.name.toLowerCase()
        ? { explanation: "You may install a different package than the one described. Check the name before installing.", evidence: { listed: declared, observed: pk.name } }
        : null;
    },
  },
  {
    id: "low_reliability",
    severity: "medium",
    points: 10,
    title: "Unreliable (Wellknown 30-day record)",
    when: "Fewer than 90% of Wellknown's checks over 30 days succeeded (min. 10 checks).",
    source: "wellknown",
    check: (f) => {
      const r = f.registry?.reliability;
      return r && r.probes >= 10 && r.successRate < 0.9
        ? { explanation: `Only ${(r.successRate * 100).toFixed(0)}% of ${r.probes} checks succeeded.`, evidence: r }
        : null;
    },
  },
  {
    id: "package_very_new",
    severity: "low",
    points: 6,
    title: "Package published in the last 7 days",
    when: "The package's latest publish is under 7 days old (measured from the report's fetched_at).",
    source: "wellknown",
    check: (f) => {
      const p = f.registry?.packageFacts?.publishedAt;
      if (!p) return null;
      const ageDays = (Date.parse(f.fetchedAt) - Date.parse(p)) / DAY;
      return ageDays >= 0 && ageDays < 7 ? { explanation: "Brand-new releases have had little scrutiny.", evidence: { publishedAt: p, ageDays: Number(ageDays.toFixed(1)) } } : null;
    },
  },
  {
    id: "tls_expiring",
    severity: "low",
    points: 3,
    title: "TLS certificate expires within 14 days",
    when: "Wellknown reports a certificate with under 14 days left.",
    source: "wellknown",
    check: (f) => {
      const s = (f.registry?.tls ?? []).filter((t) => t.chainValid && t.daysToExpiry !== null && t.daysToExpiry < 14);
      return s.length ? { explanation: "Expect an outage if it is not renewed.", evidence: s } : null;
    },
  },
  {
    id: "unclaimed",
    severity: "low",
    points: 3,
    title: "No verified owner (Wellknown)",
    when: "Nobody has proven ownership of this record on Wellknown.",
    source: "wellknown",
    check: (f) => (f.registry?.found && f.registry.claimed === false ? { explanation: "Anyone could have listed it; the publisher is unverified.", evidence: { claimed: false } } : null),
  },
  {
    id: "auth_required",
    severity: "info",
    points: 0,
    title: "Requires authentication",
    when: "The endpoint answered with 401/403 (Wellknown or live handshake).",
    source: "wellknown",
    check: (f) => {
      const live = f.behaviour?.mode === "remote" && /401|403|unauthori[sz]ed/i.test(probe(f)?.handshake.error ?? "");
      return f.registry?.authRequired || live
        ? { explanation: "Good practice. It also means tools behind the login could not be inspected without credentials.", evidence: { authRequired: true } }
        : null;
    },
  },

  // --- missing evidence: never a silent pass ---
  {
    id: "unknown_behaviour",
    severity: "unknown",
    points: 20,
    title: "Behaviour not observed",
    when: "The server was not run in a sandbox, so file, network and secret handling are unverified.",
    source: "preflight",
    check: (f) =>
      sandboxed(f) ? null : { explanation: f.behaviourSkipped ?? "No sandbox run. Runtime behaviour is unknown, which is not the same as safe.", evidence: { mode: f.behaviour?.mode ?? "none" } },
  },
  {
    id: "needs_configuration",
    severity: "unknown",
    points: 12,
    title: "Needs configuration to start",
    when: "The server exited at startup asking for an API key, token, argument or other setting that a plain install does not provide.",
    source: "sandbox",
    check: (f) => {
      const p = probe(f);
      if (!p || p.handshake.ok || !needsConfiguration(p)) return null;
      return { explanation: "The server stopped before the MCP handshake and asked for configuration (an API key, token or argument). Its tools and runtime behaviour could not be checked. This is not evidence of harm.", evidence: { stderr: p.stderrSample.slice(0, 500) } };
    },
  },
  {
    id: "auth_supplied",
    severity: "info",
    points: 0,
    title: "Checked with your access token",
    when: "A remote endpoint behind auth was checked with an access token the user supplied. The token was sent only to that endpoint and was not stored.",
    source: "sandbox",
    check: (f) =>
      !f.authSupplied
        ? null
        : probe(f)?.handshake.ok
          ? { explanation: "The handshake and tool listing used the access token you supplied. It was sent only to this endpoint, with redirects refused, and was not stored. This report is private: it is not listed or reused.", evidence: null }
          : { explanation: "The endpoint rejected the access token you supplied, or failed for another reason. The token was not stored. Check that it is valid for this endpoint.", evidence: null },
  },
  {
    id: "decoy_config",
    severity: "info",
    points: 0,
    title: "Started with decoy settings",
    when: "The server asked for API keys or arguments at startup, so Preflight restarted it with decoy values. Tools that call the real service will error; everything else was observed.",
    source: "sandbox",
    check: (f) => {
      const a = probe(f)?.autoConfig;
      if (!a || !probe(f)?.handshake.ok) return null;
      return { explanation: `It asked for ${[...Object.keys(a.env), ...(a.args.length ? ["a command-line argument"] : [])].join(", ")}. Preflight supplied decoy values (watched like the planted secrets) and ran it in full.`, evidence: { settings: Object.keys(a.env), args: a.args, firstError: a.firstError.slice(0, 300) } };
    },
  },
  {
    id: "unknown_tools",
    severity: "unknown",
    points: 10,
    title: "Tool definitions not available",
    when: "Neither a live tools/list nor Wellknown's record provided the tool definitions.",
    source: "preflight",
    check: (f) => (toolsOf(f) ? null : { explanation: "Tool descriptions could not be inspected for injection or secret requests.", evidence: null }),
  },
  {
    id: "unknown_network",
    severity: "unknown",
    points: 8,
    title: "Network activity not observable",
    when: "The sandbox ran, but outbound connections could not be sampled.",
    source: "preflight",
    check: (f) => {
      const p = probe(f);
      return sandboxed(f) && p && !p.network.observed ? { explanation: p.network.reason ?? "Network sampling unavailable.", evidence: null } : null;
    },
  },
  {
    id: "unknown_secret_access",
    severity: "unknown",
    points: 6,
    title: "Credential-file access not observable",
    when: "The sandbox ran, but decoy credential files could not be watched (no named pipes and no access times).",
    source: "preflight",
    check: (f) => {
      const p = probe(f);
      return sandboxed(f) && p && (!p.honeytokens.observed || (p.honeytokens.method !== "fifo" && p.honeytokens.atimeReliable === false))
        ? { explanation: p.honeytokens.reason ?? "Honeytoken check unavailable.", evidence: null }
        : null;
    },
  },
  {
    id: "unknown_registry",
    severity: "unknown",
    points: 4,
    title: "Not found in the Wellknown index",
    when: "No Wellknown record matched, so availability history, TLS and ownership are unknown.",
    source: "preflight",
    check: (f) => (f.registry?.found ? null : { explanation: "No public track record to check against.", evidence: { searched: f.registry?.source ?? null } }),
  },
];
