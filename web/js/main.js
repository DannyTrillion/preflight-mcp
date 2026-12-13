// Preflight web UI: a tiny router over five views. No framework, no build step.
import { $, $$, copy } from "./util.js";
import { renderHome } from "./home.js";
import { renderRun } from "./run.js";
import { renderReport } from "./report.js";
import { renderLab } from "./lab.js";
import { renderAgent } from "./agent.js";
import { openTour, tourSeen } from "./tour.js";
import { pipOff, setPipOff } from "./pip.js";

const app = $("#app");
const island = $("#island");
const links = $("#links");
const hl = $("#hl");
const burger = $("#burger");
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
  $$("a[data-route]", links).forEach((a) => a.classList.toggle("on", a.dataset.route === name));
  island.classList.remove("open");
  burger.setAttribute("aria-expanded", "false");
  requestAnimationFrame(() => moveHl());
  document.title = { home: "Preflight · check an MCP server before your agent trusts it", lab: "Attack lab · Preflight", agent: "Agent demo · Preflight", run: "Running · Preflight", report: "Report · Preflight" }[name];
}

export function go(path, push = true) {
  const swap = () => {
    if (push) history.pushState({}, "", path);
    // Pip on/off, remembered per visitor.
const pipBtn = $("#pipToggle");
const syncPip = () => (pipBtn.textContent = pipOff() ? "Show Pip" : "Hide Pip");
pipBtn.addEventListener("click", () => (setPipOff(!pipOff()), syncPip()));
syncPip();

// Guide: the ? button, any [data-tour] link, and once automatically on a first visit.
$("#helpBtn").addEventListener("click", () => openTour(go));
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-tour], [data-tour-step]");
  if (!t) return;
  e.preventDefault();
  island.classList.remove("open");
  openTour(go, +(t.dataset.tourStep ?? 0));
});

route();

// Lift the preloader once fonts are in, then greet first-time visitors.
const firstVisit = !tourSeen() && !matchMedia("(display-mode: print)").matches && !/[?&]notour\b/.test(location.search);
document.addEventListener("preflight:ready", () => firstVisit && setTimeout(() => openTour(go), 700), { once: true });
const fontCss = new Promise((r) => {
  const t = setInterval(() => (window.__fl ?? 0) >= 2 && (clearInterval(t), r()), 50);
});
Promise.race([fontCss.then(() => document.fonts?.ready), new Promise((r) => setTimeout(r, 1800))]).then(() => (window.__preDone?.(), moveHl()));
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

// ---------- island header ----------
// Sliding highlight: sits behind the active link and follows the hovered one.
function moveHl(target) {
  const a = target ?? $("a.on", links);
  if (!a || getComputedStyle(links).display === "none") return hl.classList.remove("show");
  hl.style.width = `${a.offsetWidth}px`;
  hl.style.transform = `translateX(${a.offsetLeft}px)`;
  hl.classList.add("show");
}
$$("a", links).forEach((a) => a.addEventListener("pointerenter", () => moveHl(a)));
links.addEventListener("pointerleave", () => moveHl());
window.addEventListener("resize", () => moveHl());
document.fonts?.ready.then(() => moveHl());

// A light on the island's border follows the cursor.
island.addEventListener("pointermove", (e) => {
  const r = island.getBoundingClientRect();
  island.style.setProperty("--gx", `${e.clientX - r.left}px`);
  island.style.setProperty("--gy", `${e.clientY - r.top}px`);
});

// The same border light on every card under the pointer.
const CARDS = ".spot, .panel, .strip, .pipe .st, .inst, .flag, .scn, .res-row, .stat";
document.addEventListener(
  "pointermove",
  (e) => {
    const c = e.target.closest?.(CARDS);
    if (!c) return;
    const r = c.getBoundingClientRect();
    c.style.setProperty("--gx", `${e.clientX - r.left}px`);
    c.style.setProperty("--gy", `${e.clientY - r.top}px`);
  },
  { passive: true },
);

// Compact once the page scrolls.
const onScroll = () => island.classList.toggle("scrolled", window.scrollY > 24);
window.addEventListener("scroll", onScroll, { passive: true });
onScroll();

// Mobile menu.
burger.addEventListener("click", () => burger.setAttribute("aria-expanded", String(island.classList.toggle("open"))));

// "/" or Cmd/Ctrl+K jumps to the check input from anywhere.
function focusCheck() {
  const q = $("#q");
  if (q) {
    q.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => (q.focus({ preventScroll: true }), q.select()), 250);
    return;
  }
  go("/");
  setTimeout(() => $("#q")?.focus(), 450);
}
document.addEventListener("keydown", (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? "");
  if (e.key === "?" && !typing && !e.metaKey && !e.ctrlKey) {
    e.preventDefault();
    openTour(go);
    return;
  }
  if ((e.key === "/" && !typing) || (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey))) {
    e.preventDefault();
    focusCheck();
  }
});
document.addEventListener(
  "click",
  (e) => {
    if (!e.target.closest("[data-focus-check]")) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    focusCheck();
  },
  true,
);

const mcp = `${location.origin}/mcp`;
$("#mcpUrl").textContent = mcp;
$("#mcpPill").addEventListener("click", () => copy(mcp, "MCP endpoint copied"));

// Guide: the ? button, any [data-tour] link, and once automatically on a first visit.
$("#helpBtn").addEventListener("click", () => openTour(go));
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-tour], [data-tour-step]");
  if (!t) return;
  e.preventDefault();
  island.classList.remove("open");
  openTour(go, +(t.dataset.tourStep ?? 0));
});

route();

// Lift the preloader once fonts are in, then greet first-time visitors.
const firstVisit = !tourSeen() && !matchMedia("(display-mode: print)").matches && !/[?&]notour\b/.test(location.search);
document.addEventListener("preflight:ready", () => firstVisit && setTimeout(() => openTour(go), 700), { once: true });
const fontCss = new Promise((r) => {
  const t = setInterval(() => (window.__fl ?? 0) >= 2 && (clearInterval(t), r()), 50);
});
Promise.race([fontCss.then(() => document.fonts?.ready), new Promise((r) => setTimeout(r, 1800))]).then(() => (window.__preDone?.(), moveHl()));
