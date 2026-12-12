// Small fetch wrapper: timeout, 60 s cache for GETs, and errors that say which upstream failed.

export class UpstreamError extends Error {
  constructor(
    public service: string,
    public status: number | null,
    message: string,
    public body?: unknown,
  ) {
    super(`${service}: ${message}`);
  }
}

const cache = new Map<string, { at: number; value: unknown }>();
const TTL_MS = 60_000;

export async function fetchJSON<T>(
  service: string,
  url: string,
  init: RequestInit & { timeoutMs?: number; useCache?: boolean } = {},
): Promise<T> {
  const useCache = init.useCache ?? (!init.method || init.method === "GET");
  if (useCache) {
    const hit = cache.get(url);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value as T;
  }
  const { timeoutMs = 15_000, useCache: _u, ...reqInit } = init;
  const isGet = !reqInit.method || reqInit.method === "GET";
  let res: Response | undefined;
  for (let attempt = 0; !res; attempt++) {
    try {
      res = await fetch(url, { ...reqInit, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      const err = e as Error;
      // One retry for idempotent reads; writes are never retried here.
      if (isGet && attempt === 0) continue;
      const cause = (err as Error & { cause?: { code?: string; message?: string } }).cause;
      const detail = cause ? ` (${cause.code ?? cause.message})` : "";
      throw new UpstreamError(service, null, err.name === "TimeoutError" ? `timed out after ${timeoutMs} ms` : `${err.message}${detail}`);
    }
  }
  const text = await res.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {}
  if (!res.ok) {
    const b = body as { error?: { message?: string } | string; message?: string } | null;
    const msg = (typeof b?.error === "object" ? b.error?.message : undefined) ?? b?.message ?? (typeof b?.error === "string" ? b.error : undefined) ?? res.statusText;
    throw new UpstreamError(service, res.status, `HTTP ${res.status}: ${msg}`, body);
  }
  if (useCache) cache.set(url, { at: Date.now(), value: body });
  return body as T;
}

export function clearCache() {
  cache.clear();
}
