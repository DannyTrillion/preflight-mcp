#!/usr/bin/env node
// Command line: `preflight <target> [--json] [--no-calls] [--backend auto|sandcovery|local|none]`
import { runPreflight, type Backend } from "./preflight.js";
import { renderMarkdown } from "./render.js";
import { compactReport } from "./server.js";

const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith("--"));
if (!target) {
  console.error("usage: preflight <npm:pkg | https://endpoint | wellknown-handle | fixture:evil> [--json] [--full] [--no-calls] [--backend auto|sandcovery|local|none]");
  process.exit(2);
}
const bi = args.indexOf("--backend");
const backend = (bi >= 0 ? args[bi + 1] : "auto") as Backend;

const report = await runPreflight(target, {
  backend,
  callTools: !args.includes("--no-calls"),
  log: (m) => console.error(`· ${m}`),
});
if (args.includes("--full")) console.log(JSON.stringify(report, null, 2));
else if (args.includes("--json")) console.log(JSON.stringify(compactReport(report), null, 2));
else console.log(renderMarkdown(report));
process.exit(report.verdict === "avoid" ? 1 : 0);
