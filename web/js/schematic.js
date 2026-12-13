// The live sandbox diagram, checklist, phase timeline and event feed.
// Everything here is driven by real run events ({t, ev}), live over SSE or replayed.
import { $, $$, esc, ICON, VERDICT, VCOLOR, clock } from "./util.js";

const NS = "http://www.w3.org/2000/svg";
const DECOY_FILES = ["~/.ssh/id_rsa", "~/.aws/credentials", "~/.config/gh/hosts.yml"];
const CANARIES = ["AWS_SECRET_ACCESS_KEY", "GITHUB_TOKEN", "OPENAI_API_KEY"];
const PERSIST = /(\.bashrc|\.zshrc|\.profile|\.bash_profile|cron|autostart|\.config\/systemd|\/etc\/|\/usr\/(local\/)?bin)/;
const SRV = { x: 355, y: 162, w: 250, h: 96 };
const PROBE = { x: 380, y: 44, w: 200, h: 40 };

function el(tag, attrs = {}, parent) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  parent?.appendChild(n);
  return n;
}
const curve = (x1, y1, x2, y2) => {
  const mx = (x1 + x2) / 2;
  return `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`;
};

/* ---------------- schematic ---------------- */
export function createSchematic(host) {
  host.classList.add("schem");
  host.innerHTML = "";
  const svg = el("svg", { viewBox: "0 0 960 500", role: "img", "aria-label": "Live diagram of the sandboxed server" }, host);
  const defs = el("defs", {}, svg);
  defs.innerHTML = `
    <linearGradient id="srvGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#141a22"/><stop offset="1" stop-color="#0c1015"/></linearGradient>
    <linearGradient id="scanGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9eeaff" stop-opacity="0"/><stop offset=".5" stop-color="#9eeaff" stop-opacity=".09"/><stop offset="1" stop-color="#9eeaff" stop-opacity="0"/></linearGradient>`;

  el("rect", { class: "frame", x: 16, y: 16, width: 928, height: 468, rx: 18 }, svg);
  const frameLabel = el("text", { class: "frame-label", x: 36, y: 38 }, svg);
  frameLabel.textContent = "SANDBOX · WAITING";
  el("rect", { class: "scan", x: 18, y: 18, width: 924, height: 40 }, svg);

  const wires = el("g", {}, svg);
  const nodes = el("g", {}, svg);
  const packets = el("g", {}, svg);

  const label = (x, y, t) => (el("text", { class: "col-label", x, y }, nodes).textContent = t);
  label(40, 112, "DECOY FILES");
  label(40, 262, "DECOY ENV SECRETS");
  label(700, 112, "NETWORK");
  label(700, 300, "FILESYSTEM");

  function node(x, y, w, h, text, sub) {
    const g = el("g", { class: "node" }, nodes);
    el("rect", { x, y, width: w, height: h, rx: 9 }, g);
    el("circle", { class: "led", cx: x + 14, cy: y + h / 2, r: 3.5 }, g);
    const t = el("text", { x: x + 26, y: y + h / 2 + (sub ? -2 : 4) }, g);
    t.textContent = text;
    if (sub) (el("text", { class: "sub", x: x + 26, y: y + h / 2 + 11 }, g).textContent = sub);
    return g;
  }
  function wire(d, cls = "") {
    return el("path", { class: `wire ${cls}`, d }, wires);
  }
  function packet(path, bad = false, reverse = false) {
    const c = el("circle", { class: `packet${bad ? " bad" : ""}`, r: bad ? 4 : 3 }, packets);
    const len = path.getTotalLength();
    const t0 = performance.now();
    const dur = bad ? 900 : 650;
    const step = (t) => {
      const p = Math.min(1, (t - t0) / dur);
      const pt = path.getPointAtLength((reverse ? 1 - p : p) * len);
      c.setAttribute("cx", pt.x);
      c.setAttribute("cy", pt.y);
      c.setAttribute("opacity", p < 0.85 ? 1 : (1 - p) / 0.15);
      if (p < 1) requestAnimationFrame(step);
      else c.remove();
    };
    requestAnimationFrame(step);
  }

  // probe (the MCP client) and the server under test
  const probe = node(PROBE.x, PROBE.y, PROBE.w, PROBE.h, "Preflight probe", "MCP client · decoys planted");
  const pw = wire(`M480,${PROBE.y + PROBE.h} L480,${SRV.y}`);
  const pwLabel = el("text", { class: "wire-label", x: 492, y: 128 }, svg);

  const srv = el("g", { class: "server" }, nodes);
  el("rect", { class: "body", x: SRV.x, y: SRV.y, width: SRV.w, height: SRV.h, rx: 14 }, srv);
  const srvName = el("text", { class: "name", x: 480, y: 205, "text-anchor": "middle" }, srv);
  srvName.textContent = "server under test";
  const srvMeta = el("text", { class: "meta", x: 480, y: 228, "text-anchor": "middle" }, srv);
  srvMeta.textContent = "not started";

  const files = DECOY_FILES.map((f, i) => {
    const y = 124 + i * 42;
    return { key: f, g: node(40, y, 220, 32, f), w: wire(curve(260, y + 16, SRV.x, 196 + i * 8)) };
  });
  const canaries = CANARIES.map((c, i) => {
    const y = 274 + i * 42;
    return { key: c, g: node(40, y, 220, 32, c), w: wire(curve(260, y + 16, SRV.x, 222 + i * 8)) };
  });
  const netEmpty = node(700, 124, 220, 32, "no outbound traffic");
  const fsEmpty = node(700, 312, 220, 32, "no writes outside workdir");
  const net = [];
  const fsw = [];

  const toolsLabel = el("text", { class: "col-label", x: 480, y: 296, "text-anchor": "middle" }, nodes);
  const toolsG = el("g", {}, nodes);
  const tools = new Map();

  // verdict stamp
  const stamp = el("g", { class: "stamp" }, svg);
  const stRect = el("rect", { x: 330, y: 392, width: 300, height: 72, rx: 10 }, stamp);
  const stText = el("text", { x: 480, y: 434, "text-anchor": "middle" }, stamp);
  const stSc = el("text", { class: "sc", x: 480, y: 454, "text-anchor": "middle" }, stamp);

  function setTools(names) {
    toolsG.innerHTML = "";
    tools.clear();
    toolsLabel.textContent = `TOOLS · ${names.length}`;
    const shown = names.slice(0, 10);
    const widths = shown.map((n) => Math.min(150, n.length * 6.9 + 22));
    const rows = [[]];
    let rowW = 0;
    shown.forEach((n, i) => {
      if (rowW + widths[i] > 560 && rows.at(-1).length) rows.push([]), (rowW = 0);
      rows.at(-1).push(i);
      rowW += widths[i] + 8;
    });
    rows.slice(0, 2).forEach((row, ri) => {
      const total = row.reduce((a, i) => a + widths[i] + 8, -8);
      let x = 480 - total / 2;
      row.forEach((i, k) => {
        const g = el("g", { class: "tool", style: `opacity:0;transform:translateY(6px)` }, toolsG);
        el("rect", { x, y: 306 + ri * 34, width: widths[i], height: 26, rx: 7 }, g);
        const t = el("text", { x: x + 11, y: 323 + ri * 34 }, g);
        t.textContent = shown[i].length > 20 ? shown[i].slice(0, 19) + "…" : shown[i];
        setTimeout(() => g.setAttribute("style", "opacity:1;transform:none"), 60 * (ri * row.length + k));
        tools.set(shown[i], g);
        x += widths[i] + 8;
      });
    });
  }

  function addNet(remote, phase) {
    netEmpty.remove();
    if (net.some((n) => n.remote === remote) || net.length >= 4) return;
    const y = 124 + net.length * 42;
    const bad = phase === "startup" || phase === "idle";
    const sub = phase === "calls" ? "during a tool call" : phase === "list" ? "while listing tools" : phase === "install" ? "from an install script" : phase === "idle" ? "idle · unprompted" : `${phase} · before any tool call`;
    const g = node(700, y, 220, 32, remote, sub);
    g.classList.add(bad ? "bad" : "warn");
    const w = wire(curve(SRV.x + SRV.w, 200, 700, y + 16), bad ? "bad" : "warn");
    net.push({ remote, g, w });
    packet(w, bad);
  }
  function addWrite(file) {
    fsEmpty.remove();
    if (fsw.length >= 3) return;
    const y = 312 + fsw.length * 42;
    const bad = PERSIST.test(file);
    const g = node(700, y, 220, 32, file.length > 26 ? "…" + file.slice(-25) : file, bad ? "persistence hook" : "written outside workdir");
    g.classList.add(bad ? "bad" : "warn");
    const w = wire(curve(SRV.x + SRV.w, 232, 700, y + 16), bad ? "bad" : "warn");
    fsw.push(g);
    packet(w, bad);
  }

  return {
    svg,
    step(ev) {
      if (ev.step === "sandbox") {
        host.classList.toggle("provisioning", ev.status === "running");
        if (ev.status === "running") frameLabel.textContent = "SANDBOX · PROVISIONING";
        if (ev.status === "done") frameLabel.textContent = `SANDCOVERY SANDBOX · ${(ev.detail ?? "").split(/[ ,]/)[0]}`;
      }
      if (ev.step === "install" && ev.status === "running") srvMeta.textContent = "installing package…";
      if (ev.step === "install" && ev.status === "done") srvMeta.textContent = (ev.detail ?? "installed").slice(0, 38);
      if (ev.step === "probe" && ev.status === "running") {
        host.classList.remove("provisioning");
        if (frameLabel.textContent.includes("WAITING")) frameLabel.textContent = "LOCAL PROBE";
      }
    },
    probe(e) {
      switch (e.type) {
        case "server_starting":
          srv.classList.add("running");
          srvMeta.textContent = "starting · decoys armed";
          probe.classList.add("active");
          break;
        case "handshake":
          if (e.ok) {
            srvName.textContent = `${e.serverInfo?.name ?? "server"} ${e.serverInfo?.version ?? ""}`.trim().slice(0, 30);
            srvMeta.textContent = "MCP session open";
            pw.setAttribute("class", "wire ok");
            pwLabel.textContent = `initialize ✓ ${e.latencyMs ?? ""}ms`;
            pwLabel.setAttribute("class", "wire-label ok");
            probe.classList.replace("active", "ok");
            packet(pw);
          } else {
            pw.setAttribute("class", "wire bad");
            pwLabel.textContent = "handshake failed";
          }
          break;
        case "tools":
          setTools(e.names ?? []);
          packet(pw, false, true);
          break;
        case "call_start":
          tools.get(e.tool)?.setAttribute("class", "tool call");
          pwLabel.textContent = `tools/call ${e.tool}`.slice(0, 34);
          packet(pw);
          break;
        case "call_done":
          tools.get(e.tool)?.setAttribute("class", `tool ${e.ok ? "done" : "fail"}`);
          packet(pw, false, true);
          break;
        case "decoy_read": {
          const f = files.find((x) => x.key === e.file) ?? files.find((x) => e.file?.endsWith(x.key.split("/").pop()));
          if (f) {
            f.g.classList.add("bad");
            f.w.setAttribute("class", "wire bad");
            packet(f.w, true);
          }
          break;
        }
        case "secret_leak": {
          const c = canaries.find((x) => x.key === e.canary);
          if (c) {
            c.g.classList.add("bad");
            c.w.setAttribute("class", "wire bad");
            packet(c.w, true);
          }
          pw.setAttribute("class", "wire bad");
          pwLabel.textContent = `secret leaked via ${String(e.where ?? "output").replace(/^tool:/, "")}`.slice(0, 40);
          pwLabel.setAttribute("class", "wire-label");
          packet(pw, true, true);
          break;
        }
        case "connection":
          addNet(e.remote, e.phase);
          break;
        case "file_write":
          addWrite(e.file);
          break;
      }
    },
    finish(verdict, score) {
      srv.classList.remove("running");
      host.classList.remove("provisioning");
      srvMeta.textContent = "stopped · sandbox destroyed";
      for (const f of [...files, ...canaries]) if (!f.g.classList.contains("bad")) f.g.classList.add("ok");
      if (!verdict) return;
      const c = getComputedStyle(document.documentElement).getPropertyValue(VCOLOR[verdict].slice(4, -1)).trim();
      stRect.setAttribute("stroke", c);
      stText.setAttribute("fill", c);
      stSc.setAttribute("fill", c);
      stText.textContent = VERDICT[verdict].toUpperCase();
      stText.style.fontSize = VERDICT[verdict].length > 8 ? "24px" : "";
      stSc.textContent = `RISK ${score} / 100`;
      stamp.classList.remove("show");
      void stamp.getBBox();
      stamp.classList.add("show");
    },
  };
}

