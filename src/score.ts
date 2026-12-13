// Turns Facts into a Report using the table in rules.ts. Deterministic: no clock, no network.
import { RULES, RULES_VERSION } from "./rules.js";
import type { Facts, Flag, Level, Report, Severity, Verdict } from "./types.js";

export const NOTE =
  "Preflight is a risk signal from one automated run, not a guarantee. A clean result means nothing suspicious was observed, not that the server is safe in every situation.";

// Verdicts (see score()): avoid = any critical flag or a high-severity behaviour the sandbox
// observed; use_with_limits = any other high or medium flag, or behaviour not observable;
// needs_setup = the server would not start without configuration; otherwise safe_to_connect.
// LEVELS describes the score bands for list_rules and the README.
export const LEVELS: { level: Level; min: number; verdict: Verdict }[] = [
  { level: "critical", min: 70, verdict: "avoid" },
  { level: "high", min: 40, verdict: "avoid" },
  { level: "medium", min: 15, verdict: "use_with_limits" },
  { level: "low", min: 0, verdict: "safe_to_connect" },
];

const ORDER: Severity[] = ["critical", "high", "medium", "unknown", "low", "info"];

export function evaluate(facts: Facts): Flag[] {
  const flags: Flag[] = [];
  for (const r of RULES) {
    const hit = r.check(facts);
    if (!hit) continue;
    flags.push({
      id: r.id,
      severity: r.severity,
      points: r.points,
      title: r.title,
      explanation: hit.explanation,
      evidence: hit.evidence,
      source: sourceLabel(r.source, facts),
    });
  }
  return flags.sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity) || b.points - a.points || a.id.localeCompare(b.id));
}

function sourceLabel(src: string, f: Facts): string {
  switch (src) {
    case "sandbox":
      return f.behaviour?.mode === "sandbox"
        ? `Sandcovery sandbox ${f.behaviour.sandboxId ?? ""}`.trim()
        : f.behaviour?.mode === "remote"
          ? "live MCP handshake"
          : "local probe (development)";
    case "wellknown":
      return f.registry?.handle ? `https://wellknown.network/agents/${f.registry.handle}` : "https://wellknown.network";
    case "tool-metadata":
      return f.behaviour?.probe.tools?.length ? "tools/list (observed live)" : "Wellknown observed tools/list";
    default:
      return "preflight";
  }
}

/** High flags that come from behaviour observed in the sandbox, not from reading text. */
export const OBSERVED_HIGH = new Set(["network_on_startup", "persistence_write", "output_injection"]);

export function score(facts: Facts): Report {
  const flags = evaluate(facts);
  const total = Math.min(100, flags.reduce((s, f) => s + f.points, 0));
  const has = (pred: (f: Flag) => boolean) => flags.some(pred);
  const hasCritical = has((f) => f.severity === "critical");
  const observedHigh = has((f) => f.severity === "high" && OBSERVED_HIGH.has(f.id));
  // The verdict follows the most serious finding, not a sum of small ones: a pile of low
  // notes (a new package, an unverified owner) never turns a clean run into a warning.
  let verdict: Verdict;
  let level: Level;
  if (hasCritical || observedHigh) {
    verdict = "avoid";
    level = hasCritical || total >= 70 ? "critical" : "high";
  } else if (has((f) => f.severity === "high" || f.severity === "medium" || f.id === "unknown_behaviour")) {
    verdict = "use_with_limits";
    level = has((f) => f.severity === "high") ? "high" : "medium";
  } else if (has((f) => f.id === "needs_configuration")) {
    verdict = "needs_setup";
    level = "medium";
  } else {
    verdict = "safe_to_connect";
    level = "low";
  }
  return {
    target: facts.target,
    verdict,
    level,
    score: total,
    flags,
    summary: summarize(verdict, flags),
    facts,
    fetched_at: facts.fetchedAt,
    rules_version: RULES_VERSION,
    note: NOTE,
  };
}

const lc = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

function summarize(verdict: Verdict, flags: Flag[]): string {
  const serious = flags.filter((f) => f.severity === "critical" || f.severity === "high");
  const unknown = flags.filter((f) => f.severity === "unknown");
  const head =
    verdict === "avoid"
      ? "Do not connect."
      : verdict === "use_with_limits"
        ? "Usable with limits."
        : verdict === "needs_setup"
          ? "Could not be checked without configuration: give it its settings (use test keys) and check again."
          : "Nothing suspicious observed.";
  const parts = [head];
  if (serious.length) parts.push(`Found: ${serious.map((f) => lc(f.title)).join("; ")}.`);
  if (unknown.length) parts.push(`Not verified: ${unknown.map((f) => lc(f.title)).join("; ")}.`);
  return parts.join(" ");
}
