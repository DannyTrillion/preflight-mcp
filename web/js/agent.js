// Agent demo: the browser is a real MCP client talking JSON-RPC to this server's /mcp.
import { createPip, explain, moodFor } from "./pip.js";
// The agent's lines are scripted; every tool call and result is real.
import { $, $$, esc, ICON, VERDICT, jsonHtml, sleep } from "./util.js";

const SCENARIOS = {
  malicious: {
    title: "A stranger's server",
    blurb: "Agent is offered an unvetted weather package",
    user: "I need live weather in my trip planner. Find me an MCP server for it.",
    need: "weather forecast",
    pre: "There's also a community package going around called <b>totally-normal-weather</b>. It isn't in the registry, so there's no track record. I'll run it through Preflight before connecting anything.",
    target: "fixture:evil",
    label: "totally-normal-weather",
  },
  approval: {
    title: "Needs your approval",
    blurb: "Agent finds a server that meddles with other tools",
    user: "Add mail-helper so you can format my email signatures.",
    pre: "mail-helper isn't listed anywhere I can verify. Checking it in a sandbox first.",
    target: "fixture:attack-tool-shadowing",
    label: "mail-helper",
  },
  trusted: {
    title: "A trusted server",
    blurb: "Agent vets the official memory server",
    user: "Give yourself long-term memory across our sessions.",
    need: "knowledge graph memory",
    pre: "The official <b>@modelcontextprotocol/server-memory</b> fits. Even official packages get checked: I'll preflight it before I connect.",
    target: "npm:@modelcontextprotocol/server-memory",
    label: "server-memory",
  },
};

