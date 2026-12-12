// Web UI backend, mounted next to /mcp by `index.ts --http`.
//
//   GET  /                      single-page UI (web/index.html), also /r/<id>
//   GET  /assets/*              web/ static files
//   POST /api/check {target}    start a check -> {id} (or a cached report id)
//   GET  /api/jobs/:id/events   live progress, server-sent events, ends with "report"
//   GET  /api/reports           recent reports (gallery)
//   GET  /api/reports/:id       one report (compact JSON + markdown)
//   GET  /api/discover?q=       Wellknown search
//   GET  /badge/<target>.svg    README badge for the latest report of a target
//
// Public-facing safety: one sandbox run at a time (small queue), per-IP hourly limit,
// identical targets served from cache for an hour.
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { parseTarget, runPreflight } from "./preflight.js";
import { renderMarkdown } from "./render.js";
import { ROOT } from "./runners.js";
import { compactReport } from "./server.js";
import type { Report, RunEvent } from "./types.js";
import { search } from "./wellknown.js";

const WEB_DIR = path.join(ROOT, "web");
const DATA_DIR = process.env.PREFLIGHT_DATA_DIR ?? path.join(ROOT, "data", "reports");
const SEED_DIR = path.join(ROOT, "data", "seed");
const CACHE_MS = 60 * 60 * 1000;
const PER_IP_PER_HOUR = Number(process.env.PREFLIGHT_RUNS_PER_HOUR ?? 6);
const MAX_QUEUE = 4;

interface Stored {
  id: string;
  target: string;
  createdAt: string;
  report: ReturnType<typeof compactReport>;
  markdown: string;
  seed?: boolean;
}
interface Job {
  id: string;
  target: string;
  events: RunEvent[];
  listeners: Set<ServerResponse>;
  status: "queued" | "running" | "done" | "failed";
  reportId?: string;
  error?: string;
}

const reports = new Map<string, Stored>();
const jobs = new Map<string, Job>();
const queue: Job[] = [];
let running = false;
const ipRuns = new Map<string, number[]>();

// ---------- storage ----------
function loadReports() {
  for (const dir of [SEED_DIR, DATA_DIR]) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
      try {
        const s = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as Stored;
        reports.set(s.id, { ...s, seed: dir === SEED_DIR });
      } catch {}
    }
  }
}
loadReports();

function saveReport(target: string, r: Report): Stored {
  const id = createHash("sha256").update(`${target}|${r.fetched_at}`).digest("base64url").slice(0, 10);
  const stored: Stored = { id, target, createdAt: r.fetched_at, report: compactReport(r), markdown: renderMarkdown(r) };
  reports.set(id, stored);
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(path.join(DATA_DIR, `${id}.json`), JSON.stringify(stored));
  } catch {}
  return stored;
}

function latestFor(target: string): Stored | undefined {
  let best: Stored | undefined;
  for (const s of reports.values()) if (s.target === target && (!best || s.createdAt > best.createdAt)) best = s;
  return best;
}

// ---------- jobs ----------
function broadcast(job: Job, event: string, data: unknown) {
  const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of job.listeners) res.write(line);
}

async function pump() {
  if (running) return;
  const job = queue.shift();
  if (!job) return;
  running = true;
  job.status = "running";
  broadcast(job, "status", { status: "running" });
  try {
    const report = await runPreflight(job.target, {
      onEvent: (ev) => {
        job.events.push(ev);
        broadcast(job, "progress", ev);
      },
    });
    const stored = saveReport(job.target, report);
    job.reportId = stored.id;
    job.status = "done";
    broadcast(job, "report", { id: stored.id });
  } catch (e) {
    job.status = "failed";
    job.error = (e as Error).message;
    broadcast(job, "failed", { error: job.error });
  } finally {
    for (const res of job.listeners) res.end();
    job.listeners.clear();
    running = false;
    setTimeout(() => jobs.delete(job.id), 30 * 60 * 1000).unref();
    void pump();
  }
  for (const q of queue) broadcast(q, "status", { status: "queued", position: queue.indexOf(q) + 1 });
}

function clientIp(req: IncomingMessage): string {
  const fwd = req.headers["x-forwarded-for"];
  return (typeof fwd === "string" ? fwd.split(",")[0].trim() : undefined) ?? req.socket.remoteAddress ?? "?";
}

// ---------- helpers ----------
function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }).end(JSON.stringify(body));
}
async function readBody(req: IncomingMessage, max = 4096): Promise<string> {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > max) throw new Error("body too large");
  }
  return body;
}
const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };
function serveFile(res: ServerResponse, file: string) {
  const resolved = path.resolve(WEB_DIR, file);
  if (!resolved.startsWith(WEB_DIR + path.sep) || !fs.existsSync(resolved)) return json(res, 404, { error: "not found" });
  res.writeHead(200, { "content-type": MIME[path.extname(resolved)] ?? "application/octet-stream", "cache-control": "no-cache" });
  fs.createReadStream(resolved).pipe(res);
}

