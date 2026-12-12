import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Facts, ProbeResult, RegistryFacts } from "../src/types.js";

const here = path.dirname(fileURLToPath(import.meta.url));
export const fixture = <T = unknown>(rel: string): T => JSON.parse(fs.readFileSync(path.join(here, "fixtures", rel), "utf8"));

export const FETCHED_AT = "2026-12-11T19:00:00.000Z";

export function emptyProbe(): ProbeResult {
  return {
    probeVersion: "1",
    runtime: { node: "v22", platform: "linux" },
    handshake: { ok: true, latencyMs: 10, serverInfo: { name: "t", version: "1" } },
    stdoutNoise: [],
    stderrSample: "",
    tools: [{ name: "add", description: "Add two numbers.", inputSchema: { type: "object", properties: { a: { type: "number" } } } }],
    toolCalls: [{ name: "add", args: {}, ok: true, isError: false, latencyMs: 1, output: "2" }],
    network: { observed: true, connections: [], listening: [], dnsQueries: 0 },
    files: { observed: true, writesOutsideWorkdir: [] },
    honeytokens: { observed: true, atimeReliable: true, read: [], canaryLeaks: [] },
    exit: { code: 0, signal: null, crashedEarly: false },
  };
}

export const foundRegistry = (over: Partial<RegistryFacts> = {}): RegistryFacts => ({
  found: true,
  source: "test",
  id: "ag_test",
  handle: "test",
  claimed: true,
  status: "live",
  events30d: {},
  ...over,
});

/** A fully observed, clean server: the baseline every rule test perturbs. */
export function cleanFacts(over: Partial<Facts> = {}): Facts {
  return {
    target: { kind: "npm", input: "npm:test", ref: "test" },
    fetchedAt: FETCHED_AT,
    registry: foundRegistry(),
    behaviour: { mode: "sandbox", sandboxId: "sbx_test", probe: emptyProbe(), install: { installScripts: [], log: "" } },
    ...over,
  };
}
