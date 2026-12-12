import { $, $$, api, ago, esc, ICON, VCOLOR, VERDICT, copy, countUp, glow, reveal, shortTarget } from "./util.js";
import { createRunView, replay } from "./schematic.js";

const EXAMPLES = [
  ["fixture:evil", "malicious demo", "bad"],
  ["fixture:attack-phone-home", "phones home", "bad"],
  ["npm:@modelcontextprotocol/server-memory", "official", "ok"],
  ["npm:@modelcontextprotocol/server-everything", "official", ""],
];

export async function startCheck(target, go, { fresh = false } = {}) {
  const body = await api(`/api/check${fresh ? "?fresh=1" : ""}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ target }) });
  if (body.reportId) go(`/r/${body.reportId}`);
  else go(`/run/${body.jobId}?t=${encodeURIComponent(target)}`);
}

export function stripHtml(r) {
  const c = VCOLOR[r.verdict];
  const fl = r.flags.length
    ? r.flags.slice(0, 3).map((f) => `<span>${esc(f)}</span>`).join("") + (r.flags.length > 3 ? `<span class="more">+${r.flags.length - 3}</span>` : "")
    : `<span class="none">no critical or high findings</span>`;
  return `<a class="strip rv" href="/r/${esc(r.id)}" data-nav style="--c:${c}">
    <span class="bar"></span>
    <div style="min-width:0"><div class="tg" title="${esc(r.target)}">${esc(shortTarget(r.target))}</div><div class="sv">${esc(r.server ? `${r.server.name} ${r.server.version ?? ""}` : r.mode === "remote" ? "remote endpoint" : "—")} · ${esc(r.mode === "sandbox" ? "sandbox run" : r.mode)}</div></div>
    <div class="fl">${fl}</div>
    <div class="pl"><span class="pill ${esc(r.verdict)}">${VERDICT[r.verdict]}</span></div>
    <div class="sc">${r.score}<small>RISK</small></div>
    <div class="wh">${ago(r.createdAt)}${r.replay ? `<span class="rp">▶ replay</span>` : ""}</div>
  </a>`;
}

export function renderHome(app, go) {
  let mode = "check";
  let cancelReplay = null;
  let loopTimer = null;
  app.innerHTML = `
  <div class="wrap">
    <section class="hero">
      <div class="hero-c">
        <a class="announce rv" href="/lab" data-nav><span class="new">New</span><span>Attack lab: <b id="annCaught">10/10</b> techniques caught in real sandboxes</span>${ICON.arrow.replace("<svg", '<svg width="13" height="13"')}</a>
        <h1 class="display rv" style="--d:.06s">Check every MCP server.<br><em>Before your agent trusts it.</em></h1>
        <p class="lede rv" style="--d:.12s">Preflight runs an MCP server in a disposable <a href="https://www.sandcovery.com" target="_blank" rel="noopener">Sandcovery</a> sandbox baited with decoy credentials, watches every file it opens and every connection it makes, reads its tools for hidden instructions, checks its <a href="https://wellknown.network" target="_blank" rel="noopener">Wellknown</a> record, and hands back a verdict with evidence.</p>
        <div class="console spot rv" style="--d:.18s">
          <div class="console-in">
            <div class="tabs" role="tablist">
              <button class="on" data-mode="check" role="tab">Check a server</button>
              <button data-mode="find" role="tab">Find a server</button>
            </div>
            <form id="form" autocomplete="off">
              <span class="prompt">preflight ›</span>
              <input id="q" spellcheck="false" aria-label="Target" placeholder="npm:@modelcontextprotocol/server-memory">
              <button class="btn primary" id="goBtn" type="submit">Run preflight <kbd>↵</kbd></button>
            </form>
            <div class="console-foot" id="chips">
              <span class="lbl">Try</span>
              ${EXAMPLES.map(([t, tag, c]) => `<button class="chip" data-t="${esc(t)}">${esc(shortTarget(t))}${tag ? ` <span class="tag ${c === "ok" ? "ok" : c ? "" : "ok"}">${esc(tag)}</span>` : ""}</button>`).join("")}
            </div>
            <div class="err-line" id="err" hidden></div>
          </div>
        </div>
        <div class="hero-sub rv" style="--d:.24s"><span><i class="ok"></i>Deterministic rules, no LLM</span><span><i class="ok"></i>Fresh sandbox per run</span><span><i class="ok"></i>Works as an MCP server</span></div>
      </div>
      <div id="found" class="results"></div>

      <div class="panel demo rv" style="--d:.24s">
        <div class="panel-head">
          <span class="live replay" id="demoLive">replay</span>
          <span class="tgt" id="demoTarget">loading a recorded sandbox run…</span>
          <span class="r"><a class="btn ghost" id="demoOpen" href="#" data-nav style="height:30px;font-size:13px">Open report ${ICON.arrow.replace("<svg", '<svg width="14" height="14"')}</a></span>
        </div>
        <div id="demo"></div>
      </div>
    </section>

    <section class="block">
      <div class="stats rv" id="stats">
        <div class="stat" style="--c:var(--bad)"><b id="sCaught">–</b><span>attack techniques caught in the lab</span></div>
        <div class="stat" style="--c:var(--safe)"><b id="sClean">–</b><span>official servers passed clean</span></div>
        <div class="stat"><b id="sRuns">–</b><span>real sandbox runs recorded</span></div>
        <div class="stat" style="--c:var(--info)"><b>0</b><span>LLM calls in the verdict. Same facts, same answer.</span></div>
      </div>
    </section>

    <section class="block">
      <div class="sec-head">
        <div><span class="eyebrow">Flight log</span><h2 class="h2" style="margin-top:14px">Recently checked</h2><p>Every report links to its evidence. Runs marked replay can be watched back event by event.</p></div>
        <a class="btn" href="/lab" data-nav>Open the attack lab ${ICON.arrow.replace("<svg", '<svg width="14" height="14"')}</a>
      </div>
      <div class="strips" id="gallery"></div>
    </section>

    <section class="block" id="how">
      <div class="sec-head"><div><span class="eyebrow">How a check works</span><h2 class="h2" style="margin-top:14px">Five stages. <em>No guessing.</em></h2></div></div>
      <div class="pipe">
        ${[
          ["01", "Look up", "Find the server in the Wellknown index: owner verification, uptime history, recent tool or hidden-text changes.", "Wellknown", `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5" stroke-linecap="round"/></svg>`],
          ["02", "Isolate", "A fresh sandbox per run, destroyed afterwards. The server gets its own HOME full of decoy SSH, AWS and GitHub credentials.", "Sandcovery", ICON.shield],
          ["03", "Run", "Install the package, open an MCP session, list its tools and call each one with schema-valid inputs.", "MCP stdio", `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M7 5l12 7-12 7z"/></svg>`],
          ["04", "Watch", "Decoy reads, connections from the server's own processes, writes outside its folder, secrets in output, injected instructions.", "/proc + FIFO decoys", `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/></svg>`],
          ["05", "Score", "A fixed rule table turns observations into points and a verdict. Anything unobserved is reported as unknown, never as safe.", "rules.ts", `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 19h16M7 15v-4M12 15V7M17 15v-6"/></svg>`],
        ]
          .map(([n, h, p, by, ic], i) => `<div class="st rv" style="--d:${i * 0.07}s"><div class="ic">${ic}</div><div class="n">${n}</div><h3>${h}</h3><p>${p}</p><span class="by">${by}</span></div>`)
          .join("")}
      </div>
    </section>

    <section class="block">
      <div class="panel cta rv">
        <div class="l">
          <span class="eyebrow">Built for agents</span>
          <h2 class="h2" style="margin-top:14px">Your agent checks first. <em>Then connects.</em></h2>
          <p>Preflight is an MCP server. Before connecting to anything new, an agent calls <code>discover_servers</code>, then <code>preflight_check</code>, and refuses anything marked avoid. Watch it happen live.</p>
          <a class="btn primary" href="/agent" data-nav>Watch the agent demo ${ICON.arrow.replace("<svg", '<svg width="14" height="14"')}</a>
        </div>
        <div class="r">
          <div class="codeblock" id="cb1"><span class="c"># Claude Code, local stdio</span>
<span class="k">claude mcp add</span> preflight <span class="s">-e SANDCOVERY_API_KEY=ak_…</span> \\
  -- npx -y github:DannyTrillion/preflight-mcp<button class="btn cp" data-copy="claude mcp add preflight -e SANDCOVERY_API_KEY=ak_... -- npx -y github:DannyTrillion/preflight-mcp">Copy</button></div>
          <div class="codeblock"><span class="c"># or this hosted server, Streamable HTTP</span>
<span class="k">claude mcp add</span> --transport http preflight <span class="s">${esc(location.origin)}/mcp</span><button class="btn cp" data-copy="claude mcp add --transport http preflight ${esc(location.origin)}/mcp">Copy</button></div>
        </div>
      </div>
    </section>
  </div>`;

  const q = $("#q", app);
  const goBtn = $("#goBtn", app);
  const err = $("#err", app);
  const showErr = (m) => ((err.textContent = m), (err.hidden = !m));
  const setMode = (m) => {
    mode = m;
    $$(".tabs button", app).forEach((b) => b.classList.toggle("on", b.dataset.mode === m));
    q.placeholder = m === "check" ? "npm:@modelcontextprotocol/server-memory" : "e.g. read PDF invoices, weather, github issues";
    goBtn.innerHTML = m === "check" ? `Run preflight <kbd>↵</kbd>` : `Search <kbd>↵</kbd>`;
    $("#chips", app).hidden = m !== "check";
    if (m === "check") $("#found", app).innerHTML = "";
    q.focus();
  };
  $$(".tabs button", app).forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
  const check = async (target, fresh) => {
    showErr("");
    goBtn.disabled = true;
    try {
      await startCheck(target, go, { fresh });
    } catch (e) {
      showErr(e.message);
    } finally {
      goBtn.disabled = false;
    }
  };
  $$("#chips .chip", app).forEach((b) => b.addEventListener("click", () => ((q.value = b.dataset.t), check(b.dataset.t))));
  $("#form", app).addEventListener("submit", (e) => {
    e.preventDefault();
    const v = q.value.trim();
    if (!v) return;
    if (mode === "find") return discover(v);
    check(/^(@[\w.-]+\/)?[\w.-]+$/.test(v) && v.includes("/") ? `npm:${v}` : v);
  });
  $$("[data-copy]", app).forEach((b) => b.addEventListener("click", () => copy(b.dataset.copy)));

  async function discover(need) {
    showErr("");
    const box = $("#found", app);
    box.innerHTML = `<div class="res-row"><div class="muted">Searching the Wellknown index for “${esc(need)}”…</div></div>`;
    try {
      const { results } = await api(`/api/discover?q=${encodeURIComponent(need)}`);
      if (!results.length) return (box.innerHTML = `<div class="res-row"><div class="muted">No MCP servers found for “${esc(need)}”.</div></div>`);
      box.innerHTML = results
        .map(
          (x, i) => `<div class="res-row" style="animation-delay:${i * 0.04}s"><div style="min-width:0">
            <div class="nm">${esc(x.name)} <span class="pill ${x.status === "up" ? "safe_to_connect" : x.status === "down" ? "avoid" : "neutral"}">${esc(x.status)}</span>${x.claimed ? `<span class="pill safe_to_connect">verified owner</span>` : ""}</div>
            <div class="sm">${esc(x.summary ?? "")}</div>
            <div class="mt">${esc(x.endpoint ?? x.handle)}${x.downloads ? ` · ${x.downloads.toLocaleString()} downloads/week` : ""}</div></div>
            <button class="btn primary" data-h="${esc(x.handle)}">Preflight it</button></div>`,
        )
        .join("");
      $$("[data-h]", box).forEach((b) => b.addEventListener("click", () => check(b.dataset.h)));
    } catch (e) {
      box.innerHTML = `<div class="res-row"><div class="err-line">Wellknown search failed: ${esc(e.message)}</div></div>`;
    }
  }

  // gallery + stats
  api("/api/reports")
    .then(({ reports }) => {
      $("#gallery", app).innerHTML = reports.length ? reports.slice(0, 8).map(stripHtml).join("") : `<div class="empty">No checks yet. Try one above.</div>`;
      reveal(app);
      glow(app);
    })
    .catch(() => ($("#gallery", app).innerHTML = `<div class="empty">Could not load recent checks.</div>`));
  api("/api/lab")
    .then(({ totals }) => {
      const sc = $("#sCaught", app), cl = $("#sClean", app), rn = $("#sRuns", app);
      $("#annCaught", app).textContent = `${totals.caught}/${totals.attacks}`;
      sc.innerHTML = `<span>0</span><small> / ${totals.attacks}</small>`;
      cl.innerHTML = `<span>0</span><small> / ${totals.controls}</small>`;
      const io = new IntersectionObserver(([e]) => {
        if (!e.isIntersecting) return;
        countUp($("span", sc), totals.caught);
        countUp($("span", cl), totals.clean);
        countUp(rn, totals.reports);
        io.disconnect();
      });
      io.observe($("#stats", app));
    })
    .catch(() => {});

  // hero demo: replay the latest recorded run of the malicious fixture, on a loop
  (async () => {
    try {
      const { reports } = await api("/api/reports?all=1");
      const pick = reports.find((r) => r.target === "fixture:evil" && r.replay) ?? reports.find((r) => r.replay);
      if (!pick) return ($("#demoTarget", app).textContent = "no recorded runs yet");
      const s = await api(`/api/reports/${pick.id}`);
      $("#demoTarget", app).textContent = `${s.target} · ${s.report.checked.server?.name ?? ""} · real sandbox run, ${Math.round((s.durationMs ?? 0) / 1000)}s compressed`;
      $("#demoOpen", app).setAttribute("href", `/r/${s.id}`);
      const play = () => {
        if (!document.body.contains(app) || !$("#demo", app)) return;
        const view = createRunView($("#demo", app), { compact: true });
        cancelReplay = replay(view, s.events, {
          maxGap: 700,
          onDone: () => {
            view.finish(s.report.verdict, s.report.score);
            loopTimer = setTimeout(play, 6000);
          },
        });
      };
      play();
    } catch {
      $("#demoTarget", app).textContent = "could not load the recorded run";
    }
  })();

  reveal(app);
  setTimeout(() => q.focus({ preventScroll: true }), 300);
  return () => {
    cancelReplay?.();
    clearTimeout(loopTimer);
  };
}
