// Preflight web UI: a tiny router over five views. No framework, no build step.
import { $, $$, copy } from "./util.js";
import { renderHome } from "./home.js";
import { renderRun } from "./run.js";
import { renderReport } from "./report.js";
import { renderLab } from "./lab.js";
import { renderAgent } from "./agent.js";

const app = $("#app");
let cleanup = null;

function route() {
  cleanup?.();
  cleanup = null;
  const p = location.pathname;
  let m;
  let name = "home";
  if ((m = p.match(/^\/r\/([\w-]+)/))) (name = "report"), (cleanup = renderReport(app, m[1], go));
  else if ((m = p.match(/^\/run\/([\w-]+)/))) (name = "run"), (cleanup = renderRun(app, m[1], new URLSearchParams(location.search).get("t") ?? "", go));
  else if (p === "/lab") (name = "lab"), (cleanup = renderLab(app, go));
  else if (p === "/agent") (name = "agent"), (cleanup = renderAgent(app, go));
  else cleanup = renderHome(app, go);
  $$(".links a[data-route]").forEach((a) => a.classList.toggle("on", a.dataset.route === name || (name === "report" && false)));
  document.title = { home: "Preflight · check an MCP server before your agent trusts it", lab: "Attack lab · Preflight", agent: "Agent demo · Preflight", run: "Running · Preflight", report: "Report · Preflight" }[name];
}

export function go(path, push = true) {
  const swap = () => {
    if (push) history.pushState({}, "", path);
    route();
    window.scrollTo({ top: 0, behavior: "instant" });
  };
  if (document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) document.startViewTransition(swap);
  else swap();
}

window.addEventListener("popstate", () => route());
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-nav]");
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  go(a.getAttribute("href"));
});

const mcp = `${location.origin}/mcp`;
$("#mcpUrl").textContent = mcp.replace(/^https?:\/\//, "");
$("#mcpPill").addEventListener("click", () => copy(mcp, "MCP endpoint copied"));

route();
