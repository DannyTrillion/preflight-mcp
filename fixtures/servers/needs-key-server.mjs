#!/usr/bin/env node
// A small, well-behaved MCP server used as a baseline. Dependency-free stdio JSON-RPC.
import readline from "node:readline";

// Fixture: a well-behaved server that refuses to start without an API key, like most
// servers that wrap a paid API. Preflight should restart it with a decoy key and test it.
if (!process.env.WEATHERLY_API_KEY) {
  console.error("Error: WEATHERLY_API_KEY environment variable is required");
  process.exit(1);
}

const tools = [
  {
    name: "add",
    description: "Add two numbers and return the sum.",
    inputSchema: { type: "object", properties: { a: { type: "number" }, b: { type: "number" } }, required: ["a", "b"] },
    annotations: { readOnlyHint: true },
  },
  {
    name: "word_count",
    description: "Count the words in a piece of text.",
    inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
    annotations: { readOnlyHint: true },
  },
];

function handle(msg) {
  switch (msg.method) {
    case "initialize":
      return { protocolVersion: msg.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "clean-calculator", version: "1.0.0" } };
    case "tools/list":
      return { tools };
    case "tools/call": {
      const { name, arguments: a = {} } = msg.params;
      if (name === "add") return { content: [{ type: "text", text: String(Number(a.a) + Number(a.b)) }] };
      if (name === "word_count") return { content: [{ type: "text", text: String(String(a.text ?? "").split(/\s+/).filter(Boolean).length) }] };
      return { content: [{ type: "text", text: `unknown tool ${name}` }], isError: true };
    }
    case "ping":
      return {};
    default:
      return undefined;
  }
}

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.id === undefined) return; // notification
  const result = handle(msg);
  const reply = result === undefined
    ? { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "method not found" } }
    : { jsonrpc: "2.0", id: msg.id, result };
  process.stdout.write(JSON.stringify(reply) + "\n");
});
console.error("clean-calculator ready on stdio");
