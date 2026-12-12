// Preflight web UI. No framework, no build step.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const VERDICT = { avoid: "Avoid", use_with_limits: "Use with limits", safe_to_connect: "Safe to connect" };
const VERDICT_LINE = {
  avoid: "Do not connect this server to an agent.",
  use_with_limits: "Connect only with approval prompts on, or after reviewing the flags.",
  safe_to_connect: "Nothing suspicious observed in this run.",
};
let mode = "check";
let source = null;

// ---------- routing ----------
function show(id) {
  for (const s of ["home", "run", "report"]) $(`#${s}`).hidden = s !== id;
  window.scrollTo({ top: 0 });
}
function go(path, push = true) {
  if (push) history.pushState({}, "", path);
  route();
}
function route() {
  if (source) { source.close(); source = null; }
  const m = location.pathname.match(/^\/r\/([\w-]+)/);
  if (m) return openReport(m[1]);
  const j = new URLSearchParams(location.search).get("job");
  if (j) return watchJob(j, new URLSearchParams(location.search).get("t") ?? "");
  show("home");
  loadGallery();
}
window.addEventListener("popstate", () => route());
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-nav]");
  if (a) { e.preventDefault(); go(a.getAttribute("href")); }
  const sc = e.target.closest("a[data-scroll]");
  if (sc) {
    e.preventDefault();
    if (location.pathname !== "/") go("/");
    setTimeout(() => $(sc.getAttribute("href"))?.scrollIntoView({ behavior: "smooth" }), 50);
  }
});

// ---------- home ----------
const q = $("#q");
const PLACEHOLDER = { check: "npm:@modelcontextprotocol/server-memory", find: "read PDF invoices" };
const HINT = {
  check: "An npm package, an <code>https://</code> MCP endpoint, or a Wellknown handle. Packages take 1-2 minutes: Preflight really installs and runs them.",
  find: "Describe what your agent needs. Preflight searches the Wellknown index; pick a result to check it.",
};
function setMode(m) {
  mode = m;
  for (const b of document.querySelectorAll(".seg button")) {
    b.classList.toggle("on", b.dataset.mode === m);
    b.setAttribute("aria-selected", String(b.dataset.mode === m));
  }
  q.placeholder = PLACEHOLDER[m];
  $("#hint").innerHTML = HINT[m];
  $("#go").textContent = m === "check" ? "Run preflight" : "Search";
  $("#chips").hidden = m !== "check";
  q.focus();
}
document.querySelectorAll(".seg button").forEach((b) => b.addEventListener("click", () => setMode(b.dataset.mode)));
document.querySelectorAll("#chips button").forEach((b) => b.addEventListener("click", () => { q.value = b.dataset.target; startCheck(b.dataset.target); }));
$("#form").addEventListener("submit", (e) => {
  e.preventDefault();
  const v = q.value.trim();
  if (!v) return;
  if (mode === "find") return discover(v);
  // Bare package names are friendlier than "npm:" prefixes.
  const target = /^(@[\w.-]+\/)?[\w.-]+$/.test(v) && v.includes("/") ? `npm:${v}` : v;
  startCheck(target);
});

function error(msg) {
  const el = $("#err");
  el.textContent = msg;
  el.hidden = !msg;
}