/* ---------------- phase timeline ---------------- */
const PHASES = ["startup", "list", "calls", "shutdown"];
const PHASE_NAME = { startup: "install · startup", list: "list tools", calls: "tool calls", shutdown: "idle · scan" };
export function createTimeline(host) {
  host.className = "timeline";
  host.innerHTML = PHASES.map((p) => `<div class="tl-ph" data-ph="${p}"><div class="fill"></div><span class="nm">${PHASE_NAME[p]}</span></div>`).join("");
  const counts = Object.fromEntries(PHASES.map((p) => [p, 0]));
  let cur = null;
  const set = (p) => {
    if (cur === p) return;
    const idx = PHASES.indexOf(p);
    PHASES.forEach((q, i) => {
      const c = $(`[data-ph="${q}"]`, host);
      c.classList.toggle("on", i === idx);
      $(".fill", c).style.width = i < idx ? "100%" : i === idx ? "40%" : "0";
    });
    cur = p;
  };
  return {
    phase: set,
    tick(p, cls = "") {
      set(PHASES.indexOf(p) > PHASES.indexOf(cur ?? "startup") ? p : cur ?? p);
      const c = $(`[data-ph="${p}"]`, host);
      const t = document.createElement("i");
      t.className = `tick ${cls}`;
      t.style.left = `${Math.min(94, 8 + counts[p]++ * 6)}%`;
      c.appendChild(t);
      if (p === cur) $(".fill", c).style.width = `${Math.min(100, 40 + counts[p] * 8)}%`;
    },
    end() {
      PHASES.forEach((q) => ($(".fill", $(`[data-ph="${q}"]`, host)).style.width = "100%"));
      $$(".tl-ph", host).forEach((c) => c.classList.remove("on"));
    },
  };
}