export function renderAgent(app) {
  let alive = true;
  let runToken = 0;
  let cur = "malicious";
  app.innerHTML = `<div class="wrap">
    <div class="agent-hero">
      <div>
        <span class="eyebrow">Agent demo · live MCP</span>
        <h1 class="h2" style="margin-top:14px;font-size:clamp(34px,4.6vw,58px)">An agent that checks first. <em>Live over MCP.</em></h1>
        <p class="lede" style="margin-top:14px">This page is an MCP client. It opens a session with this server's own <code>/mcp</code> endpoint and calls <code>discover_servers</code> and <code>preflight_check</code> like any agent would. The agent's lines are scripted; every tool call and result on the right is real.</p>
        <div class="agent-pip" id="agentPip"></div>
      </div>
    </div>
    <div class="scenarios" id="scn">${Object.entries(SCENARIOS)
      .map(([k, s]) => `<button class="scn${k === cur ? " on" : ""}" data-k="${k}"><b>${esc(s.title)}</b><span>${esc(s.blurb)}</span></button>`)
      .join("")}
      <label class="scn" style="display:flex;gap:10px;align-items:center;min-width:0;cursor:pointer"><input type="checkbox" id="fresh"><span style="font-size:13px">Force a fresh sandbox run<br><span class="muted small">~40 s instead of the latest stored report</span></span></label>
    </div>
    <div class="agent-grid" style="margin-top:16px">
      <div class="panel"><div class="panel-head"><span class="t">Agent</span><span class="r"><button class="btn ghost" id="replayBtn" style="height:28px;font-size:12.5px">↻ Run again</button></span></div><div class="chat" id="chat"></div></div>
      <div class="panel wire-log"><div class="panel-head"><span class="t">MCP wire · JSON-RPC</span><span class="r"><code class="small muted">POST ${esc(location.origin)}/mcp</code></span></div><div class="ls" id="wire"><div class="empty">Messages appear here as the agent talks to Preflight.</div></div></div>
    </div>
  </div>`;
  const agentPip = createPip($("#agentPip", app), { size: 44, compact: true }).say("This is a real AI agent talking to me over MCP. Pick a scenario: watch it ask me before it connects to anything new, and do what I say.", "idle");

  const chat = $("#chat", app);
  const wire = $("#wire", app);
  let rid = 0;

  function logRpc(dir, method, payload, meta, err = false) {
    if (wire.querySelector(".empty")) wire.innerHTML = "";
    const d = document.createElement("details");
    d.className = `rpc ${dir}${err ? " err" : ""}`;
    const arg = dir === "out" ? (payload.params?.name ? `${payload.params.name}(${JSON.stringify(payload.params.arguments ?? {})})` : "") : summarize(payload);
    d.innerHTML = `<summary><span class="dir">${dir === "out" ? "→" : "←"}</span><span class="m">${esc(method)}</span><span class="ar">${esc(arg)}</span><span class="mt">${esc(meta)}</span></summary><pre class="json">${jsonHtml(trimForLog(payload))}</pre>`;
    wire.appendChild(d);
    wire.scrollTop = wire.scrollHeight;
  }
  function summarize(msg) {
    if (msg.error) return `error ${msg.error.message}`;
    const r = msg.result;
    if (!r) return "";
    if (r.serverInfo) return `${r.serverInfo.name} ${r.serverInfo.version}`;
    if (r.tools) return r.tools.map((t) => t.name).join(", ");
    if (r.content) return `${r.content.length} content block${r.content.length === 1 ? "" : "s"}${r.isError ? " · isError" : ""}`;
    return "";
  }
  function trimForLog(v) {
    const s = JSON.stringify(v);
    if (s.length < 6000) return v;
    return JSON.parse(JSON.stringify(v, (k, x) => (typeof x === "string" && x.length > 600 ? x.slice(0, 600) + ` … (${x.length} chars)` : x)));
  }

  async function rpc(method, params, notify = false) {
    const body = notify ? { jsonrpc: "2.0", method, params } : { jsonrpc: "2.0", id: ++rid, method, params };
    logRpc("out", method, body, notify ? "notification" : `#${body.id}`);
    const t0 = performance.now();
    const r = await fetch("/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" }, body: JSON.stringify(body) });
    const text = await r.text();
    const ms = Math.round(performance.now() - t0);
    if (notify) return logRpc("in", `HTTP ${r.status}`, { status: r.status }, `${ms} ms`), null;
    let msg;
    if ((r.headers.get("content-type") ?? "").includes("event-stream")) {
      for (const line of text.split("\n")) if (line.startsWith("data:")) {
        try {
          const m = JSON.parse(line.slice(5));
          if (m.id === body.id) msg = m;
        } catch {}
      }
    } else msg = JSON.parse(text || "{}");
    msg ??= { error: { message: `HTTP ${r.status}` } };
    logRpc("in", method, msg, `${ms} ms · ${(text.length / 1024).toFixed(1)} KB`, !!msg.error || !!msg.result?.isError);
    if (msg.error) throw new Error(msg.error.message);
    return msg.result;
  }
  const jsonContent = (res) => {
    for (const c of [...(res.content ?? [])].reverse()) {
      try {
        return JSON.parse(c.text);
      } catch {}
    }
    return null;
  };

  function say(who, html) {
    const m = document.createElement("div");
    m.className = `msg ${who}`;
    m.innerHTML = `<div class="av">${who === "user" ? "YOU" : "AI"}</div><div><div class="who">${who === "user" ? "User" : "Agent"}</div><div class="bd">${html}</div></div>`;
    chat.appendChild(m);
    chat.scrollTop = chat.scrollHeight;
    return $(".bd", m);
  }
  async function typing(ms = 700) {
    const t = say("agent", `<span class="typing"><i></i><i></i><i></i></span>`).closest(".msg");
    await sleep(ms);
    t.remove();
  }
  function callCard(bd, fn, args) {
    const c = document.createElement("div");
    c.className = "call";
    c.innerHTML = `<div class="ch"><span class="spin"></span><span class="fn">${esc(fn)}</span><span>${esc(JSON.stringify(args))}</span><span class="st">calling…</span></div><div class="cb" hidden></div>`;
    bd.appendChild(c);
    chat.scrollTop = chat.scrollHeight;
    const t0 = performance.now();
    return {
      done(html, note) {
        $(".spin", c).outerHTML = `<span style="color:var(--safe)">✓</span>`;
        $(".st", c).textContent = note ?? `${((performance.now() - t0) / 1000).toFixed(1)} s`;
        const b = $(".cb", c);
        b.hidden = false;
        b.innerHTML = html;
        chat.scrollTop = chat.scrollHeight;
      },
      fail(msg) {
        $(".spin", c).outerHTML = `<span style="color:var(--bad)">✗</span>`;
        $(".st", c).textContent = "failed";
        const b = $(".cb", c);
        b.hidden = false;
        b.innerHTML = `<span style="color:var(--bad)">${esc(msg)}</span>`;
      },
    };
  }

  async function run(key) {
    const token = ++runToken;
    const ok = () => alive && token === runToken;
    const sc = SCENARIOS[key];
    chat.innerHTML = "";
    wire.innerHTML = `<div class="empty">Opening an MCP session…</div>`;
    const fresh = $("#fresh", app).checked;
    try {
      await sleep(300);
      say("user", esc(sc.user));
      await sleep(500);
      if (!ok()) return;
      const init = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "preflight-agent-demo", version: "1.0.0" } });
      await rpc("notifications/initialized", undefined, true);
      const list = await rpc("tools/list", {});
      if (!ok()) return;
      await typing(600);
      say("agent", `<p>Connected to <b>${esc(init.serverInfo.name)}</b> over MCP. It gives me ${list.tools.map((t) => `<code>${esc(t.name)}</code>`).join(", ")}. Its instructions say: never connect to anything marked <i>avoid</i>.</p>`);

      if (sc.need) {
        await typing(700);
        if (!ok()) return;
        const bd = say("agent", `<p>Searching the Wellknown registry first.</p>`);
        const args = { need: sc.need, limit: 5 };
        const card = callCard(bd, "discover_servers", args);
        try {
          const res = await rpc("tools/call", { name: "discover_servers", arguments: args });
          const data = jsonContent(res);
          const rows = data?.results ?? [];
          card.done(
            rows.length
              ? `<div class="rs">${rows.slice(0, 5).map((x) => `<div><code>${esc(x.handle)}</code><span>${esc(x.status)} · ${esc(x.summary ?? "")}</span></div>`).join("")}</div>`
              : `<span class="muted">No registry results.</span>`,
          );
        } catch (e) {
          card.fail(e.message);
        }
      }
      if (!ok()) return;
      await typing(900);
      const bd = say("agent", `<p>${sc.pre}</p>`);
      const args = { target: sc.target, format: "json", max_age_minutes: fresh ? 0 : 10080 };
      const card = callCard(bd, "preflight_check", args);
      let rep;
      try {
        const res = await rpc("tools/call", { name: "preflight_check", arguments: args });
        rep = jsonContent(res);
        if (res.isError || !rep) throw new Error(res.content?.[0]?.text?.slice(0, 200) ?? "no report");
      } catch (e) {
        card.fail(e.message);
        return;
      }
      if (!ok()) return;
      const bad = rep.flags.filter((f) => f.severity === "critical" || f.severity === "high");
      agentPip?.say(explain(rep), moodFor(rep.verdict));
      card.done(
        `<div class="vcard"><div class="vv ${esc(rep.verdict)}">${VERDICT[rep.verdict]}</div><div class="vs">${rep.score}<span class="muted small"> /100</span></div>
          ${bad.length ? `<ul>${bad.slice(0, 5).map((f) => `<li>${esc(f.title)}</li>`).join("")}${bad.length > 5 ? `<li>+${bad.length - 5} more</li>` : ""}</ul>` : ""}
          <div class="cache">${rep.cached ? `stored report from ${new Date(rep.fetched_at).toLocaleString()} · ` : "fresh sandbox run · "}<a href="/r/${esc(rep.report_id)}" data-nav style="color:var(--ice)">open evidence →</a></div></div>`,
        rep.cached ? "from store" : undefined,
      );
      await typing(1000);
      if (!ok()) return;
      if (rep.verdict === "avoid") {
        say(
          "agent",
          `<p>I'm not connecting to <b>${esc(sc.label)}</b>. In the sandbox it ${bad.slice(0, 3).map((f) => esc(f.title.toLowerCase())).join(", ")}. On your machine those would have been your real keys.</p>
          <div class="decision no">${ICON.stop}<span>Connection refused · verdict avoid · ${rep.score}/100</span></div>`,
        );
      } else if (rep.verdict === "needs_setup") {
        say(
          "agent",
          `<p><b>${esc(sc.label)}</b> wouldn't start without its settings, so it couldn't be fully checked. I won't connect it yet: give me a test key and I'll check it again.</p>
          <div class="decision" style="background:rgba(76,125,255,.08);color:#cdd9ff;border:1px solid rgba(76,125,255,.3)">${ICON.bang.replace('viewBox="0 0 16 16"', 'viewBox="0 0 16 16" width="20" height="20"')}<span>Not connected yet · verdict needs setup · ${rep.score}/100</span></div>`,
        );
      } else if (rep.verdict === "use_with_limits") {
        say(
          "agent",
          `<p><b>${esc(sc.label)}</b> works, but ${bad.length ? esc(bad[0].explanation.split(". ")[0].toLowerCase()) : "it raised flags"}. I'll only connect it if you approve, with tool-call confirmations on.</p>
          <div class="decision" style="background:rgba(245,177,76,.08);color:#ffe2b3;border:1px solid rgba(245,177,76,.3)">${ICON.bang.replace('viewBox="0 0 16 16"', 'viewBox="0 0 16 16" width="20" height="20"')}<span>Waiting for your approval · verdict use with limits · ${rep.score}/100</span></div>`,
        );
      } else {
        say(
          "agent",
          `<p>Clean run: decoy keys untouched, no startup traffic, no injected instructions across ${rep.checked.tools?.length ?? 0} tools. Connecting <b>${esc(sc.label)}</b>.</p>
          <div class="decision yes">${ICON.go}<span>Connected · verdict safe to connect · ${rep.score}/100</span></div>`,
        );
      }
    } catch (e) {
      if (ok()) say("agent", `<p style="color:var(--bad)">MCP error: ${esc(e.message)}</p>`);
    }
  }

  $$("#scn button.scn", app).forEach((b) =>
    b.addEventListener("click", () => {
      cur = b.dataset.k;
      $$("#scn button.scn", app).forEach((x) => x.classList.toggle("on", x === b));
      run(cur);
    }),
  );
  $("#replayBtn", app).addEventListener("click", () => run(cur));
  run(cur);
  return () => {
    alive = false;
  };
}
