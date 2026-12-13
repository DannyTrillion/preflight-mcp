// Wellknown discovery API client (https://wellknown.network/docs/api).
// Reads work without a key (30 req/min); WELLKNOWN_API_KEY raises the limit.
import { fetchJSON } from "./http.js";
import { splitPackageSpec } from "./rules.js";
import type { RegistryFacts, Target, ToolDef } from "./types.js";

const BASE = process.env.WELLKNOWN_BASE_URL ?? "https://wellknown.network/api/v1";

function headers(): Record<string, string> {
  const h: Record<string, string> = { accept: "application/json" };
  if (process.env.WELLKNOWN_API_KEY) h.authorization = `Bearer ${process.env.WELLKNOWN_API_KEY}`;
  return h;
}
const get = <T>(path: string) => fetchJSON<T>("Wellknown", `${BASE}${path}`, { headers: headers(), timeoutMs: 25_000 });

export interface SearchHit {
  id: string;
  handle: string;
  name: string;
  kind: string;
  summary?: string;
  status: string;
  statusReason?: string;
  claimVerified?: boolean;
  primaryEndpointUrl: string | null;
  packageFacts: { name: string; registry: string; publishedAt?: string; latestVersion?: string; weeklyDownloads?: number } | null;
  score?: number;
}

export async function search(q: string, opts: { protocol?: string; kind?: string; limit?: number; status?: string } = {}) {
  const p = new URLSearchParams({ q, limit: String(opts.limit ?? 10) });
  if (opts.protocol) p.set("protocol", opts.protocol);
  if (opts.kind) p.set("kind", opts.kind);
  if (opts.status) p.set("status", opts.status);
  return get<{ total: number; results: SearchHit[] }>(`/search?${p}`);
}

/** Find the Wellknown record for a target. Returns null when nothing matches. */
export async function findRecordId(target: Target): Promise<string | null> {
  if (target.kind === "wellknown") return target.ref;
  if (target.kind === "npm") {
    const { name } = splitPackageSpec(target.ref);
    // No lookup-by-package endpoint exists, and full-text search ranks scoped names poorly,
    // so try a few queries and match on the exact endpoint.
    const match = (x: SearchHit) => {
      const ep = x.primaryEndpointUrl ?? "";
      return ep === `npm:${name}` || ep.startsWith(`npm:${name}@`) || x.packageFacts?.name === name;
    };
    for (const q of packageQueries(name)) {
      const r = await search(q, { protocol: "mcp", limit: 50 });
      const hit = r.results.find(match);
      if (hit) return hit.id;
    }
    return null;
  }
  if (target.kind === "pypi") {
    const name = target.ref.toLowerCase();
    const r = await search(name, { protocol: "mcp", limit: 50 });
    const hit = r.results.find((x) => {
      const ep = (x.primaryEndpointUrl ?? "").toLowerCase();
      return ep === `pypi:${name}` || ep.startsWith(`pypi:${name}@`) || ep.startsWith(`pypi:${name}==`);
    });
    return hit?.id ?? null;
  }
  if (target.kind === "remote") {
    const u = new URL(target.ref);
    const r = await search(u.hostname, { limit: 20 });
    const norm = (s: string) => s.replace(/\/+$/, "");
    const hit = r.results.find((x) => x.primaryEndpointUrl && norm(x.primaryEndpointUrl) === norm(target.ref));
    return hit?.id ?? null;
  }
  return null;
}

/** "@modelcontextprotocol/server-filesystem" -> ["@modelcontextprotocol/server-filesystem", "filesystem", "modelcontextprotocol filesystem"] */
export function packageQueries(name: string): string[] {
  const [scope, base] = name.startsWith("@") ? [name.slice(1).split("/")[0], name.split("/")[1]] : ["", name];
  const core = base.split(/[-_.]/).filter((w) => w && !/^(mcp|server|model|context|protocol)$/i.test(w)).join(" ");
  return [...new Set([name, core, scope && core ? `${scope} ${core}` : ""].filter(Boolean))];
}

interface RecordDoc {
  id: string;
  handle: string;
  kind: string;
  declared?: { name?: string; endpoints?: { url: string; type: string }[] };
  observed?: {
    status?: string;
    statusReason?: string;
    package?: RegistryFacts["packageFacts"] | null;
    reliability30d?: { basis?: string };
  };
  verification?: { claimed?: boolean };
}
interface StatusDoc {
  status: string;
  statusReason?: string;
  reliability?: { probes: number; successRate: number };
  endpoints?: { url: string; auth?: { authRequired?: boolean } | null; tls?: { chainValid: boolean; daysToExpiry: number | null; chainError: string | null } | null }[];
}
interface HistoryDoc {
  events: { kind: string; at: string }[];
}
interface ToolsDoc {
  current: { tools?: ToolDef[] } | ToolDef[] | null;
}

export async function loadRegistryFacts(id: string, fetchedAt: string): Promise<RegistryFacts> {
  const enc = encodeURIComponent(id);
  const record = await get<RecordDoc>(`/agents/${enc}`);
  const [status, history, tools] = await Promise.all([
    get<StatusDoc>(`/agents/${enc}/status`).catch(() => null),
    get<HistoryDoc>(`/agents/${enc}/history?limit=200`).catch(() => null),
    get<ToolsDoc>(`/agents/${enc}/tools`).catch(() => null),
  ]);
  const cutoff = Date.parse(fetchedAt) - 30 * 86_400_000;
  const events30d: Record<string, number> = {};
  for (const e of history?.events ?? []) {
    if (Date.parse(e.at) >= cutoff) events30d[e.kind] = (events30d[e.kind] ?? 0) + 1;
  }
  const cur = tools?.current;
  const toolList = Array.isArray(cur) ? cur : cur?.tools;
  return {
    found: true,
    source: `${BASE}/agents/${enc}`,
    id: record.id,
    handle: record.handle,
    name: record.declared?.name,
    kind: record.kind,
    status: status?.status ?? record.observed?.status,
    statusReason: status?.statusReason ?? record.observed?.statusReason,
    claimed: record.verification?.claimed ?? false,
    endpoints: record.declared?.endpoints?.map((e) => ({ url: e.url, type: e.type })),
    reliability: status?.reliability
      ? { successRate: status.reliability.successRate, probes: status.reliability.probes, basis: record.observed?.reliability30d?.basis }
      : undefined,
    tls: (status?.endpoints ?? []).filter((e) => e.tls).map((e) => ({ url: e.url, chainValid: e.tls!.chainValid, daysToExpiry: e.tls!.daysToExpiry, chainError: e.tls!.chainError })),
    authRequired: (status?.endpoints ?? []).some((e) => e.auth?.authRequired),
    events30d,
    packageFacts: record.observed?.package ?? undefined,
    tools: toolList?.length ? toolList : undefined,
  };
}
