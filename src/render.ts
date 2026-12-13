// Human-readable rendering of a Report (markdown). The JSON report is the source of truth.
import type { Report } from "./types.js";

const ICON: Record<string, string> = { critical: "⛔", high: "🔴", medium: "🟠", low: "🟡", info: "ℹ️", unknown: "❔" };
const VERDICT: Record<string, string> = { avoid: "⛔ AVOID", use_with_limits: "🟠 USE WITH LIMITS", needs_setup: "🔧 NEEDS SETUP", safe_to_connect: "✅ SAFE TO CONNECT" };

export function renderMarkdown(r: Report): string {
  const f = r.facts;
  const p = f.behaviour?.probe;
  const lines: string[] = [];
  lines.push(`# Preflight: ${r.target.input}`);
  lines.push("");
  lines.push(`**${VERDICT[r.verdict]}** · risk ${r.score}/100 (${r.level})`);
  lines.push("");
  lines.push(r.summary);
  lines.push("");
  lines.push("| How it was checked | |");
  lines.push("|---|---|");
  lines.push(`| Run | ${f.behaviour ? (f.behaviour.mode === "sandbox" ? `Sandcovery sandbox \`${f.behaviour.sandboxId}\`${f.behaviour.provider ? ` on ${f.behaviour.provider}` : ""}` : f.behaviour.mode === "remote" ? "live handshake to the remote endpoint (no tool calls)" : "local development probe") : `not run (${f.behaviourSkipped ?? "no sandbox"})`} |`);
  if (p) {
    lines.push(`| Server | ${p.handshake.serverInfo?.name ?? "?"} ${p.handshake.serverInfo?.version ?? ""} · handshake ${p.handshake.ok ? `ok in ${p.handshake.latencyMs} ms` : `failed: ${p.handshake.error}`} |`);
    lines.push(`| Tools | ${p.tools?.length ?? 0} listed · ${p.toolCalls?.length ?? 0} called · ${p.toolCalls?.filter((c) => c.ok).length ?? 0} ok |`);
    lines.push(`| Network | ${p.network.observed ? `${p.network.connections.length} outbound connection(s), ${p.network.listening.length} listener(s)` : "not observable"} |`);
  }
  lines.push(`| Wellknown | ${f.registry?.found ? `[${f.registry.handle}](https://wellknown.network/agents/${f.registry.handle}) · status ${f.registry.status}${f.registry.reliability?.probes ? ` · ${(f.registry.reliability.successRate * 100).toFixed(0)}% of ${f.registry.reliability.probes} checks ok (30 days)` : ""}` : "no record"} |`);
  lines.push("");
  if (r.flags.length) {
    lines.push("## Flags");
    lines.push("");
    for (const fl of r.flags) {
      lines.push(`### ${ICON[fl.severity]} ${fl.title} \`${fl.id}\` +${fl.points}`);
      lines.push(fl.explanation);
      if (fl.evidence !== null && fl.evidence !== undefined) {
        lines.push("```json");
        lines.push(JSON.stringify(fl.evidence, null, 2).slice(0, 1500));
        lines.push("```");
      }
      lines.push(`<sub>source: ${fl.source}</sub>`);
      lines.push("");
    }
  }
  lines.push(`<sub>rules ${r.rules_version} · fetched ${r.fetched_at}</sub>`);
  lines.push("");
  lines.push(`> ${r.note}`);
  return lines.join("\n");
}
