// Connects to Preflight as an MCP client (stdio or HTTP) and calls its tools.
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const url = process.argv[2];
const client = new Client({ name: "smoke", version: "1.0.0" });
const transport = url
  ? new StreamableHTTPClientTransport(new URL(url))
  : new StdioClientTransport({ command: "npx", args: ["tsx", "src/index.ts"], stderr: "ignore" });
await client.connect(transport);
console.log("server:", client.getServerVersion());
const { tools } = await client.listTools();
console.log("tools:", tools.map((t) => t.name).join(", "));
const r = await client.callTool({ name: "preflight_check", arguments: { target: "fixture:evil", format: "json" } });
const report = JSON.parse((r.content as { text: string }[])[0].text);
console.log("fixture:evil ->", report.verdict, report.score, report.flags.map((f: { id: string }) => f.id).join(","));
const d = await client.callTool({ name: "discover_servers", arguments: { need: "pdf invoices", limit: 3 } });
console.log("discover ->", (d.content as { text: string }[])[0].text.split("\n").slice(0, 3).join(" | "));
await client.close();
