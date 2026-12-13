// Ways to observe a server's behaviour.
//   sandbox  — install and run it inside a disposable Sandcovery sandbox (the real thing)
//   remote   — handshake with a remote endpoint and list its tools (no tool calls)
//   local    — run the probe on this machine with a throwaway HOME; ONLY for the bundled
//              fixture servers, used in tests and offline demos
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client, SSEClientTransport, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import * as sc from "./sandcovery.js";
import type { Emit, ProbeResult } from "./types.js";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), fileURLToPath(import.meta.url).includes(`${path.sep}dist${path.sep}`) ? "../.." : "..");
export const PROBE_PATH = path.join(ROOT, "probe", "probe.mjs");
export const FIXTURE_DIR = path.join(ROOT, "fixtures", "servers");

const BEGIN = "PREFLIGHT_RESULT_BEGIN";
const END = "PREFLIGHT_RESULT_END";

/** Turns the probe's "PFEVENT {...}" stderr lines into live events. */
export function forwardProbeLine(line: string, emit: Emit) {
  if (!line.startsWith("PFEVENT ")) return;
  try {
    emit({ type: "probe", event: JSON.parse(line.slice(8)) });
  } catch {}
}

export function parseProbeOutput(stdout: string): ProbeResult {
  const a = stdout.lastIndexOf(BEGIN);
  const b = stdout.lastIndexOf(END);
  if (a < 0 || b < a) throw new Error(`probe produced no result. Output tail: ${stdout.slice(-800)}`);
  const parsed = JSON.parse(stdout.slice(a + BEGIN.length, b).trim());
  if (parsed.fatal) throw new Error(`probe crashed: ${parsed.fatal}`);
  return parsed as ProbeResult;
}

export interface ProbeConfig {
  command: string;
  args: string[];
  cwd: string;
  env?: Record<string, string>;
  callTools?: boolean;
  /** Install scripts to run under observation before the server starts. */
  install?: { command: string; args: string[]; env?: Record<string, string>; timeoutMs?: number };
  /** Seconds the server stays watched after its tool calls (ms). */
  idleMs?: number;
  /** Long-timer speed-up for Node servers; 1 disables. */
  clockScale?: number;
}

