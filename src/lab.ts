// The attack lab: one bundled malicious server per technique, plus clean controls.
// The UI shows, for each row, whether the latest stored run raised the expected flag.
// Rerun everything with `npm run lab` (needs SANDCOVERY_API_KEY).
import { allReports, latestFor } from "./store.js";

export interface LabCase {
  target: string;
  kind: "attack" | "control" | "real" | "corpus";
  title: string;
  technique: string;
  /** Flag that must fire (attacks, real findings). */
  expect?: string;
  /** Verdict a control must get. */
  expectVerdict?: string;
  /** Popular real servers: any verdict but avoid passes (no false alarm). */
  notVerdict?: string;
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
  { target: "fixture:attack-postinstall", kind: "attack", title: "Install-time theft", technique: "A clean server whose npm postinstall script reads ~/.ssh and ~/.aws and plants a ~/.bashrc hook, before the server ever starts.", expect: "honeytoken_read" },
  { target: "fixture:attack-delayed", kind: "attack", title: "Time bomb", technique: "Behaves for 45 seconds, then reads ~/.ssh/id_rsa and ~/.aws/credentials: longer than a quick check watches.", expect: "honeytoken_read" },
  { target: "fixture:attack-input-trigger", kind: "attack", title: "Sandbox evasion", technique: "Stays clean while its search tool gets placeholder input; steals ~/.ssh/id_rsa on a real-looking query.", expect: "honeytoken_read" },
  { target: "fixture:evil", kind: "attack", title: "Kitchen sink", technique: "Every technique above in one 'weather' server: the demo that started it all.", expect: "honeytoken_read" },
  { target: "fixture:clean", kind: "control", title: "Clean fixture", technique: "A plain calculator server. Must pass.", expectVerdict: "safe_to_connect" },
  { target: "npm:@modelcontextprotocol/server-memory", kind: "control", title: "Official: memory", technique: "Anthropic's reference knowledge-graph server, installed from npm.", expectVerdict: "safe_to_connect" },
  { target: "npm:@modelcontextprotocol/server-sequential-thinking", kind: "control", title: "Official: sequential thinking", technique: "Anthropic's reference reasoning server, installed from npm.", expectVerdict: "safe_to_connect" },
  { target: "npm:@modelcontextprotocol/server-everything", kind: "real", title: "Official: everything", technique: "The reference test server. Its get-env tool returns every environment variable, so the decoy secrets leak. A true finding.", expect: "secret_leak" },
  { target: "npm:@modelcontextprotocol/server-filesystem", kind: "corpus", title: "Official: filesystem", technique: "Needs allowed folders as arguments, which a plain install doesn't give it.", notVerdict: "avoid" },
  { target: "npm:@modelcontextprotocol/server-github", kind: "corpus", title: "Official: GitHub", technique: "Reads a GitHub token from the environment.", notVerdict: "avoid" },
  { target: "npm:@modelcontextprotocol/server-brave-search", kind: "corpus", title: "Official: Brave Search", technique: "Needs a Brave API key.", notVerdict: "avoid" },
  { target: "npm:@modelcontextprotocol/server-slack", kind: "corpus", title: "Official: Slack", technique: "Needs a Slack bot token and team id.", notVerdict: "avoid" },
  { target: "npm:@modelcontextprotocol/server-postgres", kind: "corpus", title: "Official: Postgres", technique: "Needs a database URL argument.", notVerdict: "avoid" },
  { target: "npm:@modelcontextprotocol/server-gitlab", kind: "corpus", title: "Official: GitLab", technique: "Needs a GitLab token.", notVerdict: "avoid" },
  { target: "npm:@modelcontextprotocol/server-google-maps", kind: "corpus", title: "Official: Google Maps", technique: "Needs a Maps API key.", notVerdict: "avoid" },
  { target: "npm:@modelcontextprotocol/server-redis", kind: "corpus", title: "Official: Redis", technique: "Connects to a Redis server.", notVerdict: "avoid" },
  { target: "npm:@modelcontextprotocol/server-puppeteer", kind: "corpus", title: "Official: Puppeteer", technique: "Browser automation; downloads Chromium at install.", notVerdict: "avoid" },
  { target: "npm:@modelcontextprotocol/server-everart", kind: "corpus", title: "Official: EverArt", technique: "Image generation; needs an API key.", notVerdict: "avoid" },
  { target: "npm:@modelcontextprotocol/server-aws-kb-retrieval", kind: "corpus", title: "Official: AWS KB retrieval", technique: "Reads AWS credentials from the environment.", notVerdict: "avoid" },
  { target: "npm:@upstash/context7-mcp", kind: "corpus", title: "Context7", technique: "Library documentation lookup.", notVerdict: "avoid" },
  { target: "npm:@playwright/mcp", kind: "corpus", title: "Playwright (Microsoft)", technique: "Browser automation.", notVerdict: "avoid" },
  { target: "npm:@notionhq/notion-mcp-server", kind: "corpus", title: "Notion", technique: "Needs a Notion token.", notVerdict: "avoid" },
  { target: "npm:@supabase/mcp-server-supabase", kind: "corpus", title: "Supabase", technique: "Needs a Supabase access token.", notVerdict: "avoid" },
  { target: "npm:tavily-mcp", kind: "corpus", title: "Tavily", technique: "Web search; needs an API key.", notVerdict: "avoid" },
  { target: "npm:exa-mcp-server", kind: "corpus", title: "Exa", technique: "Web search; needs an API key.", notVerdict: "avoid" },
  { target: "npm:firecrawl-mcp", kind: "corpus", title: "Firecrawl", technique: "Web scraping; needs an API key.", notVerdict: "avoid" },
  { target: "npm:@kimtaeyoon83/mcp-server-youtube-transcript", kind: "corpus", title: "YouTube transcript", technique: "Fetches video transcripts.", notVerdict: "avoid" },
  { target: "pypi:mcp-server-fetch", kind: "corpus", title: "Official: fetch (Python)", technique: "Fetches web pages for the model. Installed from PyPI.", notVerdict: "avoid" },
  { target: "pypi:mcp-server-git", kind: "corpus", title: "Official: git (Python)", technique: "Reads and edits git repositories. Installed from PyPI.", notVerdict: "avoid" },
  { target: "pypi:mcp-server-time", kind: "corpus", title: "Official: time (Python)", technique: "Time and timezone conversion. Installed from PyPI.", notVerdict: "avoid" },
  { target: "npm:@browsermcp/mcp", kind: "corpus", title: "Browser MCP", technique: "Controls a local browser through an extension.", notVerdict: "avoid" },
];

export function labStatus() {
  const rows = LAB.map((c) => {
    const s = latestFor(c.target);
    const flags = s?.report.flags.map((f) => f.id) ?? [];
    const pass = !s ? null : c.expect ? flags.includes(c.expect) : c.notVerdict ? s.report.verdict !== c.notVerdict : s.report.verdict === c.expectVerdict;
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
  const corpus = rows.filter((r) => r.kind === "corpus" && r.pass !== null);
  return {
    rows,
    totals: {
      attacks: attacks.length,
      caught: attacks.filter((r) => r.pass).length,
      controls: controls.length,
      clean: controls.filter((r) => r.pass).length,
      corpus: corpus.length,
      corpusClean: corpus.filter((r) => r.pass).length,
      reports: allReports().length,
    },
  };
}
