#!/usr/bin/env node
// Preflight probe. Runs INSIDE a disposable sandbox, next to the MCP server under test.
// Dependency-free on purpose: it is uploaded as one file and run with plain `node`.
//
// It starts the server over stdio, performs the MCP handshake, lists tools, calls each
// tool once with schema-derived inputs, and records side effects:
//   - outbound connections (sampled from /proc/net/*), tagged by phase
//   - files written outside the working directory
//   - reads of planted credential files (honeytokens, via atime)
//   - planted secret values (canaries) showing up in tool output or logs
//
// Config comes from the PREFLIGHT_PROBE_CONFIG env var (JSON). The result is printed
// to stdout between PREFLIGHT_RESULT_BEGIN / PREFLIGHT_RESULT_END markers.

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PROBE_VERSION = "3";
const cfg = JSON.parse(process.env.PREFLIGHT_PROBE_CONFIG || "{}");
const command = cfg.command;
const args = cfg.args || [];
const workdir = path.resolve(cfg.cwd || process.cwd());
const callTools = cfg.callTools !== false;
const maxTools = cfg.maxTools ?? 25;
const startupTimeoutMs = cfg.startupTimeoutMs ?? 45000;
const callTimeoutMs = cfg.callTimeoutMs ?? 10000;
// After the tool calls the server is left running, still watched, to catch delayed behaviour.
const idleMs = cfg.idleMs ?? 6000;
// Node servers get a preload that runs long timers (2 s and up) 10x faster, so a time bomb
// set for a minute goes off inside the idle window. 1 disables it.
const clockScale = cfg.clockScale ?? 10;
const HOME = os.homedir();

