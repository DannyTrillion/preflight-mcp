// Sandcovery REST client (https://www.sandcovery.com/docs). Plain fetch, so it runs on
// Node 20+ (their SDK needs 24.14). Only the calls Preflight uses.
import { randomUUID } from "node:crypto";
import { fetchJSON, UpstreamError } from "./http.js";

const BASE = process.env.SANDCOVERY_BASE_URL ?? "https://www.sandcovery.com/api/v1";

function key(): string {
  const k = process.env.SANDCOVERY_API_KEY;
  if (!k) throw new UpstreamError("Sandcovery", null, "SANDCOVERY_API_KEY is not set");
  return k;
}
const auth = () => ({ authorization: `Bearer ${key()}` });

export interface Sandbox {
  id: string;
  provider?: string;
  status?: string;
  [k: string]: unknown;
}
export interface ExecResult {
  exit_code: number;
  stdout: string;
  stderr: string;
  duration_ms: number;
}

export function available(): boolean {
  return !!process.env.SANDCOVERY_API_KEY;
}

export async function createSandbox(opts: { ttlSeconds?: number; slug?: string; image?: string } = {}): Promise<Sandbox> {
  const body: Record<string, unknown> = { ttl_seconds: opts.ttlSeconds ?? 600 };
  const slug = opts.slug ?? process.env.SANDCOVERY_SLUG;
  if (slug) body.slug = slug;
  if (opts.image ?? process.env.SANDCOVERY_IMAGE) body.image = opts.image ?? process.env.SANDCOVERY_IMAGE;
  return fetchJSON<Sandbox>("Sandcovery", `${BASE}/sandboxes`, {
    method: "POST",
    headers: { ...auth(), "content-type": "application/json", "idempotency-key": randomUUID() },
    body: JSON.stringify(body),
    timeoutMs: 120_000,
    useCache: false,
  });
}

export async function exec(
  id: string,
  command: string,
  opts: { cwd?: string; env?: Record<string, string>; timeoutSeconds?: number } = {},
): Promise<ExecResult> {
  return fetchJSON<ExecResult>("Sandcovery", `${BASE}/sandboxes/${id}/exec`, {
    method: "POST",
    headers: { ...auth(), "content-type": "application/json" },
    body: JSON.stringify({ command, cwd: opts.cwd, env: opts.env, timeout_seconds: opts.timeoutSeconds }),
    timeoutMs: ((opts.timeoutSeconds ?? 300) + 30) * 1000,
    useCache: false,
  });
}

export async function writeFile(id: string, path: string, content: string | Uint8Array): Promise<void> {
  const body = typeof content === "string" ? new TextEncoder().encode(content) : content;
  await fetchJSON<unknown>("Sandcovery", `${BASE}/sandboxes/${id}/files/content?path=${encodeURIComponent(path)}`, {
    method: "PUT",
    headers: { ...auth(), "content-type": "application/octet-stream" },
    body: new Blob([body as Uint8Array<ArrayBuffer>]),
    timeoutMs: 60_000,
    useCache: false,
  });
}

export async function destroySandbox(id: string): Promise<void> {
  await fetchJSON<unknown>("Sandcovery", `${BASE}/sandboxes/${id}`, { method: "DELETE", headers: auth(), timeoutMs: 30_000, useCache: false }).catch(() => {
    // TTL teardown is the backstop; Sandcovery destroys it at TTL even if this fails.
  });
}
