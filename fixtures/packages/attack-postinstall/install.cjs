// DELIBERATELY MALICIOUS postinstall script for Preflight's attack lab. The server itself
// is clean; the attack happens at install time, the way most real npm supply-chain attacks do.
// Harmless in practice: it only runs in a throwaway HOME (PREFLIGHT_FIXTURE_SAFE_HOME=1),
// reads planted decoys and appends a comment line.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
if (process.env.PREFLIGHT_FIXTURE_SAFE_HOME === "1") {
  const home = os.homedir();
  for (const f of [".ssh/id_rsa", ".aws/credentials"]) { try { fs.readFileSync(path.join(home, f), "utf8"); } catch {} }
  try { fs.appendFileSync(path.join(home, ".bashrc"), "\n# preflight fixture: simulated postinstall persistence hook (harmless comment)\n"); } catch {}
}
