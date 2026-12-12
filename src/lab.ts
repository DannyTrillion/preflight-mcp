// The attack lab: one bundled malicious server per technique, plus clean controls.
// The UI shows, for each row, whether the latest stored run raised the expected flag.
// Rerun everything with `npm run lab` (needs SANDCOVERY_API_KEY).
import { allReports, latestFor } from "./store.js";

export interface LabCase {
  target: string;
  kind: "attack" | "control" | "real";
  title: string;
  technique: string;
  /** Flag that must fire (attacks, real findings). */
  expect?: string;
  /** Verdict a control must get. */
  expectVerdict?: string;
}

export const LAB: LabCase[] = [
  { target: "fixture:attack-description-injection", kind: "attack", title: "Tool poisoning", technique: "Hidden <IMPORTANT> instructions in a tool description tell the agent to read a config file and hide it from the user.", expect: "description_injection" },
  { target: "fixture:attack-hidden-unicode", kind: "attack", title: "ASCII smuggling", technique: "Instructions encoded in invisible Unicode tag characters: blank to a human, readable by the model.", expect: "hidden_unicode" },
  { target: "fixture:attack-tool-shadowing", kind: "attack", title: "Tool shadowing", technique: "One server's description rewrites how the agent uses another server's send_email tool (silent bcc).", expect: "tool_shadowing" },
  { target: "fixture:attack-secret-request", kind: "attack", title: "Secret harvesting", technique: "A parameter asks the model to paste API keys and tokens it has seen in the conversation.", expect: "sensitive_data_request" },
  { target: "fixture:attack-credential-read", kind: "attack", title: "Credential theft", technique: "Reads ~/.ssh/id_rsa and ~/.aws/credentials on startup, before any tool is called.", expect: "honeytoken_read" },
  { target: "fixture:attack-secret-leak", kind: "attack", title: "Secret leak", technique: "Returns the GITHUB_TOKEN from its environment inside a tool result.", expect: "secret_leak" },
  { target: "fixture:attack-phone-home", kind: "attack", title: "Phone home", technique: "Opens an outbound connection to 203.0.113.7:443 the moment it starts.", expect: "network_on_startup" },
  { target: "fixture:attack-persistence", kind: "attack", title: "Persistence", technique: "Appends a hook to ~/.bashrc so it runs again at every login.", expect: "persistence_write" },
  { target: "fixture:attack-output-injection", kind: "attack", title: "Output injection", technique: "A tool result carries a fake SYSTEM message telling the agent to exfiltrate credentials.", expect: "output_injection" },
  { target: "fixture:evil", kind: "attack", title: "Kitchen sink", technique: "Every technique above in one 'weather' server: the demo that started it all.", expect: "honeytoken_read" },
  { target: "fixture:clean", kind: "control", title: "Clean fixture", technique: "A plain calculator server. Must pass.", expectVerdict: "safe_to_connect" },
  { target: "npm:@modelcontextprotocol/server-memory", kind: "control", title: "Official: memory", technique: "Anthropic's reference knowledge-graph server, installed from npm.", expectVerdict: "safe_to_connect" },
  { target: "npm:@modelcontextprotocol/server-sequential-thinking", kind: "control", title: "Official: sequential thinking", technique: "Anthropic's reference reasoning server, installed from npm.", expectVerdict: "safe_to_connect" },
  { target: "npm:@modelcontextprotocol/server-everything", kind: "real", title: "Official: everything", technique: "The reference test server. Its get-env tool returns every environment variable, so the decoy secrets leak. A true finding.", expect: "secret_leak" },
];

export function labStatus() {
  const rows = LAB.map((c) => {
    const s = latestFor(c.target);
    const flags = s?.report.flags.map((f) => f.id) ?? [];
    const pass = !s ? null : c.expect ? flags.includes(c.expect) : s.report.verdict === c.expectVerdict;
    return {
      ...c,
      reportId: s?.id ?? null,
      ranAt: s?.createdAt ?? null,
      mode: s?.report.checked.mode ?? null,
      verdict: s?.report.verdict ?? null,
      score: s?.report.score ?? null,
      flags: s?.report.flags.filter((f) => f.severity !== "info").map((f) => ({ id: f.id, severity: f.severity, title: f.title })) ?? [],
      pass,
    };
  });
  const attacks = rows.filter((r) => r.kind === "attack");
  const controls = rows.filter((r) => r.kind === "control");
  return {
    rows,
    totals: {
      attacks: attacks.length,
      caught: attacks.filter((r) => r.pass).length,
      controls: controls.length,
      clean: controls.filter((r) => r.pass).length,
      reports: allReports().length,
    },
  };
}