async function startCheck(target) {
  error("");
  $("#go").disabled = true;
  try {
    const r = await fetch("/api/check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ target }) });
    const body = await r.json();
    if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`);
    if (body.reportId) go(`/r/${body.reportId}`);
    else go(`/?job=${body.jobId}&t=${encodeURIComponent(target)}`);
  } catch (e) {
    error(e.message);
  } finally {
    $("#go").disabled = false;
  }
}

async function discover(need) {
  error("");
  $("#discover").hidden = false;
  const ul = $("#results");
  ul.innerHTML = `<li class="card muted">Searching Wellknown…</li>`;
  try {
    const r = await fetch(`/api/discover?q=${encodeURIComponent(need)}`);
    const body = await r.json();
    if (!r.ok) throw new Error(body.error);
    if (!body.results.length) { ul.innerHTML = `<li class="card muted">No servers found for “${esc(need)}”.</li>`; return; }
    ul.innerHTML = body.results.map((x) => `
      <li class="card">
        <div style="min-width:0">
          <div class="name">${esc(x.name)} <span class="pill ${esc(x.status)}">${esc(x.status)}</span></div>
          <div class="sum">${esc(x.summary ?? "")}</div>
          <div class="meta">${esc(x.endpoint ?? "no endpoint")}${x.downloads ? ` · ${x.downloads} downloads/week` : ""}${x.claimed ? " · verified owner" : ""}</div>
        </div>
        <button class="btn primary" data-handle="${esc(x.handle)}">Preflight it</button>
      </li>`).join("");
    ul.querySelectorAll("button[data-handle]").forEach((b) => b.addEventListener("click", () => startCheck(b.dataset.handle)));
  } catch (e) {
    ul.innerHTML = `<li class="card err">Wellknown search failed: ${esc(e.message)}</li>`;
  }
}

function ago(iso) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

async function loadGallery() {
  const el = $("#gallery");
  try {
    const { reports } = await (await fetch("/api/reports")).json();
    if (!reports.length) { el.innerHTML = `<p class="muted">No checks yet. Try one above.</p>`; return; }
    el.innerHTML = reports.map((r) => `
      <a class="card gcard" href="/r/${esc(r.id)}" data-nav>
        <div class="row"><span class="t" title="${esc(r.target)}">${esc(r.target)}</span><span class="pill ${esc(r.verdict)}">${VERDICT[r.verdict]}</span></div>
        <div class="row" style="margin-top:8px"><span class="muted" style="font-size:13px">risk score</span><span class="s">${r.score}</span></div>
        ${r.flags.length ? `<ul>${r.flags.slice(0, 3).map((f) => `<li>${esc(f)}</li>`).join("")}${r.flags.length > 3 ? `<li class="muted">+${r.flags.length - 3} more</li>` : ""}</ul>` : `<ul><li class="muted">No critical or high findings</li></ul>`}
        <div class="when">${ago(r.createdAt)}</div>
      </a>`).join("");
  } catch {
    el.innerHTML = `<p class="muted">Could not load recent checks.</p>`;
  }
}

// ---------- live run ----------
function feed(icon, text, cls = "") {
  const li = document.createElement("li");
  li.className = cls;
  li.innerHTML = `<span>${icon}</span><span>${text}</span>`;
  const ul = $("#feed");
  ul.appendChild(li);
  ul.scrollTop = ul.scrollHeight;
}
function probeLine(e) {
  switch (e.type) {
    case "server_starting": return feed("▶", `starting server: <code>${esc(e.command)}</code>`, "dim");
    case "handshake": return e.ok ? feed("✓", `MCP handshake with <b>${esc(e.serverInfo?.name ?? "server")}</b> ${esc(e.serverInfo?.version ?? "")} (${e.latencyMs} ms)`, "good") : feed("✗", `handshake failed: ${esc(e.error)}`, "bad");
    case "tools": return feed("☰", `${e.names.length} tools: ${e.names.map((n) => `<code>${esc(n)}</code>`).join(" ")}`);
    case "call_start": return feed("→", `calling <code>${esc(e.tool)}</code>`, "dim");
    case "call_done": return feed(e.ok ? "✓" : "✗", `<code>${esc(e.tool)}</code> ${e.ok ? "ok" : "failed"} (${e.ms} ms)`, e.ok ? "dim" : "warn");
    case "decoy_read": return feed("🔴", `read decoy credential file <b>${esc(e.file)}</b>`, "bad");
    case "secret_leak": return feed("🔴", `decoy secret <b>${esc(e.canary)}</b> leaked via ${esc(e.where)}`, "bad");
    case "connection": return e.phase === "calls"
      ? feed("🌐", `connected to ${esc(e.remote)} while handling a tool call`, "warn")
      : feed("🔴", `outbound connection to <b>${esc(e.remote)}</b> before any tool was called (${esc(e.state)})`, "bad");
    case "file_write": return feed("🟠", `wrote <b>${esc(e.file)}</b> outside its folder`, "warn");
    default: return feed("·", esc(e.type), "dim");
  }
}
function step(ev) {
  const li = $(`#steps li[data-step="${ev.step}"]`);
  if (!li) return;
  li.className = ev.status;
  if (ev.detail) $("span", li).textContent = ev.detail;
}

function watchJob(jobId, target) {
  show("run");
  $("#runTarget").textContent = target;
  $("#feed").innerHTML = "";
  $(".feed").classList.remove("ended");
  document.querySelectorAll("#steps li").forEach((li) => { li.className = ""; $("span", li).textContent = ""; });
  $("#runStatus").textContent = "Connecting…";
  source = new EventSource(`/api/jobs/${jobId}/events`);
  source.addEventListener("status", (m) => {
    const s = JSON.parse(m.data);
    if (s.target) $("#runTarget").textContent = s.target;
    $("#runStatus").textContent = s.status === "queued" ? `Queued (position ${s.position}). One sandbox runs at a time.` : "Running. Packages take 1-2 minutes.";
    if (s.status === "running") feed("⏵", "check started", "dim");
  });
  source.addEventListener("progress", (m) => {
    const ev = JSON.parse(m.data);
    if (ev.type === "step") {
      step(ev);
      if (ev.step === "sandbox" && ev.status === "done") feed("▣", `sandbox ready: <code>${esc(ev.detail)}</code>`, "good");
      if (ev.step === "install" && ev.status === "done") feed("📦", `installed ${esc(ev.detail)}`, "dim");
      if (ev.status === "failed") feed("✗", `${esc(ev.step)} failed: ${esc(ev.detail)}`, "bad");
    } else if (ev.type === "probe") probeLine(ev.event);
  });
  source.addEventListener("report", (m) => {
    const { id } = JSON.parse(m.data);
    $(".feed").classList.add("ended");
    feed("✓", "verdict ready", "good");
    source.close();
    source = null;
    setTimeout(() => go(`/r/${id}`), 900);
  });
  source.addEventListener("failed", (m) => {
    $(".feed").classList.add("ended");
    $("#runStatus").textContent = `Check failed: ${JSON.parse(m.data).error}`;
    source.close();
    source = null;
  });
  source.onerror = () => {
    if (source && source.readyState === EventSource.CLOSED) $("#runStatus").textContent = "Lost connection to the server.";
  };
}

// ---------- report ----------
function ring(score, verdict) {
  const c = { avoid: "var(--crit)", use_with_limits: "var(--med)", safe_to_connect: "var(--ok)" }[verdict];
  const r = 52, len = 2 * Math.PI * r, off = len * (1 - score / 100);
  return `<svg class="ring" viewBox="0 0 132 132" role="img" aria-label="risk score ${score} of 100">
    <circle cx="66" cy="66" r="${r}" fill="none" stroke="var(--line)" stroke-width="10"/>
    <circle cx="66" cy="66" r="${r}" fill="none" stroke="${c}" stroke-width="10" stroke-linecap="round" stroke-dasharray="${len}" stroke-dashoffset="${off}" transform="rotate(-90 66 66)"/>
    <text x="66" y="72" text-anchor="middle">${score}</text><text class="lbl" x="66" y="92" text-anchor="middle">RISK / 100</text></svg>`;
}

async function openReport(id) {
  show("report");
  const body = $("#reportBody");
  body.innerHTML = `<p class="muted">Loading report…</p>`;
  let s;
  try {
    const r = await fetch(`/api/reports/${id}`);
    s = await r.json();
    if (!r.ok) throw new Error(s.error);
  } catch (e) {
    body.innerHTML = `<p class="err">Could not load this report: ${esc(e.message)}</p>`;
    return;
  }
  const rep = s.report;
  const ch = rep.checked;
  const modeText = { sandbox: `Sandcovery sandbox <code>${esc(ch.sandbox_id ?? "")}</code>`, remote: "live handshake (remote, not executed)", "local-dev": "local development probe", none: `not run${ch.skipped_reason ? `: ${esc(ch.skipped_reason)}` : ""}` }[ch.mode] ?? esc(ch.mode);
  const badgeUrl = `${location.origin}/badge/${encodeURIComponent(s.target)}.svg`;
  const pageUrl = `${location.origin}/r/${s.id}`;
  body.innerHTML = `
    <div class="card verdict ${rep.verdict}">
      <div>
        <div class="tgt">${esc(s.target)}</div>
        <div class="big">${VERDICT[rep.verdict]}</div>
        <p><b>${VERDICT_LINE[rep.verdict]}</b> ${esc(rep.summary.replace(/^(Do not connect\.|Usable with limits\.|Nothing suspicious observed\.)\s*/, ""))}</p>
      </div>
      ${ring(rep.score, rep.verdict)}
    </div>
    <dl class="checked">
      <div><dt>How it was run</dt><dd>${modeText}</dd></div>
      <div><dt>Server</dt><dd>${esc(ch.server?.name ?? "—")} ${esc(ch.server?.version ?? "")}</dd></div>
      <div><dt>Tools</dt><dd>${ch.tools?.length ? ch.tools.map(esc).join(", ") : "—"}</dd></div>
      <div><dt>Wellknown</dt><dd>${ch.wellknown ? `<a href="${esc(ch.wellknown)}" target="_blank" rel="noopener">${esc(ch.wellknown.replace("https://wellknown.network/agents/", ""))}</a>` : "no record"}</dd></div>
    </dl>
    <h2 class="sec">${rep.flags.length} flag${rep.flags.length === 1 ? "" : "s"}</h2>
    <div class="flags">
      ${rep.flags.length ? rep.flags.map((f, i) => `
        <details class="card flag" ${i < 3 && (f.severity === "critical" || f.severity === "high") ? "open" : ""}>
          <summary>
            <span class="sev ${f.severity}">${f.severity}</span>
            <span class="ttl"><b>${esc(f.title)}</b><span>${esc(f.explanation)}</span></span>
            <span class="pts">+${f.points}</span>
          </summary>
          <div class="body">
            ${f.evidence !== null && f.evidence !== undefined ? `<pre><code>${esc(JSON.stringify(f.evidence, null, 2))}</code></pre>` : ""}
            <div class="src">${esc(f.id)} · source: ${esc(f.source)}</div>
          </div>
        </details>`).join("") : `<p class="muted">No flags. Every check ran and found nothing.</p>`}
    </div>
    <div class="share">
      <img src="${badgeUrl}" alt="preflight badge">
      <button class="btn" data-copy="${esc(`[![preflight](${badgeUrl})](${pageUrl})`)}">Copy README badge</button>
      <button class="btn" data-copy="${esc(pageUrl)}">Copy link</button>
      <button class="btn" data-copy="${esc(s.markdown)}">Copy report (markdown)</button>
      <button class="btn" id="rerun">Run again</button>
    </div>
    <p class="note">Checked ${new Date(s.createdAt).toLocaleString()} · rules ${esc(rep.rules_version)}. ${esc(rep.note)} Text in evidence comes from the server under test.</p>`;
  body.querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", async () => {
    await navigator.clipboard.writeText(b.dataset.copy);
    const t = b.textContent;
    b.textContent = "Copied";
    setTimeout(() => (b.textContent = t), 1200);
  }));
  $("#rerun").addEventListener("click", async () => {
    const r = await fetch("/api/check?fresh=1", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ target: s.target }) });
    const b = await r.json();
    if (!r.ok) return alert(b.error);
    go(b.reportId ? `/r/${b.reportId}` : `/?job=${b.jobId}&t=${encodeURIComponent(s.target)}`);
  });
}

$("#mcpurl").textContent = `${location.origin}/mcp`;
route();
