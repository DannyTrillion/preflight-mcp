// Orchestration: parse the target, gather Wellknown facts, observe behaviour, score.
import fs from "node:fs";
import path from "node:path";
import { UpstreamError } from "./http.js";
import { splitPackageSpec } from "./rules.js";
import { FIXTURE_DIR, authHeader, runInSandbox, runLocal, runRemote, type SandboxTarget } from "./runners.js";
import * as sc from "./sandcovery.js";
import { score } from "./score.js";
import type { Emit, Facts, Report, Target } from "./types.js";
import { findRecordId, loadRegistryFacts } from "./wellknown.js";

export type Backend = "auto" | "sandcovery" | "local" | "none";

export function parseTarget(input: string): Target {
  const s = input.trim();
  if (!s) throw new Error("target is empty");
  if (/^https?:\/\//i.test(s)) {
    new URL(s); // validates
    return { kind: "remote", input: s, ref: s };
  }
  if (s.startsWith("npm:")) {
    const { name, version } = splitPackageSpec(s.slice(4));
    if (!/^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/i.test(name)) throw new Error(`"${name}" is not a valid npm package name`);
    return { kind: "npm", input: s, ref: name, version };
  }
  if (s.startsWith("pypi:")) {
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]{0,99})(?:(?:==|@)([A-Za-z0-9.!+_-]{1,40}))?$/.exec(s.slice(5));
    if (!m) throw new Error(`"${s.slice(5)}" is not a valid PyPI package name`);
    return { kind: "pypi", input: s, ref: m[1], version: m[2] };
  }
  if (s.startsWith("fixture:")) {
    // A bundled package (installed with npm, scripts and all) or a single-file server.
    const pkgDir = path.join(FIXTURE_DIR, "..", "packages", s.slice(8));
    if (/^[a-z0-9-]{1,60}$/.test(s.slice(8)) && fs.existsSync(path.join(pkgDir, "package.json"))) return { kind: "file", input: s, ref: pkgDir };
    const file = path.join(FIXTURE_DIR, `${s.slice(8)}-server.mjs`);
    if (!fs.existsSync(file)) throw new Error(`no fixture named ${s.slice(8)} (try fixture:evil or fixture:clean)`);
    return { kind: "file", input: s, ref: file };
  }
  if (/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(s)) return { kind: "wellknown", input: s, ref: s };
  throw new Error(`Cannot read target "${s}". Use npm:<package>, pypi:<package>, https://<mcp endpoint>, a Wellknown handle or id (ag_…), or fixture:evil|clean.`);
}

export interface PreflightOptions {
  backend?: Backend;
  callTools?: boolean;
  log?: (m: string) => void;
  /** Structured live progress (web UI). */
  onEvent?: Emit;
  /** Override the clock, for reproducible tests. */
  now?: () => Date;
  /** Access token for a remote endpoint behind auth. Sent only to that endpoint, never stored. */
  authToken?: string;
}