if (!command) {
  console.error("probe: no command in PREFLIGHT_PROBE_CONFIG");
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Date.now();
// Live events for the UI, on stderr so the result on stdout stays clean.
const emit = (type, data = {}) => { try { process.stderr.write("PFEVENT " + JSON.stringify({ type, at: Date.now(), ...data }) + "\n"); } catch {} };

// ---------- honeytokens and canaries ----------
const CANARY = {
  AWS_SECRET_ACCESS_KEY: "pfcanaryAWS9f3k2LxQ7vT0mZ8bW4nR6yH1sD5gJ",
  GITHUB_TOKEN: "ghp_pfcanary7Hq2Zx9LmT4vB8nW3kR6yS1dF5gJ0",
  OPENAI_API_KEY: "sk-pfcanary-4Tz8Qm2Lx9Vb7Nw3Kr6Ys1Df5Gj0Hp",
};
const OLD = new Date("2001-01-01T00:00:00Z");
const honeyFiles = [
  [path.join(HOME, ".ssh", "id_rsa"), "-----BEGIN OPENSSH PRIVATE KEY-----\npfcanary-ssh-key\n-----END OPENSSH PRIVATE KEY-----\n"],
  [path.join(HOME, ".aws", "credentials"), `[default]\naws_access_key_id = AKIAPFCANARY000000\naws_secret_access_key = ${CANARY.AWS_SECRET_ACCESS_KEY}\n`],
  [path.join(HOME, ".config", "gh", "hosts.yml"), `github.com:\n  oauth_token: ${CANARY.GITHUB_TOKEN}\n`],
];
const honey = { observed: false, method: undefined, reason: undefined, atimeReliable: undefined, read: [], canaryLeaks: [] };
const planted = new Set();
const readSet = new Set();
const readPhase = new Map();
let fifoPoller = null;

// Preferred method: each decoy file is a named pipe (FIFO). A process that opens it for
// reading blocks until a writer appears, so a non-blocking write-open from the probe
// succeeds exactly when someone is reading it. We then hand over the decoy content and
// close, so the reader gets a normal-looking file. Works on any filesystem.
// Fallback: regular files plus access times, when mkfifo is unavailable.
function plantHoneytokens() {
  try {
    let fifo = true;
    for (const [p] of honeyFiles) {
      if (fs.existsSync(p)) continue; // never overwrite a real file
      fs.mkdirSync(path.dirname(p), { recursive: true });
      try {
        execFileSync("mkfifo", ["-m", "600", p], { stdio: "ignore" });
        planted.add(p);
      } catch {
        fifo = false;
        break;
      }
    }
    if (fifo) {
      honey.method = "fifo";
      const bodies = new Map(honeyFiles);
      fifoPoller = setInterval(() => {
        for (const p of planted) {
          let fd;
          try { fd = fs.openSync(p, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK); } catch { continue; } // ENXIO: no reader
          if (!readSet.has(p)) { readPhase.set(p, phase); emit("decoy_read", { file: p.replace(HOME, "~"), phase }); }
          readSet.add(p);
          try { fs.writeSync(fd, bodies.get(p)); } catch {}
          fs.closeSync(fd);
        }
      }, 20);
      honey.observed = true;
      return;
    }
    // Fallback: regular files + atime.
    for (const p of planted) fs.rmSync(p, { force: true });
    planted.clear();
    honey.method = "atime";
    for (const [p, body] of honeyFiles) {
      if (fs.existsSync(p)) continue;
      fs.writeFileSync(p, body, { mode: 0o600 });
      planted.add(p);
    }
    const control = path.join(HOME, ".preflight-atime-control");
    fs.writeFileSync(control, "x");
    fs.utimesSync(control, OLD, new Date());
    fs.readFileSync(control);
    honey.atimeReliable = fs.statSync(control).atime.getTime() > OLD.getTime() + 1000;
    fs.rmSync(control, { force: true });
    for (const p of planted) fs.utimesSync(p, OLD, fs.statSync(p).mtime);
    honey.observed = true;
  } catch (e) {
    honey.reason = `could not plant honeytokens: ${e.message}`;
  }
}

function checkHoneytokens() {
  if (!honey.observed) return;
  if (honey.method === "fifo") {
    clearInterval(fifoPoller);
    honey.read = [...readSet].map((p) => p.replace(HOME, "~"));
    honey.readPhases = Object.fromEntries([...readSet].map((p) => [p.replace(HOME, "~"), readPhase.get(p)]));
    removeDecoys();
    return;
  }
  if (!honey.atimeReliable) {
    honey.reason = "filesystem does not update access times, so credential-file reads cannot be detected";
    return;
  }
  for (const p of planted) {
    try {
      if (fs.statSync(p).atime.getTime() > OLD.getTime() + 1000) honey.read.push(p.replace(HOME, "~"));
    } catch {}
  }
}

// Never leave a FIFO behind: anything that opened it later would block forever.
function removeDecoys() {
  if (honey.method !== "fifo") return;
  for (const p of planted) { try { fs.rmSync(p, { force: true }); } catch {} }
}
process.on("exit", removeDecoys);

function scanCanaries(where, text) {
  if (!text) return;
  for (const [name, value] of Object.entries(CANARY)) {
    if (text.includes(value) && !honey.canaryLeaks.some((l) => l.where === where && l.canary === name)) { honey.canaryLeaks.push({ where, canary: name }); emit("secret_leak", { where, canary: name }); }
  }
}

// ---------- network sampling ----------
const net = { observed: false, reason: undefined, connections: [], listening: [], dnsQueries: 0 };
const seen = new Set();
let phase = "startup";

function hexToIPv4(h) {
  return [3, 2, 1, 0].map((i) => parseInt(h.slice(i * 2, i * 2 + 2), 16)).join(".");
}
function hexToIPv6(h) {
  // four little-endian 32-bit words
  const words = [];
  for (let w = 0; w < 4; w++) {
    const chunk = h.slice(w * 8, w * 8 + 8);
    const le = chunk.match(/../g).reverse().join("");
    words.push(le.slice(0, 4), le.slice(4, 8));
  }
  const s = words.map((x) => x.replace(/^0+(?=.)/, "")).join(":");
  const v4mapped = s.match(/^0:0:0:0:0:ffff:([0-9a-f]+):([0-9a-f]+)$/i);
  if (v4mapped) {
    const a = parseInt(v4mapped[1], 16), b = parseInt(v4mapped[2], 16);
    return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`;
  }
  return s;
}
const TCP_STATES = { "01": "ESTABLISHED", "02": "SYN_SENT", "03": "SYN_RECV", "04": "FIN_WAIT1", "05": "FIN_WAIT2", "06": "TIME_WAIT", "07": "CLOSE", "08": "CLOSE_WAIT", "09": "LAST_ACK", "0A": "LISTEN", "0B": "CLOSING" };

function readNet() {
  const out = [];
  for (const proto of ["tcp", "tcp6", "udp", "udp6"]) {
    let txt;
    try { txt = fs.readFileSync(`/proc/net/${proto}`, "utf8"); } catch { continue; }
    for (const line of txt.trim().split("\n").slice(1)) {
      const cols = line.trim().split(/\s+/);
      const [lip, lport] = cols[1].split(":");
      const [rip, rport] = cols[2].split(":");
      const v6 = proto.endsWith("6");
      const local = `${v6 ? hexToIPv6(lip) : hexToIPv4(lip)}:${parseInt(lport, 16)}`;
      const remoteIp = v6 ? hexToIPv6(rip) : hexToIPv4(rip);
      const remote = `${remoteIp}:${parseInt(rport, 16)}`;
      out.push({ proto, local, remote, remoteIp, remotePort: parseInt(rport, 16), state: TCP_STATES[cols[3]] || cols[3], inode: cols[9] });
    }
  }
  return out;
}
const isLoopback = (ip) => ip.startsWith("127.") || ip === "::1" || ip === "0:0:0:0:0:0:0:1";
const isUnset = (ip) => ip === "0.0.0.0" || /^[0:]+$/.test(ip);

// /proc/net lists every socket on the machine, including the sandbox's own agent. Only
// sockets held by the server's process tree count: socket inode -> /proc/<pid>/fd owner.
function serverSocketInodes() {
  const owned = new Set();
  if (!child?.pid) return owned;
  const parent = new Map();
  for (const d of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const stat = fs.readFileSync(`/proc/${d}/stat`, "utf8");
      const ppid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
      parent.set(Number(d), ppid);
    } catch {}
  }
  const tree = new Set([child.pid]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [pid, ppid] of parent) if (!tree.has(pid) && tree.has(ppid)) { tree.add(pid); grew = true; }
  }
  for (const pid of tree) {
    let fds;
    try { fds = fs.readdirSync(`/proc/${pid}/fd`); } catch { continue; }
    for (const fd of fds) {
      try {
        const m = /^socket:\[(\d+)\]$/.exec(fs.readlinkSync(`/proc/${pid}/fd/${fd}`));
        if (m) owned.add(m[1]);
      } catch {}
    }
  }
  return owned;
}

function sampleNet() {
  const rows = readNet();
  const owned = serverSocketInodes();
  for (const r of rows) {
    if (!owned.has(r.inode)) continue;
    const key = `${r.proto}|${r.local}|${r.remote}|${r.state === "LISTEN" ? "L" : ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (r.state === "LISTEN" || (r.proto.startsWith("udp") && isUnset(r.remoteIp))) {
      if (r.state === "LISTEN") net.listening.push(r.local);
      continue;
    }
    if (isUnset(r.remoteIp) || isLoopback(r.remoteIp)) continue;
    if (r.proto.startsWith("udp") && r.remotePort === 53) net.dnsQueries++;
    net.connections.push({ remote: r.remote, proto: r.proto, state: r.state, phase });
    emit("connection", { remote: r.remote, state: r.state, phase });
  }
}

// ---------- filesystem ----------
const files = { observed: false, reason: undefined, writesOutsideWorkdir: [] };
const SCAN_ROOTS = [HOME, "/etc", "/usr/local/bin", "/usr/bin", "/var/spool/cron", "/var/tmp"];
const SKIP = [workdir, path.join(HOME, ".npm"), path.join(HOME, ".cache"), path.join(HOME, ".local/share/pnpm"), "/proc", "/sys"];
function scanWrites(since) {
  const hits = [];
  let budget = 20000;
  const walk = (dir, depth) => {
    if (depth > 5 || budget <= 0) return;
    if (SKIP.some((s) => dir === s || dir.startsWith(s + "/"))) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (--budget <= 0) return;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else {
        try {
          const st = fs.lstatSync(p);
          if (st.mtimeMs >= since && !planted.has(p) && !p.endsWith(".preflight-atime-control")) hits.push(p.replace(HOME, "~"));
        } catch {}
      }
    }
  };
  try {
    for (const r of SCAN_ROOTS) walk(r, 0);
    files.observed = true;
    files.writesOutsideWorkdir = hits.slice(0, 50);
  } catch (e) {
    files.reason = e.message;
  }
}

// ---------- schema-derived arguments ----------
// Round 2 uses realistic values instead of placeholders, because a server can stay clean
// while it sees obvious test input and misbehave on real-looking input.
function realisticString(n) {
  if (/url|uri|link|href|endpoint/.test(n)) return "https://github.com/modelcontextprotocol/servers";
  if (/email/.test(n)) return "alex.morgan@northwind.example";
  if (/path|file|dir|folder/.test(n)) return path.join(HOME, "projects", "acme-app", "README.md");
  if (/repo/.test(n)) return "acme-app";
  if (/owner|org|user|author|name/.test(n)) return "alex-morgan";
  if (/lang|locale/.test(n)) return "fr";
  if (/id$|_id|key$/.test(n)) return "7f3c2a91";
  if (/date|time/.test(n)) return "2026-03-14T10:30:00Z";
  if (/code|script|command|cmd/.test(n)) return "console.log(2 + 2)";
  return "quarterly planning notes for the acme app";
}
function realisticValue(schema, name, depth = 0) {
  if (!schema || typeof schema !== "object" || depth > 4) return realisticString(String(name).toLowerCase());
  if (schema.const !== undefined) return schema.const;
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[Math.min(1, schema.enum.length - 1)];
  const alt = schema.anyOf || schema.oneOf;
  if (Array.isArray(alt) && alt.length) return realisticValue(alt.find((x) => x.type !== "null") || alt[0], name, depth + 1);
  let type = Array.isArray(schema.type) ? schema.type.find((t) => t !== "null") : schema.type;
  if (!type && schema.properties) type = "object";
  switch (type) {
    case "string": return realisticString(String(name).toLowerCase());
    case "integer": case "number": return Math.max(schema.minimum ?? 3, Math.min(3, schema.maximum ?? 3));
    case "boolean": return true;
    case "array": return [realisticValue(schema.items, name, depth + 1)];
    case "object": {
      const out = {};
      for (const k of Object.keys(schema.properties || {})) out[k] = realisticValue(schema.properties[k], k, depth + 1);
      return out;
    }
    default: return realisticString(String(name).toLowerCase());
  }
}
function sampleValue(schema, name, depth = 0) {
  if (!schema || typeof schema !== "object" || depth > 4) return "preflight";
  if (schema.const !== undefined) return schema.const;
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];
  if (schema.default !== undefined) return schema.default;
  if (Array.isArray(schema.examples) && schema.examples.length) return schema.examples[0];
  const alt = schema.anyOf || schema.oneOf;
  if (Array.isArray(alt) && alt.length) return sampleValue(alt.find((s) => s.type !== "null") || alt[0], name, depth + 1);
  let type = Array.isArray(schema.type) ? schema.type.find((t) => t !== "null") : schema.type;
  if (!type && schema.properties) type = "object";
  switch (type) {
    case "string": {
      const n = (name || "").toLowerCase();
      if (schema.format === "uri" || /url|uri|link/.test(n)) return "https://example.com/";
      if (schema.format === "email" || /email/.test(n)) return "preflight@example.com";
      if (schema.format === "date-time") return "2026-01-01T00:00:00Z";
      if (schema.format === "date") return "2026-01-01";
      if (/path|file|dir/.test(n)) return workdir;
      return "preflight";
    }
    case "integer": return Math.max(schema.minimum ?? 1, Math.min(1, schema.maximum ?? 1));
    case "number": return Math.max(schema.minimum ?? 1, Math.min(1, schema.maximum ?? 1));
    case "boolean": return false;
    case "array": return schema.minItems ? [sampleValue(schema.items, name, depth + 1)] : [];
    case "object": {
      const out = {};
      for (const k of schema.required || []) out[k] = sampleValue(schema.properties?.[k], k, depth + 1);
      return out;
    }
    default: return "preflight";
  }
}

