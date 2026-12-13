import { $, $$, api, ago, esc, ICON, VCOLOR, VERDICT, copy, countUp, glow, reveal, shortTarget } from "./util.js";
import { createPlayer, tiltOnScroll, stackCards } from "./player.js";
import { createPip } from "./pip.js";

const EXAMPLES = [
  ["fixture:evil", "malicious demo", "bad"],
  ["fixture:attack-phone-home", "phones home", "bad"],
  ["npm:@modelcontextprotocol/server-memory", "official", "ok"],
  ["npm:@modelcontextprotocol/server-everything", "official", ""],
  ["pypi:mcp-server-fetch", "python", "ok"],
];

export async function startCheck(target, go, { fresh = false, token = "" } = {}) {
  const body = await api(`/api/check${fresh || token ? "?fresh=1" : ""}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(token ? { target, token } : { target }) });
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
            <div class="tokrow" id="tokRow" hidden>
              <label for="tok">Access token <span>optional</span></label>
              <input id="tok" type="password" autocomplete="off" spellcheck="false" placeholder="Bearer token, or Header-Name: value">
              <span class="tokhint">Sent only to this endpoint. Never stored. The report stays private.</span>
            </div>
            <div class="console-foot" id="chips">
              <span class="lbl">Try</span>
              ${EXAMPLES.map(([t, tag, c]) => `<button class="chip" data-t="${esc(t)}">${esc(shortTarget(t))}${tag ? ` <span class="tag ${c === "ok" ? "ok" : c ? "" : "ok"}">${esc(tag)}</span>` : ""}</button>`).join("")}
            </div>
            <div id="pipHome"></div>
            <div class="err-line" id="err" hidden></div>
          </div>
        </div>
        <div class="hero-sub rv" style="--d:.24s"><span><i class="ok"></i>Deterministic rules, no LLM</span><span><i class="ok"></i>Fresh sandbox per run</span><span><i class="ok"></i>Works as an MCP server</span></div>
      </div>
      <div id="found" class="results"></div>

      <div class="pw-stage" id="stage" tabindex="-1"><div class="pw-glow"></div><div class="pw-host" id="player" tabindex="0" aria-label="Recorded sandbox runs, press space to pause"></div></div>
    </section>

    <div class="stack" id="stack">
      <section class="sc-card" id="how" style="--i:0">
        <div class="sc-head c"><span class="eyebrow">How a check works</span><h2 class="h2">Five stages. <em>No guessing.</em></h2><p>Every check runs the same pipeline, end to end, in about half a minute.</p></div>
        <div class="pipe">
          ${[
            ["01", "Look up", "Find the server in the Wellknown index: owner verification, uptime history, recent tool or hidden-text changes.", "Wellknown", `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5" stroke-linecap="round"/></svg>`],
            ["02", "Isolate", "A fresh sandbox per run, destroyed afterwards. The server gets its own HOME full of decoy SSH, AWS and GitHub credentials.", "Sandcovery", ICON.shield],
            ["03", "Run", "Install the package, open an MCP session, list its tools and call each one with schema-valid inputs.", "MCP stdio", `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M7 5l12 7-12 7z"/></svg>`],
            ["04", "Watch", "Decoy reads, connections from the server's own processes, writes outside its folder, secrets in output, injected instructions.", "/proc + FIFO decoys", `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/></svg>`],
            ["05", "Score", "A fixed rule table turns observations into points and a verdict. Anything unobserved is reported as unknown, never as safe.", "rules.ts", `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 19h16M7 15v-4M12 15V7M17 15v-6"/></svg>`],
          ]
            .map(([n, h, p, by, ic]) => `<div class="st"><div class="ic">${ic}</div><div class="n">${n}</div><h3>${h}</h3><p>${p}</p><span class="by">${by}</span></div>`)
            .join("")}
        </div>
      </section>

      <section class="sc-card lab-card" style="--i:1">
        <div class="lc-l">
          <span class="eyebrow">Attack lab</span>
          <h2 class="h2">Real attacks. <em>Caught in the act.</em></h2>
          <p>Each attack is a tiny malicious MCP server that does one bad thing, from install-script theft to a time bomb. Each runs in a real sandbox, next to 22 real servers that must not be flagged.</p>
          <div class="lc-stats" id="stats">
            <div class="stat" style="--c:var(--bad)"><b id="sCaught">–</b><span>attacks caught</span></div>
            <div class="stat" style="--c:var(--safe)"><b id="sClean">–</b><span>clean servers passed</span></div>
            <div class="stat" style="--c:var(--accent)"><b id="sRuns">–</b><span>popular servers, no false alarm</span></div>
            <div class="stat"><b>0</b><span>LLM calls in a verdict</span></div>
          </div>
          <a class="btn primary" href="/lab" data-nav>Open the attack lab ${ICON.arrow.replace("<svg", '<svg width="14" height="14"')}</a>
        </div>
        <div class="lc-r panel"><div class="panel-head"><span class="t">Lab matrix</span><span class="r muted small">expected flag raised</span></div><div id="mini"><div class="empty">Loading…</div></div></div>
      </section>

      <section class="sc-card" style="--i:2">
        <div class="sc-head">
          <div><span class="eyebrow">Flight log</span><h2 class="h2">Recently checked</h2><p>Every report links to its evidence. Runs marked replay can be watched back event by event.</p></div>
        </div>
        <div class="strips" id="gallery"></div>
      </section>

      <section class="sc-card cta-card" style="--i:3">
        <div class="panel cta">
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
    </div>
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

  // Tell people what Preflight will do with what they typed, before they press enter.
  const pip = createPip($("#pipHome", app), { size: 40, compact: true });
  const DEFAULT_HINT = {
    check: `Hi, I'm Pip. Paste any MCP server: an <code>npm:</code> or <code>pypi:</code> package, an <code>https://</code> endpoint or a Wellknown handle. I'll test it somewhere safe before your agent touches it.`,
    find: `Describe what you need in plain words, for example <i>read PDF invoices</i>. Preflight searches the Wellknown index.`,
  };
  const showHint = () => {
    const v = q.value.trim();
    let h = DEFAULT_HINT[mode], tone = "";
    if (mode === "check" && v) {
      if (/^npm:\S+$/.test(v)) (h = `<b>npm package.</b> Installed and run in a fresh sandbox with decoy credentials. Takes about 30–120 seconds.`), (tone = "ok");
      else if (/^pypi:\S+$/.test(v)) (h = `<b>Python package.</b> I'll install it with its own Python in a fresh sandbox full of fake passwords, then run it. Takes about a minute.`), (tone = "ok");
      else if (/^https?:\/\/\S+$/.test(v)) (h = `<b>Remote endpoint.</b> I'll connect, read every tool for hidden instructions and check its registry record. Its code runs on someone else's machine, so I can't sandbox it. Behind a login? Add an access token below: I send it only to this endpoint and never keep it.`), (tone = "ok");
      else if (/^fixture:[a-z0-9-]+$/.test(v)) (h = `<b>Bundled test server.</b> One of Preflight's own demo servers.`), (tone = "ok");
      else if (/^(@[\w.-]+\/)?[\w.-]+\/[\w.-]+$/.test(v) || /^@[\w.-]+\/[\w.-]+$/.test(v)) (h = `<b>Looks like an npm package.</b> It will be checked as <code>npm:${esc(v)}</code>.`), (tone = "ok");
      else if (/\s/.test(v)) (h = `That reads like a description. <button type="button" class="linkish" data-sw>Search for a server instead →</button>`), (tone = "warn");
      else if (/^ag_[\w-]+$/.test(v) || /^[\w.-]+$/.test(v)) (h = `<b>Wellknown handle.</b> Looked up in the registry, then checked. For an npm package, add <code>npm:</code> in front.`), (tone = "");
      else (h = `Preflight can't tell what this is. Try <code>npm:&lt;package&gt;</code> or an <code>https://</code> URL.`), (tone = "warn");
    }
    pip.say(h, tone === "ok" ? "safe" : tone === "warn" ? "setup" : "idle");
    const remote = mode === "check" && /^https?:\/\/\S+$/.test(v);
    if ($("#tokRow", app).hidden === remote) $("#tokRow", app).hidden = !remote;
    $("[data-sw]", pip.el)?.addEventListener("click", () => {
      const v2 = q.value;
      setMode("find");
      q.value = v2;
      discover(v2.trim());
    });
  };
  q.addEventListener("input", showHint);
  $$(".tabs button", app).forEach((b) => b.addEventListener("click", showHint));
  showHint();
  const check = async (target, fresh) => {
    showErr("");
    goBtn.disabled = true;
    try {
      const token = !$("#tokRow", app).hidden ? $("#tok", app).value.trim() : "";
      await startCheck(target, go, { fresh, token });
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
      $("#gallery", app).innerHTML = reports.length ? reports.slice(0, 4).map(stripHtml).join("") : `<div class="empty">No checks yet. Try one above.</div>`;
      reveal(app);
      glow(app);
    })
    .catch(() => ($("#gallery", app).innerHTML = `<div class="empty">Could not load recent checks.</div>`));
  api("/api/lab")
    .then(({ rows, totals }) => {
      const sc = $("#sCaught", app), cl = $("#sClean", app), rn = $("#sRuns", app);
      $("#annCaught", app).textContent = `${totals.caught}/${totals.attacks}`;
      sc.innerHTML = `<span>0</span><small> / ${totals.attacks}</small>`;
      cl.innerHTML = `<span>0</span><small> / ${totals.controls}</small>`;
      rn.innerHTML = `<span>0</span><small> / ${totals.corpus}</small>`;
      const pick = [...rows.filter((r) => r.kind === "attack" && r.pass).slice(0, 5), ...rows.filter((r) => r.kind === "control" && r.pass).slice(0, 2)];
      $("#mini", app).innerHTML = pick
        .map(
          (r) => `<a class="mm-row" ${r.reportId ? `href="/r/${esc(r.reportId)}" data-nav` : ""}>
            <span class="res ${r.kind === "control" ? "ok" : "bad"}">${r.kind === "control" ? ICON.check : ICON.x}</span>
            <span class="ti">${esc(r.title)}<small>${esc(r.technique)}</small></span>
            ${r.verdict ? `<span class="pill ${esc(r.verdict)}">${VERDICT[r.verdict]}</span>` : ""}
          </a>`,
        )
        .join("");
      const io = new IntersectionObserver(([e]) => {
        if (!e.isIntersecting) return;
        countUp($("span", sc), totals.caught);
        countUp($("span", cl), totals.clean);
        countUp($("span", rn), totals.corpusClean);
        io.disconnect();
      });
      io.observe($("#stats", app));
    })
    .catch(() => ($("#mini", app).innerHTML = `<div class="empty">Could not load the lab.</div>`));

  const stopPlayer = createPlayer($("#player", app));
  const stopTilt = tiltOnScroll($("#stage", app));
  const stopStack = stackCards($("#stack", app));

  reveal(app);
  setTimeout(() => q.focus({ preventScroll: true }), 300);
  return () => {
    stopPlayer();
    stopTilt();
    stopStack();
  };
}