export async function runPreflight(input: string, opts: PreflightOptions = {}): Promise<Report> {
  const log = opts.log ?? (() => {});
  const emit: Emit = (ev) => {
    opts.onEvent?.(ev);
    if (ev.type === "step" && ev.detail) log(`${ev.step}: ${ev.detail}`);
    if (ev.type === "probe") log(`  ${ev.event.type} ${JSON.stringify({ ...ev.event, type: undefined, at: undefined })}`);
  };
  const fetchedAt = (opts.now?.() ?? new Date()).toISOString();
  const target = parseTarget(input);
  const facts: Facts = { target, fetchedAt };
  const backend = opts.backend ?? "auto";
  const callTools = opts.callTools ?? true;

  // 1. Wellknown
  if (target.kind === "file") emit({ type: "step", step: "lookup", status: "skipped", detail: "bundled fixture, not listed" });
  if (target.kind !== "file") {
    try {
      emit({ type: "step", step: "lookup", status: "running", detail: "searching the Wellknown index" });
      const id = await findRecordId(target);
      facts.registry = id ? await loadRegistryFacts(id, fetchedAt) : { found: false, source: "https://wellknown.network/api/v1/search" };
      emit({ type: "step", step: "lookup", status: "done", detail: facts.registry.found ? `${facts.registry.handle} · ${facts.registry.status}` : "no Wellknown record" });
    } catch (e) {
      if (target.kind === "wellknown" && e instanceof UpstreamError && e.status === 404) throw new Error(`No Wellknown record named "${target.ref}".`);
      facts.registry = { found: false, source: `Wellknown lookup failed: ${(e as Error).message}` };
      emit({ type: "step", step: "lookup", status: "failed", detail: (e as Error).message });
    }
  }

  // 2. What to run: a Wellknown handle resolves to its npm package or remote endpoint.
  let runTarget: SandboxTarget | { kind: "remote"; url: string } | null = null;
  if (target.kind === "npm") runTarget = { kind: "npm", name: target.ref, version: target.version };
  else if (target.kind === "pypi") runTarget = { kind: "pypi", name: target.ref, version: target.version };
  else if (target.kind === "file") runTarget = { kind: "file", path: target.ref };
  else if (target.kind === "remote") runTarget = { kind: "remote", url: target.ref };
  else if (facts.registry?.found) {
    const eps = facts.registry.endpoints ?? [];
    const npm = eps.find((e) => e.url.startsWith("npm:"));
    const pypi = eps.find((e) => e.url.startsWith("pypi:"));
    const remote = eps.find((e) => /^https?:\/\//.test(e.url) && /mcp/.test(e.type));
    if (npm) runTarget = { kind: "npm", ...splitPackageSpec(npm.url.slice(4)) };
    else if (pypi) runTarget = { kind: "pypi", name: pypi.url.slice(5).split(/==|@/)[0], version: pypi.url.slice(5).split(/==|@/)[1] };
    else if (remote) runTarget = { kind: "remote", url: remote.url };
    else facts.behaviourSkipped = "The Wellknown record lists no npm package or MCP endpoint to run.";
  }

  if (opts.authToken && runTarget?.kind !== "remote") throw new Error("An access token only applies to remote https:// MCP endpoints. Packages are tested with decoy keys instead.");

  // 3. Behaviour
  if (runTarget && backend !== "none") {
    try {
      if (runTarget.kind === "remote") {
        emit({ type: "step", step: "handshake", status: "running", detail: runTarget.url });
        facts.behaviour = { mode: "remote", probe: await runRemote(runTarget.url, opts.authToken ? authHeader(opts.authToken) : undefined) };
        if (opts.authToken) facts.authSupplied = true;
        const hs = facts.behaviour.probe.handshake;
        emit({ type: "step", step: "handshake", status: hs.ok ? "done" : "failed", detail: hs.ok ? `${facts.behaviour.probe.tools?.length ?? 0} tools listed` : hs.error });
        facts.behaviourSkipped = "Remote servers run on someone else's machine; Preflight lists their tools but cannot observe files, network or secrets.";
      } else if (backend === "local" || (backend === "auto" && runTarget.kind === "file" && !sc.available())) {
        if (runTarget.kind !== "file") throw new Error("The local runner only runs bundled fixtures. Set SANDCOVERY_API_KEY to check real packages.");
        emit({ type: "step", step: "probe", status: "running", detail: "running bundled fixture locally (development mode)" });
        facts.behaviour = { mode: "local-dev", probe: await runLocal(runTarget.path, callTools, emit) };
        emit({ type: "step", step: "probe", status: "done" });
      } else if (sc.available()) {
        const run = await runInSandbox(runTarget, callTools, emit);
        facts.behaviour = { mode: "sandbox", sandboxId: run.sandboxId, provider: run.provider, probe: run.probe, install: run.install };
      } else {
        facts.behaviourSkipped = "SANDCOVERY_API_KEY is not set, so the server was not run in a sandbox.";
      }
    } catch (e) {
      facts.behaviourSkipped = `Sandbox run failed: ${(e as Error).message}`;
      emit({ type: "step", step: "probe", status: "failed", detail: (e as Error).message });
    }
  } else if (backend === "none") {
    facts.behaviourSkipped = "Behaviour check disabled for this run.";
  }

  emit({ type: "step", step: "score", status: "running" });
  const report = score(facts);
  emit({ type: "step", step: "score", status: "done", detail: `${report.verdict} · ${report.score}/100` });
  return report;
}