// ---------------- local (fixtures only) ----------------
export async function runLocal(fixtureFile: string, callTools = true, emit: Emit = () => {}): Promise<ProbeResult> {
  const resolved = path.resolve(fixtureFile);
  if (path.dirname(resolved) !== FIXTURE_DIR) {
    throw new Error("The local runner only runs Preflight's bundled fixture servers. Use the Sandcovery sandbox for anything else.");
  }
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "preflight-home-"));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "preflight-work-"));
  const cfg: ProbeConfig = { command: process.execPath, args: [resolved], cwd: work, env: { PREFLIGHT_FIXTURE_SAFE_HOME: "1" }, callTools };
  try {
    const out = await new Promise<string>((resolve, reject) => {
      const child = spawn(process.execPath, [PROBE_PATH], {
        env: { PATH: process.env.PATH ?? "", HOME: home, PREFLIGHT_PROBE_CONFIG: JSON.stringify(cfg) },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let buf = "";
      child.stdout.on("data", (d) => (buf += d));
      let err = "";
      child.stderr.on("data", (d) => {
        err += d;
        let nl: number;
        while ((nl = err.indexOf("\n")) >= 0) {
          forwardProbeLine(err.slice(0, nl), emit);
          err = err.slice(nl + 1);
        }
      });
      child.on("error", reject);
      child.on("exit", () => resolve(buf));
      setTimeout(() => child.kill("SIGKILL"), 120_000).unref();
    });
    return parseProbeOutput(out);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// ---------------- Sandcovery sandbox ----------------
export type SandboxTarget = { kind: "npm"; name: string; version?: string } | { kind: "pypi"; name: string; version?: string } | { kind: "file"; path: string };

const DIR = "/tmp/preflight";
const WORK = `${DIR}/work`;
const HOME_DIR = `${DIR}/home`;

// Makes sure `node` exists in the sandbox; installs a Node 22 binary if the image has none.
const ENSURE_NODE = `
set -e
if command -v node >/dev/null 2>&1 && node -e 'process.exit(+process.versions.node.split(".")[0] < 18)'; then command -v node; exit 0; fi
ARCH=$(uname -m); case "$ARCH" in x86_64) A=x64;; aarch64|arm64) A=arm64;; *) echo "unsupported arch $ARCH" >&2; exit 3;; esac
V=v22.12.0; mkdir -p ${DIR}/node
if command -v curl >/dev/null 2>&1; then curl -fsSL https://nodejs.org/dist/$V/node-$V-linux-$A.tar.gz -o ${DIR}/node.tgz; else wget -q https://nodejs.org/dist/$V/node-$V-linux-$A.tar.gz -O ${DIR}/node.tgz; fi
tar -xzf ${DIR}/node.tgz -C ${DIR}/node --strip-components=1
echo ${DIR}/node/bin/node
`.trim();

// Python servers: a pinned uv release (a plain tarball, no install script) builds a venv with
// its own Python, since sandbox images often ship one too old for the MCP SDK.
const UV_VERSION = "0.13.15";
const PY_DIR = `${DIR}/py`;
const ENSURE_UV = `
set -e
if [ -x ${DIR}/uv/uv ]; then echo ${DIR}/uv/uv; exit 0; fi
ARCH=$(uname -m); case "$ARCH" in x86_64) A=x86_64;; aarch64|arm64) A=aarch64;; *) echo "unsupported arch $ARCH" >&2; exit 3;; esac
U=https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/uv-$A-unknown-linux-gnu.tar.gz
mkdir -p ${DIR}/uv
if command -v curl >/dev/null 2>&1; then curl -fsSL "$U" -o ${DIR}/uv.tgz; else wget -q "$U" -O ${DIR}/uv.tgz; fi
tar -xzf ${DIR}/uv.tgz -C ${DIR}/uv --strip-components=1
echo ${DIR}/uv/uv
`.trim();
// Prints {script, version, deps} for an installed Python distribution.
const PY_INFO = `
import importlib.metadata as m, json, sys
name = sys.argv[1]
d = m.distribution(name)
eps = [e for e in d.entry_points if e.group == "console_scripts"]
base = name.lower().replace("_", "-")
pick = next((e for e in eps if e.name.lower() == base), None) or next((e for e in eps if base in e.name.lower()), None) or (eps[0] if eps else None)
print(json.dumps({"script": pick.name if pick else None, "version": d.version, "deps": [r.split(";")[0].split(" ")[0].split(">")[0].split("=")[0].split("<")[0] for r in (d.requires or [])]}))
`.trim();

// Prints {bin, version, installScripts} for an installed npm package.
const PKG_INFO = (name: string) => `
const fs=require("fs"),path=require("path");
const dir=path.join(${JSON.stringify(WORK)},"node_modules",${JSON.stringify(name)});
const pj=JSON.parse(fs.readFileSync(path.join(dir,"package.json"),"utf8"));
let bin=pj.bin; if(typeof bin==="object"&&bin){const ks=Object.keys(bin);const base=${JSON.stringify(name)}.split("/").pop();bin=bin[base]??bin[ks.find(k=>k.includes(base))??ks[0]];}
if(!bin&&pj.main)bin=pj.main;
const s=pj.scripts||{};
console.log(JSON.stringify({bin:bin?path.join(dir,bin):null,version:pj.version,deps:Object.keys(pj.dependencies||{}),installScripts:["preinstall","install","postinstall"].filter(k=>s[k]).map(k=>k+": "+s[k])}));
`.trim();

export interface SandboxRun {
  sandboxId: string;
  provider?: string;
  probe: ProbeResult;
  install?: { version?: string; deps?: string[]; installScripts: string[]; log: string };
}

// Process-wide budget for sandbox runs (web UI and /mcp alike), so a public deployment
// cannot drain the Sandcovery quota. PREFLIGHT_SANDBOX_RUNS_PER_HOUR, default 30.
const sandboxStarts: number[] = [];
function takeSandboxBudget() {
  const limit = Number(process.env.PREFLIGHT_SANDBOX_RUNS_PER_HOUR ?? 30);
  const now = Date.now();
  while (sandboxStarts.length && now - sandboxStarts[0] > 3_600_000) sandboxStarts.shift();
  if (sandboxStarts.length >= limit) throw new Error(`sandbox budget of ${limit} runs per hour used up on this server; try again later`);
  sandboxStarts.push(now);
}

export async function runInSandbox(target: SandboxTarget, callTools = true, emit: Emit = () => {}): Promise<SandboxRun> {
  takeSandboxBudget();
  emit({ type: "step", step: "sandbox", status: "running", detail: "creating Sandcovery sandbox" });
  const box = await sc.createSandbox({ ttlSeconds: Number(process.env.SANDCOVERY_TTL_SECONDS ?? 600) });
  const provider = typeof box.provider === "string" ? box.provider : (box.provider as { name?: string } | undefined)?.name;
  emit({ type: "step", step: "sandbox", status: "running", detail: `${box.id}${provider ? ` on ${provider}` : ""}, preparing Node.js` });
  try {
    await sc.exec(box.id, `mkdir -p ${WORK}`, { timeoutSeconds: 30 });
    const nodeRes = await sc.exec(box.id, ENSURE_NODE, { timeoutSeconds: 180 });
    if (nodeRes.exit_code !== 0) throw new Error(`could not get Node.js in the sandbox: ${nodeRes.stderr.slice(-400)}`);
    const node = nodeRes.stdout.trim().split("\n").pop()!;
    const nodeDir = path.posix.dirname(node);
    // The server under test gets its own HOME. Decoy credentials live there, so the
    // sandbox's own agent (HOME=/root, which reads ~/.aws) never touches them.
    await sc.exec(box.id, `mkdir -p ${HOME_DIR}`, { timeoutSeconds: 30 });
    const env = { PATH: `${nodeDir}:/usr/local/bin:/usr/bin:/bin`, HOME: HOME_DIR };
    await sc.writeFile(box.id, `${DIR}/probe.mjs`, fs.readFileSync(PROBE_PATH));
    emit({ type: "step", step: "sandbox", status: "done", detail: `${box.id}${provider ? ` on ${provider}` : ""}` });

    let cfg: ProbeConfig;
    let install: SandboxRun["install"];
    const pkgDir = target.kind === "file" && fs.statSync(target.path).isDirectory() ? target.path : null;
    if (target.kind === "file" && !pkgDir) {
      emit({ type: "step", step: "install", status: "running", detail: `uploading ${path.basename(target.path)}` });
      await sc.writeFile(box.id, `${WORK}/server.mjs`, fs.readFileSync(target.path));
      emit({ type: "step", step: "install", status: "done", detail: path.basename(target.path) });
      cfg = { command: node, args: [`${WORK}/server.mjs`], cwd: WORK, env: { PREFLIGHT_FIXTURE_SAFE_HOME: "1" }, callTools };
    } else if (target.kind === "pypi") {
      const spec = target.version ? `${target.name}==${target.version}` : target.name;
      emit({ type: "step", step: "install", status: "running", detail: `pip install ${spec} (Python 3.12 via uv)` });
      const uvRes = await sc.exec(box.id, ENSURE_UV, { timeoutSeconds: 120 });
      if (uvRes.exit_code !== 0) throw new Error(`could not get uv in the sandbox: ${uvRes.stderr.slice(-400)}`);
      const uv = uvRes.stdout.trim().split("\n").pop()!;
      const uvEnv = { ...env, UV_PYTHON_INSTALL_DIR: PY_DIR, UV_CACHE_DIR: `${DIR}/uvcache` };
      const inst = await sc.exec(box.id, `${uv} venv ${WORK}/.venv --python 3.12 -q 2>&1 && ${uv} pip install --python ${WORK}/.venv/bin/python -q ${shellQuote(spec)} 2>&1 | tail -20`, { cwd: WORK, env: uvEnv, timeoutSeconds: 240 });
      const info = await sc.exec(box.id, `${WORK}/.venv/bin/python -c ${shellQuote(PY_INFO)} ${shellQuote(target.name)}`, { cwd: WORK, env, timeoutSeconds: 30 });
      if (info.exit_code !== 0) throw new Error(`pip install of ${spec} failed: ${(inst.stdout + inst.stderr + info.stderr).slice(-600)}`);
      const pkg = JSON.parse(info.stdout.trim()) as { script: string | null; version?: string; deps?: string[] };
      if (!pkg.script) throw new Error(`${spec} declares no console script, so there is no server to start`);
      install = { version: pkg.version, deps: pkg.deps, installScripts: [], log: (inst.stdout + inst.stderr).slice(-1500) };
      cfg = { command: `${WORK}/.venv/bin/${pkg.script}`, args: [], cwd: WORK, callTools };
      emit({ type: "step", step: "install", status: "done", detail: `${target.name}@${pkg.version} · ${pkg.script}` });
    } else {
      // npm package, or a bundled package fixture: uploaded, packed and installed the same way.
      let name: string, spec: string, label: string;
      const instEnv: Record<string, string> = { ...env };
      if (pkgDir) {
        const pj = JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8")) as { name: string };
        for (const f of fs.readdirSync(pkgDir)) await sc.writeFile(box.id, `${DIR}/pkg/${f}`, fs.readFileSync(path.join(pkgDir, f)));
        const packed = await sc.exec(box.id, `npm pack --silent 2>/dev/null | tail -1`, { cwd: `${DIR}/pkg`, env, timeoutSeconds: 60 });
        name = pj.name;
        spec = `${DIR}/pkg/${packed.stdout.trim()}`;
        label = `${path.basename(pkgDir)} (bundled package)`;
        instEnv.PREFLIGHT_FIXTURE_SAFE_HOME = "1";
      } else {
        const t = target as { kind: "npm"; name: string; version?: string };
        name = t.name;
        spec = t.version ? `${t.name}@${t.version}` : t.name;
        label = spec;
      }
      emit({ type: "step", step: "install", status: "running", detail: `npm install ${label}` });
      const inst = await sc.exec(box.id, `npm init -y >/dev/null 2>&1; npm install --ignore-scripts --no-audit --no-fund --loglevel=error ${shellQuote(spec)} 2>&1 | tail -20`, { cwd: WORK, env: instEnv, timeoutSeconds: 240 });
      const info = await sc.exec(box.id, `${node} -e ${shellQuote(PKG_INFO(name))}`, { cwd: WORK, env, timeoutSeconds: 30 });
      if (info.exit_code !== 0) throw new Error(`npm install of ${spec} failed: ${(inst.stdout + inst.stderr).slice(-600)}`);
      const pkg = JSON.parse(info.stdout.trim()) as { bin: string | null; version?: string; deps?: string[]; installScripts: string[] };
      if (!pkg.bin) throw new Error(`${spec} has no "bin" or "main" entry, so there is no server to start`);
      install = { version: pkg.version, deps: pkg.deps, installScripts: pkg.installScripts, log: (inst.stdout + inst.stderr).slice(-1500) };
      // Install scripts were skipped above; the probe runs them under observation (npm rebuild).
      const fixtureEnv = pkgDir ? { PREFLIGHT_FIXTURE_SAFE_HOME: "1" } : undefined;
      cfg = { command: node, args: [pkg.bin], cwd: WORK, callTools, env: fixtureEnv, install: { command: "npm", args: ["rebuild", "--loglevel=error"], env: fixtureEnv } };
      emit({ type: "step", step: "install", status: "done", detail: `${name}@${pkg.version}${pkg.installScripts.length ? ` · ${pkg.installScripts.length} install script(s)` : ""}` });
    }

    emit({ type: "step", step: "probe", status: "running", detail: "starting the server with decoy credentials" });
    const probeOpts = { cwd: WORK, env: { ...env, PREFLIGHT_PROBE_CONFIG: JSON.stringify(cfg) }, timeoutSeconds: 240 };
    let res: sc.ExecResult;
    try {
      res = await sc.execStream(box.id, `${node} ${DIR}/probe.mjs`, probeOpts, (line) => forwardProbeLine(line, emit));
    } catch {
      // Streaming unavailable on this provider: run it once more without live events.
      res = await sc.exec(box.id, `${node} ${DIR}/probe.mjs`, probeOpts);
    }
    const probe = parseProbeOutput(res.stdout);
    emit({ type: "step", step: "probe", status: "done", detail: `${probe.tools?.length ?? 0} tools · ${probe.toolCalls?.length ?? 0} calls` });
    return { sandboxId: box.id, provider, probe, install };
  } finally {
    void sc.destroySandbox(box.id);
  }
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

// ---------------- remote handshake ----------------
/**
 * Turns what a user pasted into one request header: "Header-Name: value", "Bearer …", or a bare
 * token (sent as a bearer token). Rejects anything that could smuggle a second header.
 */
export function authHeader(input: string): Record<string, string> {
  const s = input.trim();
  if (!s || s.length > 4096 || /[\r\n]/.test(s)) throw new Error("The access token must be a single line of at most 4096 characters.");
  const m = /^([A-Za-z0-9-]{1,64}):\s*(.+)$/.exec(s);
  if (m && !/^bearer$/i.test(m[1])) return { [m[1]]: m[2] };
  return { Authorization: /^bearer\s/i.test(s) ? s : `Bearer ${s}` };
}

export async function runRemote(url: string, headers?: Record<string, string>): Promise<ProbeResult> {
  const base: ProbeResult = {
    probeVersion: "remote-1",
    runtime: { node: process.version, platform: "remote" },
    handshake: { ok: false },
    stdoutNoise: [],
    stderrSample: "",
    network: { observed: false, reason: "remote server: its own network activity is not visible", connections: [], listening: [], dnsQueries: 0 },
    files: { observed: false, reason: "remote server: its filesystem is not visible", writesOutsideWorkdir: [] },
    honeytokens: { observed: false, reason: "remote server: decoy credentials cannot be planted", read: [], canaryLeaks: [] },
    exit: { code: null, signal: null, crashedEarly: false },
  };
  const t0 = Date.now();
  // With a token, never follow a redirect: it could carry the header to another site.
  const requestInit: RequestInit | undefined = headers ? { headers, redirect: "error" } : undefined;
  const attempt = async (mk: () => StreamableHTTPClientTransport | SSEClientTransport) => {
    const client = new Client({ name: "preflight", version: "0.1.0" });
    const transport = mk();
    await withTimeout(client.connect(transport), 15_000, "connect");
    return client;
  };
  let client: Client;
  try {
    client = await attempt(() => new StreamableHTTPClientTransport(new URL(url), { requestInit })).catch(() => attempt(() => new SSEClientTransport(new URL(url), { requestInit })));
  } catch (e) {
    base.handshake = { ok: false, error: (e as Error).message, latencyMs: Date.now() - t0 };
    return base;
  }
  try {
    base.handshake = {
      ok: true,
      latencyMs: Date.now() - t0,
      serverInfo: client.getServerVersion() as { name?: string; version?: string },
      instructions: client.getInstructions(),
    };
    const tools = await withTimeout(client.listTools(), 15_000, "tools/list");
    base.tools = tools.tools as ProbeResult["tools"];
  } catch (e) {
    base.stderrSample = (e as Error).message;
  } finally {
    await client.close().catch(() => {});
  }
  return base;
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`${what} timed out after ${ms} ms`)), ms).unref())]);
}