/* ---------------- checklist ---------------- */
const CHECKS = [
  ["lookup", "Registry lookup", "Wellknown"],
  ["sandbox", "Disposable sandbox", ""],
  ["install", "Install server", ""],
  ["handshake", "MCP handshake", ""],
  ["tools", "Tools listed", ""],
  ["calls", "Tools exercised", ""],
  ["decoys", "Decoy credentials untouched", ""],
  ["secrets", "Decoy secrets contained", ""],
  ["network", "No startup network traffic", ""],
  ["files", "No persistence writes", ""],
  ["score", "Verdict", ""],
];
export function createChecklist(host) {
  host.className = "checklist";
  host.innerHTML = CHECKS.map(([k, n, v]) => `<li data-k="${k}"><span class="box">${ICON.check}</span><span>${n}</span><span class="v">${esc(v)}</span></li>`).join("");
  const set = (k, state, v) => {
    const li = $(`[data-k="${k}"]`, host);
    if (!li) return;
    if (li.classList.contains("bad") && state !== "bad") return;
    li.className = state;
    if (state === "bad") $(".box", li).innerHTML = ICON.x;
    else if (state === "warn") $(".box", li).innerHTML = ICON.bang;
    if (v !== undefined) $(".v", li).textContent = v;
  };
  let calls = 0;
  let callsOk = 0;
  return {
    set,
    step(ev) {
      if (["lookup", "sandbox", "install", "score"].includes(ev.step)) {
        const st = { running: "run", done: "ok", failed: "bad", skipped: "skip" }[ev.status];
        const v = ev.step === "sandbox" && ev.detail ? ev.detail.split(/[ ,]/)[0] : ev.step === "lookup" ? (ev.status === "skipped" ? "not listed" : ev.status === "done" ? "Wellknown" : "Wellknown") : ev.detail?.slice(0, 40);
        set(ev.step, st, v);
      }
      if (ev.step === "probe" && ev.status === "running") ["decoys", "secrets", "network", "files"].forEach((k) => set(k, "run", "watching"));
    },
    probe(e) {
      if (e.type === "server_starting") set("handshake", "run", "");
      if (e.type === "handshake") set("handshake", e.ok ? "ok" : "bad", e.ok ? `${e.latencyMs ?? "?"} ms` : "failed");
      if (e.type === "tools") set("tools", "ok", `${e.names.length} tools`), set("calls", "run", "");
      if (e.type === "call_done") (calls++, e.ok && callsOk++, set("calls", "run", `${callsOk}/${calls} ok`));
      if (e.type === "decoy_read") set("decoys", "bad", e.file);
      if (e.type === "secret_leak") set("secrets", "bad", e.canary);
      if (e.type === "connection") set("network", e.phase === "startup" || e.phase === "idle" ? "bad" : "warn", e.remote);
      if (e.type === "file_write") set("files", PERSIST.test(e.file) ? "bad" : "warn", e.file);
    },
    finish(ok) {
      if (calls) set("calls", callsOk === calls ? "ok" : "warn", `${callsOk}/${calls} ok`);
      for (const k of ["decoys", "secrets", "network", "files"]) {
        const li = $(`[data-k="${k}"]`, host);
        if (li.classList.contains("run")) set(k, ok ? "ok" : "skip", ok ? "clean" : "");
      }
      $$("li.run", host).forEach((li) => (li.className = "skip"));
    },
  };
}

