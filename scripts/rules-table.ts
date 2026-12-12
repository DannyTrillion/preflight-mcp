// Prints the README's flag table straight from rules.ts.
import { RULES } from "../src/rules.js";
console.log("| Flag | Severity | Points | Fires when |\n|---|---|---|---|");
for (const r of RULES) console.log(`| \`${r.id}\` | ${r.severity} | ${r.points} | ${r.when.replace(/\|/g, "\\|")} |`);