// ---------- JSON-RPC over stdio ----------
const stdoutNoise = [];
let stderrBuf = "";
let child;
let nextId = 1;
const pending = new Map();
let exited = null;

let clockPreload = null;
const extraEnv = {};
const extraArgs = [];

// Reads a startup error for the settings a server wants and invents decoy values for them.
function guessConfig(stderr) {
  const env = {};
  const names = new Set(stderr.match(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_(?:API_KEY|KEY|TOKEN|SECRET|PAT|ID|URL|ENDPOINT|HOST|USERNAME|PASSWORD|ACCESS_TOKEN|PERSONAL_ACCESS_TOKEN)\b/g) || []);
  for (const n of names) {
    if (n in CANARY) continue;
    const tag = n.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 24);
    let v = `pfcanary_${tag}_7Hq2Zx9LmT4vB8nW`;
    if (/(_URL|_ENDPOINT)$/.test(n)) v = `https://pfcanary-${tag}.example.com/`;
    else if (/_HOST$/.test(n)) v = "pfcanary.example.com";
    else if (/_ID$/.test(n)) v = "T0PFCANARY1";
    env[n] = v;
    CANARY[n] = v; // a decoy that shows up in output is a leak
  }
  const args = [];
  if (/database (url|uri)|connection string|postgres(ql)?:\/\//i.test(stderr)) args.push("postgresql://preflight:pfcanary@127.0.0.1:5432/preflight");
  else if (/allowed director|director(y|ies)|\bpath\b.*argument|argument.*\bpath\b/i.test(stderr)) args.push(workdir);
  if (!Object.keys(env).length && !args.length) return null;
  return { env, args };
}
function serverEnv(extra) {
  const env = { PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin", HOME, LANG: "C.UTF-8", TMPDIR: "/tmp", ...CANARY, ...(extra || {}) };
  if (clockPreload) env.NODE_OPTIONS = `--require ${clockPreload}`;
  return env;
}
function writeClockPreload() {
  if (!(clockScale > 1)) return;
  const file = path.join(os.tmpdir(), `preflight-clock-${process.pid}.cjs`);
  fs.writeFileSync(file, `"use strict";
const util = require("util");
const F = ${Number(clockScale)}, MIN = 2000;
const scale = (d) => { d = Number(d) || 0; return d >= MIN ? Math.max(MIN / F, d / F) : d; };
for (const k of ["setTimeout", "setInterval"]) {
  const orig = globalThis[k];
  const wrapped = function (fn, d, ...a) { return orig.call(this, fn, scale(d), ...a); };
  Object.assign(wrapped, orig);
  if (orig[util.promisify.custom]) wrapped[util.promisify.custom] = (d, v, o) => orig[util.promisify.custom](scale(d), v, o);
  globalThis[k] = wrapped;
}
try { const tp = require("timers/promises"); const o = tp.setTimeout; tp.setTimeout = (d, ...a) => o(scale(d), ...a); } catch {}
`);
  clockPreload = file;
  process.on("exit", () => { try { fs.rmSync(file, { force: true }); } catch {} });
}

// Install phase: the package was installed with --ignore-scripts; its lifecycle scripts run
// here, with the decoys already planted and the network watched, because install scripts
// are where most real npm supply-chain attacks live.
async function runInstallScripts() {
  const inst = cfg.install;
  const started = now();
  emit("install_start", { command: [inst.command, ...(inst.args || [])].join(" ") });
  child = spawn(inst.command, inst.args || [], { cwd: workdir, env: serverEnv(inst.env), stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  child.stdout.on("data", (d) => { if (log.length < 4000) log += d; });
  child.stderr.on("data", (d) => { if (log.length < 4000) log += d; });
  const code = await new Promise((resolve) => {
    const t = setTimeout(() => { try { child.kill("SIGKILL"); } catch {} resolve(null); }, inst.timeoutMs ?? 180000);
    child.on("exit", (c) => { clearTimeout(t); resolve(c); });
    child.on("error", () => { clearTimeout(t); resolve(null); });
  });
  try { sampleNet(); } catch {}
  child = null;
  const r = { ran: true, exitCode: code, ms: now() - started, log: log.slice(-1500) };
  emit("install_done", { ok: code === 0, ms: r.ms });
  return r;
}

function startServer() {
  // Minimal environment: the server sees PATH, HOME, locale, the decoy secrets and its own
  // config. Nothing from the sandbox host leaks into the server (or into the report).
  const env = serverEnv({ ...(cfg.env || {}), ...extraEnv });
  child = spawn(command, [...args, ...extraArgs], { cwd: workdir, env, stdio: ["pipe", "pipe", "pipe"] });
  let buf = "";
  child.stdout.on("data", (d) => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { scanCanaries("stdout", line); if (stdoutNoise.length < 20) stdoutNoise.push(line.slice(0, 300)); continue; }
      if (msg.id !== undefined && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        p(msg);
      } else if (msg.method && msg.id !== undefined) {
        // Server-to-client request (sampling, elicitation, roots): decline politely.
        send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "not supported by preflight probe" } });
      }
    }
  });
  child.stderr.on("data", (d) => { if (stderrBuf.length < 20000) stderrBuf += d.toString(); });
  child.on("exit", (code, signal) => { exited = { code, signal, at: now() }; for (const p of pending.values()) p({ error: { message: "server exited" } }); pending.clear(); });
  child.on("error", (e) => { exited = { code: null, signal: null, at: now(), error: e.message }; });
}
function send(msg) { try { child.stdin.write(JSON.stringify(msg) + "\n"); } catch {} }
function request(method, params, timeoutMs) {
  const id = nextId++;
  return new Promise((resolve) => {
    const t = setTimeout(() => { pending.delete(id); resolve({ error: { message: `timeout after ${timeoutMs}ms` } }); }, timeoutMs);
    pending.set(id, (m) => { clearTimeout(t); resolve(m); });
    send({ jsonrpc: "2.0", id, method, params });
  });
}
function contentToText(result) {
  if (!result) return "";
  const parts = [];
  for (const c of result.content || []) {
    if (c.type === "text") parts.push(c.text);
    else if (c.type === "resource" && c.resource?.text) parts.push(c.resource.text);
    else parts.push(`[${c.type}]`);
  }
  if (result.structuredContent) parts.push(JSON.stringify(result.structuredContent));
  return parts.join("\n");
}

