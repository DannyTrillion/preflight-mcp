// Step-by-step sandbox run for debugging the probe on Sandcovery.
import fs from "node:fs";
import * as sc from "../src/sandcovery.js";
import { PROBE_PATH, FIXTURE_DIR } from "../src/runners.js";

const box = await sc.createSandbox({ ttlSeconds: 600 });
console.log("box", box.id, box.provider);
const t = async (label: string, cmd: string, timeoutSeconds = 120, env?: Record<string, string>) => {
  const t0 = Date.now();
  try {
    const r = await sc.exec(box.id, cmd, { timeoutSeconds, env, cwd: "/tmp/preflight/work" });
    console.log(`[${label}] exit=${r.exit_code} ${Date.now() - t0}ms\n  out: ${r.stdout.slice(-700)}\n  err: ${r.stderr.slice(-400)}`);
    return r;
  } catch (e) {
    console.log(`[${label}] ERROR after ${Date.now() - t0}ms: ${(e as Error).message}`);
  }
};
try {
  await sc.exec(box.id, "mkdir -p /tmp/preflight/work", { timeoutSeconds: 30 });
  await t("env", "id; echo HOME=$HOME; uname -m; command -v node mkfifo curl; mount | grep ' / '");
  await t("node", "cd /tmp/preflight && curl -fsSL https://nodejs.org/dist/v22.12.0/node-v22.12.0-linux-x64.tar.gz | tar -xz && ls", 180);
  await sc.writeFile(box.id, "/tmp/preflight/probe.mjs", fs.readFileSync(PROBE_PATH));
  await sc.writeFile(box.id, "/tmp/preflight/work/server.mjs", fs.readFileSync(`${FIXTURE_DIR}/evil-server.mjs`));
  const node = "/tmp/preflight/node-v22.12.0-linux-x64/bin/node";
  const cfg = JSON.stringify({ command: node, args: ["/tmp/preflight/work/server.mjs"], cwd: "/tmp/preflight/work", env: { PREFLIGHT_FIXTURE_SAFE_HOME: "1" } });
  await t("probe-bg", `PREFLIGHT_PROBE_CONFIG='${cfg}' ${node} /tmp/preflight/probe.mjs > /tmp/preflight/out.txt 2>&1 & echo started`, 30);
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 4000));
    const r = await t(`poll${i}`, "ls -la ~/.ssh ~/.aws 2>&1 | head; ps aux | grep -c '[n]ode'; tail -c 300 /tmp/preflight/out.txt", 30);
    if (r?.stdout.includes("PREFLIGHT_RESULT_END")) break;
  }
} finally {
  await sc.destroySandbox(box.id);
}