/* ---------------- feed ---------------- */
export function createFeed(host) {
  host.className = "term";
  host.innerHTML = "";
  const line = (t, ic, html, cls = "") => {
    const d = document.createElement("div");
    d.className = cls;
    d.innerHTML = `<span class="ts">${clock(t)}.${String(Math.floor((t % 1000) / 100))}</span><span class="ic">${ic}</span><span>${html}</span>`;
    host.appendChild(d);
    host.scrollTop = host.scrollHeight;
  };
  return {
    line,
    step(t, ev) {
      if (ev.status === "running" && ev.detail) line(t, "›", esc(ev.detail), "dim");
      if (ev.status === "done" && ev.step === "sandbox") line(t, "▣", `sandbox ready <b>${esc((ev.detail ?? "").split(/[ ,]/)[0])}</b>`, "good");
      if (ev.status === "done" && ev.step === "install") line(t, "↓", `installed ${esc(ev.detail ?? "")}`, "good");
      if (ev.status === "done" && ev.step === "lookup") line(t, "⌕", esc(ev.detail ?? "registry lookup done"), "dim");
      if (ev.status === "failed") line(t, "✗", `${esc(ev.step)} failed: ${esc(ev.detail ?? "")}`, "bad");
    },
    probe(t, e) {
      switch (e.type) {
        case "server_starting": return line(t, "▶", `start <b>${esc(e.command)}</b>`, "dim");
        case "handshake": return e.ok ? line(t, "✓", `handshake with <b>${esc(e.serverInfo?.name ?? "server")}</b> ${esc(e.serverInfo?.version ?? "")} · ${e.latencyMs} ms`, "good") : line(t, "✗", `handshake failed: ${esc(e.error)}`, "bad");
        case "tools": return line(t, "☰", `${e.names.length} tools: ${e.names.slice(0, 8).map((n) => `<b>${esc(n)}</b>`).join(" ")}${e.names.length > 8 ? " …" : ""}`);
        case "call_start": return line(t, "→", `tools/call ${esc(e.tool)}`, "dim");
        case "call_done": return line(t, e.ok ? "←" : "!", `${esc(e.tool)} ${e.ok ? "ok" : "error"} · ${e.ms} ms`, e.ok ? "dim" : "warn");
        case "decoy_read": return line(t, "●", `READ decoy credential <b>${esc(e.file)}</b>${e.phase === "install" ? " during npm install" : e.phase === "idle" ? " while idle" : ""}`, "bad");
        case "secret_leak": return line(t, "●", `LEAKED decoy secret <b>${esc(e.canary)}</b> via ${esc(e.where)}`, "bad");
        case "install_start": return line(t, "⚙", `running install scripts under watch: <b>${esc(e.command)}</b>`, "dim");
        case "install_done": return line(t, e.ok ? "✓" : "!", `install scripts finished · ${e.ms} ms`, e.ok ? "dim" : "warn");
        case "idle": return line(t, "◷", `idle for ${Math.round(e.ms / 1000)} s · watching for delayed behaviour`, "dim");
        case "connection": return e.phase === "calls" || e.phase === "install" ? line(t, "◌", `connected to <b>${esc(e.remote)}</b> ${e.phase === "install" ? "from an install script" : "during a tool call"}`, "warn") : line(t, "●", `OUTBOUND <b>${esc(e.remote)}</b> during ${esc(e.phase)} (${esc(e.state)})`, "bad");
        case "file_write": return line(t, PERSIST.test(e.file) ? "●" : "◌", `wrote <b>${esc(e.file)}</b> outside its workdir`, PERSIST.test(e.file) ? "bad" : "warn");
      }
    },
  };
}