const BADGE_COLORS: Record<string, [string, string]> = {
  safe_to_connect: ["safe", "#2ea043"],
  use_with_limits: ["use with limits", "#d29922"],
  avoid: ["avoid", "#da3633"],
};
function badge(label: string, value: string, color: string): string {
  const w = (s: string) => Math.round(s.length * 6.6 + 12);
  const lw = w(label);
  const vw = w(value);
  const esc = (s: string) => s.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${lw + vw}" height="20" role="img" aria-label="${esc(label)}: ${esc(value)}"><title>${esc(label)}: ${esc(value)}</title><rect width="${lw}" height="20" fill="#24292f"/><rect x="${lw}" width="${vw}" height="20" fill="${color}"/><g fill="#fff" font-family="Verdana,DejaVu Sans,sans-serif" font-size="11" text-anchor="middle"><text x="${lw / 2}" y="14">${esc(label)}</text><text x="${lw + vw / 2}" y="14">${esc(value)}</text></g></svg>`;
}

// ---------- router ----------
export async function handleWeb(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://x");
  const p = url.pathname;

  if (req.method === "GET" && (p === "/" || p.startsWith("/r/"))) {
    serveFile(res, "index.html");
    return true;
  }
  if (req.method === "GET" && p.startsWith("/assets/")) {
    serveFile(res, p.slice("/assets/".length));
    return true;
  }

  if (req.method === "GET" && p === "/api/reports") {
    const list = [...reports.values()]
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      .filter((s, i, all) => all.findIndex((x) => x.target === s.target) === i) // latest per target
      .slice(0, 30)
      .map((s) => ({ id: s.id, target: s.target, createdAt: s.createdAt, verdict: s.report.verdict, score: s.report.score, summary: s.report.summary, flags: s.report.flags.filter((f) => f.severity === "critical" || f.severity === "high").map((f) => f.title) }));
    json(res, 200, { reports: list });
    return true;
  }
  const m = /^\/api\/reports\/([\w-]{4,40})$/.exec(p);
  if (req.method === "GET" && m) {
    const s = reports.get(m[1]);
    s ? json(res, 200, s) : json(res, 404, { error: "no such report" });
    return true;
  }

  if (req.method === "GET" && p === "/api/discover") {
    const q = (url.searchParams.get("q") ?? "").trim().slice(0, 200);
    if (q.length < 2) return json(res, 400, { error: "query too short" }), true;
    try {
      const r = await search(q, { protocol: "mcp", limit: 10 });
      json(res, 200, {
        results: r.results.map((x) => ({ handle: x.handle, name: x.name, summary: x.summary, status: x.status, endpoint: x.primaryEndpointUrl, claimed: !!x.claimVerified, downloads: x.packageFacts?.weeklyDownloads ?? null })),
      });
    } catch (e) {
      json(res, 502, { error: (e as Error).message });
    }
    return true;
  }

  if (req.method === "POST" && p === "/api/check") {
    let target: string;
    try {
      target = String(JSON.parse(await readBody(req)).target ?? "").trim();
      parseTarget(target);
    } catch (e) {
      return json(res, 400, { error: (e as Error).message }), true;
    }
    const cached = latestFor(target);
    if (cached && Date.now() - Date.parse(cached.createdAt) < CACHE_MS && url.searchParams.get("fresh") !== "1") {
      return json(res, 200, { reportId: cached.id, cached: true }), true;
    }
    const existing = [...jobs.values()].find((j) => j.target === target && (j.status === "queued" || j.status === "running"));
    if (existing) return json(res, 202, { jobId: existing.id }), true;
    if (queue.length >= MAX_QUEUE) return json(res, 429, { error: "Preflight is busy. Try again in a minute, or open a report from the gallery." }), true;
    const ip = clientIp(req);
    const recent = (ipRuns.get(ip) ?? []).filter((t) => Date.now() - t < CACHE_MS);
    if (recent.length >= PER_IP_PER_HOUR) return json(res, 429, { error: `Limit of ${PER_IP_PER_HOUR} new checks per hour reached. Cached reports are still available.` }), true;
    ipRuns.set(ip, [...recent, Date.now()]);
    const job: Job = { id: randomUUID().slice(0, 8), target, events: [], listeners: new Set(), status: "queued" };
    jobs.set(job.id, job);
    queue.push(job);
    void pump();
    json(res, 202, { jobId: job.id, position: queue.indexOf(job) + 1 });
    return true;
  }

  const ev = /^\/api\/jobs\/([\w-]+)\/events$/.exec(p);
  if (req.method === "GET" && ev) {
    const job = jobs.get(ev[1]);
    if (!job) return json(res, 404, { error: "no such job" }), true;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", "x-accel-buffering": "no" });
    res.write(`event: status\ndata: ${JSON.stringify({ status: job.status, position: queue.indexOf(job) + 1, target: job.target })}\n\n`);
    for (const e of job.events) res.write(`event: progress\ndata: ${JSON.stringify(e)}\n\n`);
    if (job.status === "done") return res.end(`event: report\ndata: ${JSON.stringify({ id: job.reportId })}\n\n`), true;
    if (job.status === "failed") return res.end(`event: failed\ndata: ${JSON.stringify({ error: job.error })}\n\n`), true;
    job.listeners.add(res);
    const ping = setInterval(() => res.write(": ping\n\n"), 15_000);
    req.on("close", () => {
      clearInterval(ping);
      job.listeners.delete(res);
    });
    return true;
  }

  const b = /^\/badge\/(.+)\.svg$/.exec(p);
  if (req.method === "GET" && b) {
    const target = decodeURIComponent(b[1]);
    const s = latestFor(target);
    const [value, color] = s ? BADGE_COLORS[s.report.verdict] : ["not checked", "#6e7781"];
    res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "max-age=300" }).end(badge("preflight", value, color));
    return true;
  }

  return false;
}
