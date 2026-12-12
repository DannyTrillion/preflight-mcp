// Turns saved full reports (cli --full output) into gallery seed entries in data/seed/.
import { createHash } from "node:crypto";
import fs from "node:fs";
import { renderMarkdown } from "../src/render.js";
import { compactReport } from "../src/server.js";
import type { Report } from "../src/types.js";

fs.mkdirSync("data/seed", { recursive: true });
for (const file of process.argv.slice(2)) {
  const r = JSON.parse(fs.readFileSync(file, "utf8")) as Report;
  const target = r.target.input;
  const id = createHash("sha256").update(`${target}|${r.fetched_at}`).digest("base64url").slice(0, 10);
  fs.writeFileSync(`data/seed/${id}.json`, JSON.stringify({ id, target, createdAt: r.fetched_at, report: compactReport(r), markdown: renderMarkdown(r) }));
  console.log(id, target, r.verdict, r.score);
}
