// Report storage shared by the web UI and the MCP server: seeds (data/seed, committed)
// plus reports made at runtime (data/reports). Each stored report can keep the run's
// timed event log, which the UI replays.
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { renderMarkdown } from "./render.js";
import { ROOT } from "./runners.js";
import { compactReport } from "./server.js";
import type { Report, RunEvent } from "./types.js";

export const DATA_DIR = process.env.PREFLIGHT_DATA_DIR ?? path.join(ROOT, "data", "reports");
export const SEED_DIR = path.join(ROOT, "data", "seed");

/** A run event with its time in ms since the run started. */
export interface TimedEvent {
  t: number;
  ev: RunEvent;
}
export interface Stored {
  id: string;
  target: string;
  createdAt: string;
  durationMs?: number;
  report: ReturnType<typeof compactReport>;
  markdown: string;
  events?: TimedEvent[];
  seed?: boolean;
  /** Checked with a user's access token: reachable by its link only, never listed or reused. */
  private?: boolean;
}

const reports = new Map<string, Stored>();
let loaded = false;

function load() {
  if (loaded) return;
  loaded = true;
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

export function makeStored(target: string, r: Report, events?: TimedEvent[], durationMs?: number): Stored {
  const id = createHash("sha256").update(`${target}|${r.fetched_at}`).digest("base64url").slice(0, 10);
  return { id, target, createdAt: r.fetched_at, durationMs, report: compactReport(r), markdown: renderMarkdown(r), events };
}

export function saveReport(target: string, r: Report, events?: TimedEvent[], durationMs?: number, dir = DATA_DIR, priv = false): Stored {
  load();
  const base = makeStored(target, r, events, durationMs);
  // Private reports get an unguessable id: the link is the only way in.
  const stored: Stored = priv ? { ...base, id: randomBytes(12).toString("base64url"), private: true } : base;
  reports.set(stored.id, { ...stored, seed: dir === SEED_DIR });
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${stored.id}.json`), JSON.stringify(stored));
  } catch {}
  return stored;
}

export function getReport(id: string): Stored | undefined {
  load();
  return reports.get(id);
}

export function allReports(): Stored[] {
  load();
  return [...reports.values()].filter((s) => !s.private).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export function latestFor(target: string): Stored | undefined {
  load();
  let best: Stored | undefined;
  for (const s of reports.values()) if (!s.private && s.target === target && (!best || s.createdAt > best.createdAt)) best = s;
  return best;
}
