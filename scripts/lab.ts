// Runs every attack-lab case in a Sandcovery sandbox and saves each as a gallery seed,
// with its timed event log for replay.   npm run lab [-- <target-substring>]
import { LAB } from "../src/lab.js";
import { runPreflight } from "../src/preflight.js";
import { SEED_DIR, saveReport, type TimedEvent } from "../src/store.js";

const only = process.argv[2];
for (const c of LAB.filter((x) => !only || x.target.includes(only))) {
  const start = Date.now();
  const events: TimedEvent[] = [];
  try {
    const r = await runPreflight(c.target, { backend: "sandcovery", onEvent: (ev) => events.push({ t: Date.now() - start, ev }) });
    const s = saveReport(c.target, r, events, Date.now() - start, SEED_DIR);
    const hit = c.expect ? r.flags.some((f) => f.id === c.expect) : r.verdict === c.expectVerdict;
    console.log(`${hit ? "PASS" : "FAIL"} ${c.target} -> ${r.verdict} ${r.score} [${r.flags.map((f) => f.id).join(", ")}] ${s.id} ${Math.round((Date.now() - start) / 1000)}s`);
  } catch (e) {
    console.log(`ERROR ${c.target}: ${(e as Error).message}`);
  }
}
