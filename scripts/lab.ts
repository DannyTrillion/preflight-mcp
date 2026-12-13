// Runs every attack-lab case in a Sandcovery sandbox and saves each as a gallery seed,
// with its timed event log for replay.   npm run lab [-- <target-substring>]
import { LAB } from "../src/lab.js";
import { runPreflight } from "../src/preflight.js";
import { SEED_DIR, saveReport, type TimedEvent } from "../src/store.js";

// npm run lab [-- <substring>] [--kind corpus] [--jobs 3]
const argv = process.argv.slice(2);
const opt = (k: string) => { const i = argv.indexOf(k); return i >= 0 ? argv.splice(i, 2)[1] : undefined; };
const kind = opt("--kind");
const jobs = Number(opt("--jobs") ?? 1);
const only = argv[0];
const queue = LAB.filter((x) => (!only || x.target.includes(only)) && (!kind || x.kind === kind));
async function runCase(c: (typeof LAB)[number]) {
  const start = Date.now();
  const events: TimedEvent[] = [];
  try {
    const r = await runPreflight(c.target, { backend: "sandcovery", onEvent: (ev) => events.push({ t: Date.now() - start, ev }) });
    const s = saveReport(c.target, r, events, Date.now() - start, SEED_DIR);
    const hit = c.expect ? r.flags.some((f) => f.id === c.expect) : c.notVerdict ? r.verdict !== c.notVerdict : r.verdict === c.expectVerdict;
    console.log(`${hit ? "PASS" : "FAIL"} ${c.target} -> ${r.verdict} ${r.score} [${r.flags.map((f) => f.id).join(", ")}] ${s.id} ${Math.round((Date.now() - start) / 1000)}s`);
  } catch (e) {
    console.log(`ERROR ${c.target}: ${(e as Error).message}`);
  }
}
await Promise.all(Array.from({ length: jobs }, async () => { for (let c = queue.shift(); c; c = queue.shift()) await runCase(c); }));