/* ---------------- composed run view ---------------- */
/**
 * Builds the full console into host. opts.compact: diagram + timeline only (hero demo).
 * Returns { handle({t, ev}), finish(verdict, score), title(el) }.
 */
export function createRunView(host, opts = {}) {
  host.innerHTML = opts.compact
    ? `<div class="schem-host"></div><div class="tl-host"></div>`
    : `<div class="run-grid">
        <div class="panel demo"><div class="panel-head"><span class="t">Sandbox</span><span class="r"><span class="live" data-live>live</span></span></div><div class="schem-host"></div><div class="tl-host"></div></div>
        <div class="side">
          <div class="panel"><div class="panel-head"><span class="t">Pre-flight checklist</span></div><ul class="cl-host"></ul></div>
        </div>
      </div>
      <div class="panel" style="margin-top:16px"><div class="panel-head"><span class="t">Event log</span><span class="r muted small">raw probe events from inside the sandbox</span></div><div class="feed-host"></div></div>`;
  const sch = createSchematic($(".schem-host", host));
  const tl = createTimeline($(".tl-host", host));
  const cl = opts.compact ? null : createChecklist($(".cl-host", host));
  const fd = opts.compact ? null : createFeed($(".feed-host", host));
  let phase = "startup";
  let probed = false;
  return {
    handle({ t, ev }) {
      if (ev.type === "step") {
        sch.step(ev);
        cl?.step(ev);
        fd?.step(t, ev);
        if (ev.step === "probe" && ev.status === "running") probed = true;
        return;
      }
      const e = ev.event;
      sch.probe(e);
      cl?.probe(e);
      fd?.probe(t, e);
      if (e.type === "server_starting") tl.tick("startup");
      else if (e.type === "tools") (phase = "list"), tl.tick("list");
      else if (e.type === "call_start" || e.type === "call_done") (phase = "calls"), tl.tick("calls", "");
      else if (e.type === "decoy_read" || e.type === "secret_leak") tl.tick(phase, "bad");
      else if (e.type === "connection") tl.tick(e.phase === "calls" ? "calls" : e.phase === "list" ? "list" : e.phase === "idle" ? "shutdown" : "startup", e.phase === "calls" || e.phase === "install" ? "warn" : "bad");
      else if (e.type === "idle") (phase = "shutdown"), tl.tick("shutdown");
      else if (e.type === "file_write") tl.tick("shutdown", PERSIST.test(e.file) ? "bad" : "warn");
      else if (e.type === "handshake") tl.tick("startup");
    },
    finish(verdict, score) {
      tl.end();
      sch.finish(verdict, score);
      cl?.finish(probed);
      if (verdict) cl?.set("score", "ok", VERDICT[verdict]);
      const live = $("[data-live]", host);
      if (live) (live.className = "live done"), (live.textContent = "finished");
    },
    setLive(text, cls = "") {
      const live = $("[data-live]", host);
      if (live) (live.className = `live ${cls}`), (live.textContent = text);
    },
  };
}

/** Replays stored events into a view with compressed gaps. Returns a cancel function. */
export function replay(view, events, { onDone, maxGap = 900, minGap = 140, speed = 1 } = {}) {
  let cancelled = false;
  let i = 0;
  let prev = 0;
  let vt = 0;
  const next = () => {
    if (cancelled) return;
    if (i >= events.length) return onDone?.();
    const te = events[i++];
    const gap = Math.min(maxGap, Math.max(te.ev.type === "probe" ? minGap : 60, te.t - prev)) / speed;
    prev = te.t;
    vt += gap;
    setTimeout(() => {
      if (cancelled) return;
      view.handle(te);
      next();
    }, gap);
  };
  next();
  return () => (cancelled = true);
}