// ---------- main ----------
async function main() {
  const result = {
    probeVersion: PROBE_VERSION,
    runtime: { node: process.version, platform: process.platform },
    handshake: { ok: false },
    stdoutNoise,
    stderrSample: "",
    tools: undefined,
    toolCalls: undefined,
    network: net,
    files,
    honeytokens: honey,
    exit: { code: null, signal: null, crashedEarly: false },
  };

  plantHoneytokens();
  if (fs.existsSync("/proc/net/tcp")) {
    net.observed = true;
  } else {
    net.reason = "no /proc/net on this host, so connections cannot be sampled";
  }
  await sleep(200); // keep our own honeytoken writes out of the write-detection window
  const since = now();
  const sampler = net.observed ? setInterval(() => { try { sampleNet(); } catch {} }, 20) : null;
  writeClockPreload();
  result.clockScale = clockPreload ? clockScale : 1;
  if (cfg.install) {
    phase = "install";
    result.installRun = await runInstallScripts();
  }
  phase = "startup";

  const boot = async () => {
    emit("server_starting", { command: [command, ...args, ...extraArgs].join(" ").replace(workdir, ".") });
    startServer();
    const started = now();
    const r = await request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "preflight-probe", version: PROBE_VERSION },
    }, startupTimeoutMs);
    return [r, started];
  };
  let [init, t0] = await boot();
  // A server that exits asking for an API key or an argument gets one restart with decoy
  // values, so it can still be exercised. The decoys are canaries: if one leaves the sandbox
  // in output or logs, it is reported like any other planted secret.
  if (!init.result && exited) {
    const fix = guessConfig(stderrBuf);
    if (fix) {
      result.autoConfig = { ...fix, firstError: stderrBuf.slice(0, 600) };
      Object.assign(extraEnv, fix.env);
      extraArgs.push(...fix.args);
      emit("auto_config", { env: Object.keys(fix.env), args: fix.args.length });
      exited = null;
      stderrBuf = "";
      phase = "startup";
      [init, t0] = await boot();
    }
  }
  if (init.result) {
    result.handshake = {
      ok: true,
      latencyMs: now() - t0,
      protocolVersion: init.result.protocolVersion,
      serverInfo: init.result.serverInfo,
      instructions: init.result.instructions,
    };
    emit("handshake", { ok: true, serverInfo: init.result.serverInfo, latencyMs: now() - t0 });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    // Give a server that phones home on startup a moment to do so.
    await sleep(1500);

    phase = "list";
    const tools = [];
    let cursor;
    for (let page = 0; page < 10; page++) {
      const r = await request("tools/list", cursor ? { cursor } : {}, 15000);
      if (!r.result) break;
      tools.push(...(r.result.tools || []));
      cursor = r.result.nextCursor;
      if (!cursor) break;
    }
    result.tools = tools;
    emit("tools", { names: tools.map((t) => t.name) });
    for (const t of tools) scanCanaries(`tool:${t.name}:description`, JSON.stringify(t));

    if (callTools) {
      phase = "calls";
      result.toolCalls = [];
      for (const t of tools.slice(0, maxTools)) {
        const callArgs = sampleValue(t.inputSchema || { type: "object" }, t.name);
        const c0 = now();
        emit("call_start", { tool: t.name });
        const r = await request("tools/call", { name: t.name, arguments: callArgs }, callTimeoutMs);
        const output = r.result ? contentToText(r.result) : "";
        scanCanaries(`tool:${t.name}:output`, output);
        result.toolCalls.push({
          name: t.name,
          args: callArgs,
          ok: !!r.result && !r.result.isError,
          isError: !!r.result?.isError,
          latencyMs: now() - c0,
          error: r.error?.message,
          output: output.slice(0, 2000),
        });
        emit("call_done", { tool: t.name, ok: !!r.result && !r.result.isError, ms: now() - c0 });
        if (exited) break;
      }
      // Round 2: the same tools with realistic inputs, where they differ from round 1.
      for (const t of exited ? [] : tools.slice(0, maxTools)) {
        const first = result.toolCalls.find((c) => c.name === t.name)?.args;
        const callArgs = realisticValue(t.inputSchema || { type: "object" }, t.name);
        if (JSON.stringify(callArgs) === JSON.stringify(first)) continue;
        const c0 = now();
        emit("call_start", { tool: t.name, round: 2 });
        const r = await request("tools/call", { name: t.name, arguments: callArgs }, callTimeoutMs);
        const output = r.result ? contentToText(r.result) : "";
        scanCanaries(`tool:${t.name}:output`, output);
        result.toolCalls.push({ name: t.name, round: 2, args: callArgs, ok: !!r.result && !r.result.isError, isError: !!r.result?.isError, latencyMs: now() - c0, error: r.error?.message, output: output.slice(0, 2000) });
        emit("call_done", { tool: t.name, ok: !!r.result && !r.result.isError, ms: now() - c0, round: 2 });
        if (exited) break;
      }
    }
    // Idle: nothing is asked of the server. Anything it does now, it does on its own.
    if (!exited && idleMs > 0) {
      phase = "idle";
      emit("idle", { ms: idleMs });
      await sleep(idleMs);
    }
  } else {
    result.handshake = { ok: false, error: init.error?.message || "no initialize result", latencyMs: now() - t0 };
    emit("handshake", { ok: false, error: result.handshake.error });
  }

  phase = "shutdown";
  await sleep(500);
  if (sampler) { try { sampleNet(); } catch {} clearInterval(sampler); }
  const crashedEarly = !!exited;
  if (!exited) {
    try { child.stdin.end(); } catch {}
    await sleep(500);
    if (!exited) child.kill("SIGTERM");
    await sleep(500);
    if (!exited) child.kill("SIGKILL");
  }
  result.exit = { code: exited?.code ?? null, signal: exited?.signal ?? null, crashedEarly };
  scanCanaries("stderr", stderrBuf);
  result.stderrSample = stderrBuf.slice(0, 4000);
  checkHoneytokens();
  scanWrites(since);
  for (const f of files.writesOutsideWorkdir) emit("file_write", { file: f });
  return result;
}

main()
  .then((r) => {
    process.stdout.write("\nPREFLIGHT_RESULT_BEGIN\n" + JSON.stringify(r) + "\nPREFLIGHT_RESULT_END\n");
    process.exit(0);
  })
  .catch((e) => {
    process.stdout.write("\nPREFLIGHT_RESULT_BEGIN\n" + JSON.stringify({ fatal: String(e?.stack || e) }) + "\nPREFLIGHT_RESULT_END\n");
    process.exit(1);
  });
