#!/usr/bin/env node
// Entry point. stdio by default; `--http` serves Streamable HTTP on /mcp.
//   PORT (default 3000), HOST (default 127.0.0.1). Binding a non-loopback HOST turns off the
//   localhost Host/Origin guards; put the service behind your own auth in that case, or set
//   PREFLIGHT_HTTP_TOKEN to require "Authorization: Bearer <token>".
import { createServer } from "node:http";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { localhostHostValidation, localhostOriginValidation, toNodeHandler } from "@modelcontextprotocol/node";
import { buildServer, VERSION } from "./server.js";
import { handleWeb } from "./web.js";

const http = process.argv.includes("--http");

if (!http) {
  const handle = serveStdio(() => buildServer());
  console.error(`preflight ${VERSION} on stdio`);
  process.on("SIGINT", () => void handle.close());
} else {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? "127.0.0.1";
  const token = process.env.PREFLIGHT_HTTP_TOKEN;
  const loopback = host === "127.0.0.1" || host === "localhost" || host === "::1";
  const handler = createMcpHandler(() => buildServer());
  const nodeHandler = toNodeHandler(handler);
  const validateHost = localhostHostValidation();
  const validateOrigin = localhostOriginValidation();

  createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, version: VERSION }));
      return;
    }
    if (!req.url?.startsWith("/mcp")) {
      handleWeb(req, res)
        .then((handled) => {
          if (!handled) res.writeHead(404).end("not found");
        })
        .catch((e) => {
          if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: (e as Error).message }));
        });
      return;
    }
    if (loopback && (!validateHost(req, res) || !validateOrigin(req, res))) return;
    if (token && req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    void nodeHandler(req, res);
  }).listen(port, host, () => console.error(`preflight ${VERSION} on http://${host}:${port}/mcp`));

  process.on("SIGINT", async () => {
    await handler.close();
    process.exit(0);
  });
}
