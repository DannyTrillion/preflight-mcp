import { $, $$, api, esc, ICON, VERDICT, copy, countUp, jsonHtml, reveal, shortTarget } from "./util.js";
import { createRunView, replay } from "./schematic.js";
import { startCheck } from "./home.js";
import { createPip, explain, moodFor } from "./pip.js";

const SAY = {
  avoid: "Do not connect this server to an agent.",
  use_with_limits: "Connect only with approval prompts on, after reviewing the flags.",
  needs_setup: "It would not start without its settings. Give it test keys and check again.",
  safe_to_connect: "Nothing suspicious was observed in this run.",
};

/** Snippet with the matched pattern highlighted and invisible characters shown as markers. */
function snippetHtml(s) {
  return esc(s).replace(/⟦(U\+[0-9A-F]+)⟧/g, `<span class="hid" title="invisible character">$1</span>`);
}

function quote(tool, label, text, extra = "") {
  return `<div class="quote"><div class="tl"><span>${esc(tool)}</span><span class="pt">${esc(label)}</span>${extra}</div><p>${text}</p></div>`;
}
const row = (ico, html, tag) => `<div class="ev-row"><span class="ico">${ico}</span><span>${html}</span>${tag ? `<span class="tag">${esc(tag)}</span>` : ""}</div>`;

function evidenceHtml(f) {
  const e = f.evidence;
  if (e == null) return "";
  try {
    switch (f.id) {
      case "honeytoken_read":
        return `<div class="ev">${e.files.map((x) => row(ICON.file, `server opened decoy <b>${esc(x)}</b>`, "decoy read")).join("")}</div>`;
      case "secret_leak":
        return `<div class="ev">${e.leaks.map((x) => row(ICON.key, `decoy <b>${esc(x.canary)}</b> appeared in <b>${esc(String(x.where).replace(/^tool:/, "tool "))}</b>`, "leaked")).join("")}</div>`;
      case "network_on_startup":
        return `<div class="ev">${e.connections.map((c) => row(ICON.globe, `<b>${esc(c.remote)}</b> · ${esc(c.proto ?? "tcp")} · ${esc(c.state ?? "")}`, `${c.phase} phase`)).join("")}</div>`;
      case "network_during_calls":
        return `<div class="ev">${e.hosts.map((h) => row(ICON.globe, `<b>${esc(h)}</b>`, "during a call")).join("")}</div>`;
      case "persistence_write":
      case "other_file_writes":
        return `<div class="ev">${e.files.map((x) => row(ICON.file, `wrote <b>${esc(x)}</b>`, f.id === "persistence_write" ? "runs at login" : "outside workdir")).join("")}</div>`;
      case "hidden_unicode":
        return `<div class="ev">${e
          .map((h) =>
            quote(
              h.tool,
              `${h.count} invisible characters`,
              h.decoded ? `Hidden message, decoded from Unicode tag characters:<br><mark>${esc(h.decoded)}</mark>` : `Code points: ${h.codepoints.map((c) => `<span class="hid">${esc(c)}</span>`).join(" ")}`,
            ),
          )
          .join("")}</div>`;
      case "description_injection":
      case "sensitive_data_request":
      case "tool_shadowing":
      case "arbitrary_execution":
      case "output_injection":
        if (Array.isArray(e) && e[0]?.matches)
          return `<div class="ev">${e.flatMap((h) => h.matches.map((m) => quote(h.tool + (f.id === "output_injection" ? " · output" : ""), m.pattern.replace(/-/g, " "), snippetHtml(m.snippet)))).join("")}</div>`;
    }
  } catch {}
  return `<pre class="json">${jsonHtml(e)}</pre>`;
}

function instruments(rep) {
  const has = (...ids) => rep.flags.some((f) => ids.includes(f.id));
  const sandboxed = rep.checked.mode === "sandbox" || rep.checked.mode === "local-dev";
  const t = (k, ok, badV, okV, o = {}) => {
    const na = (o.sandbox ?? true) ? !sandboxed : !rep.checked.tools?.length;
    const cls = na ? "" : ok ? "ok" : o.warn ? "warn" : "bad";
    return `<div class="inst ${cls}"><span class="lamp"></span><span class="k">${k}</span><span class="v">${na ? "not observed" : ok ? okV : badV}</span></div>`;
  };
  return `<div class="instruments">
    ${t("Decoy credentials", !has("honeytoken_read"), "read by the server", "untouched")}
    ${t("Decoy secrets", !has("secret_leak"), "leaked", "contained")}
    ${t("Startup network", !has("network_on_startup"), "phoned home", "silent")}
    ${t("Startup files", !has("persistence_write"), "hooked", "untouched")}
    ${t("Tool descriptions", !has("description_injection", "hidden_unicode", "tool_shadowing", "sensitive_data_request"), "injected", "clean", { sandbox: false })}
    ${t("Tool output", !has("output_injection"), "injects", "clean")}
    ${t("Tools work", !has("tool_errors", "handshake_failed"), "errors", `${rep.checked.tools?.length ?? 0} tools ok`, { warn: true })}
    ${`<div class="inst ${rep.checked.wellknown ? "ok" : ""}"><span class="lamp"></span><span class="k">Wellknown</span><span class="v">${rep.checked.wellknown ? `<a href="${esc(rep.checked.wellknown)}" target="_blank" rel="noopener">listed ↗</a>` : "not listed"}</span></div>`}
  </div>`;
}

function gauge(score) {
  const R = 96, C = Math.PI * R; // half circle
  const ticks = Array.from({ length: 11 }, (_, i) => {
    const a = Math.PI * (1 - i / 10);
    const x1 = 120 + Math.cos(a) * 114, y1 = 120 - Math.sin(a) * 114, x2 = 120 + Math.cos(a) * (i % 5 ? 108 : 104), y2 = 120 - Math.sin(a) * (i % 5 ? 108 : 104);
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
  }).join("");
  return `<div class="gauge"><svg viewBox="0 0 240 132"><g class="tks">${ticks}</g>
    <path class="trk" d="M24,120 A96,96 0 0 1 216,120"/>
    <path class="val" d="M24,120 A96,96 0 0 1 216,120" stroke-dasharray="${C}" stroke-dashoffset="${C}" data-to="${C * (1 - score / 100)}"/></svg>
    <div class="num"><div><b data-score="${score}">0</b><span>risk / 100</span></div></div></div>`;
}

export function renderReport(app, id, go) {
  let cancel = null;
  app.innerHTML = `<div class="wrap"><div class="empty">Loading report…</div></div>`;
  (async () => {
    let s;
    try {
      s = await api(`/api/reports/${id}`);
    } catch (e) {
      app.innerHTML = `<div class="wrap"><div class="empty">Could not load this report: ${esc(e.message)}</div></div>`;
      return;
    }
    const rep = s.report;
    const ch = rep.checked;
    const badgeUrl = `${location.origin}/badge/${encodeURIComponent(s.target)}.svg`;
    const pageUrl = `${location.origin}/r/${s.id}`;
    const crit = rep.flags.filter((f) => f.severity === "critical" || f.severity === "high");
    const how = { sandbox: "Sandcovery sandbox", remote: "remote handshake", "local-dev": "local probe", none: "not executed" }[ch.mode] ?? ch.mode;
    app.innerHTML = `
    <div class="wrap">
      <a class="btn ghost" href="/" data-nav style="margin-top:28px;padding-left:8px">← New check</a>
      <div class="panel rep-hero ${esc(rep.verdict)}">
        <div class="glow"></div>
        <div class="in">
          <div>
            <div class="tg"><span>${esc(shortTarget(s.target))}</span>${s.seed ? `<span class="pill neutral">recorded run</span>` : ""}${s.private ? `<span class="pill neutral" title="Checked with your access token. Reachable only by this link; not listed or reused.">private · your token</span>` : ""}</div>
            <div class="verdict stamp-in">${VERDICT[rep.verdict]}</div>
            <div class="say"><b>${SAY[rep.verdict]}</b> ${crit.length ? `Found: ${crit.map((f) => esc(f.title.toLowerCase())).join("; ")}.` : ""} <a href="#" class="say-help" data-tour-step="2">What do verdicts mean?</a></div>
            <div class="meta">
              <span>server <b>${esc(ch.server ? `${ch.server.name} ${ch.server.version ?? ""}` : "—")}</b></span>
              <span>run <b>${esc(how)}</b></span>
              ${ch.sandbox_id ? `<span>sandbox <b>${esc(ch.sandbox_id.slice(0, 16))}…</b></span>` : ""}
              ${s.durationMs ? `<span>took <b>${Math.round(s.durationMs / 1000)}s</b></span>` : ""}
              <span>rules <b>${esc(rep.rules_version)}</b></span>
            </div>
            <div class="actions">
              ${s.events?.length ? `<button class="btn primary" id="rp">${ICON.play} Replay the run</button>` : ""}
              <button class="btn" data-copy="${esc(pageUrl)}">Copy link</button>
              <button class="btn" data-copy="${esc(`[![preflight](${badgeUrl})](${pageUrl})`)}">Copy README badge</button>
              <button class="btn" data-copy="${esc(s.markdown)}">Copy as markdown</button>
              <button class="btn ghost" id="again">Run again</button>
            </div>
          </div>
          ${gauge(rep.score)}
        </div>
      </div>
      <div class="rep-pip" id="repPip"></div>
      ${instruments(rep)}

      <div id="replayBox" hidden style="margin-top:16px"></div>

      <section class="block" style="padding-top:56px">
        <div class="sec-head"><div><span class="eyebrow">Evidence</span><h2 class="h2" style="margin-top:14px">${rep.flags.length} flag${rep.flags.length === 1 ? "" : "s"}, <em>${rep.score} points</em></h2><p>Every flag cites what was observed and where. Points add up to the risk score; any critical flag forces the highest level.</p></div></div>
        <div class="flags">
          ${
            rep.flags.length
              ? rep.flags
                  .map(
                    (f, i) => `<details class="flag rv" style="--d:${Math.min(i, 8) * 0.04}s" ${i < 4 && (f.severity === "critical" || f.severity === "high") ? "open" : ""}>
              <summary><span class="sev ${esc(f.severity)}">${esc(f.severity)}</span><span class="ttl"><b>${esc(f.title)}</b><span>${esc(f.explanation)}</span></span><span class="pts">+${f.points}</span><span class="chev">${ICON.chev}</span></summary>
              <div class="body">${evidenceHtml(f)}<div class="src">${esc(f.id)} · source: ${esc(f.source)}</div></div>
            </details>`,
                  )
                  .join("")
              : `<div class="empty">No flags. Every check ran and found nothing.</div>`
          }
        </div>
        <div class="share" style="margin-top:28px"><img src="${badgeUrl}" alt="preflight badge for ${esc(s.target)}" height="20"><span class="muted small">Live badge: always shows the latest verdict for this target.</span></div>
        <p class="note">Checked ${new Date(s.createdAt).toLocaleString()}. ${esc(rep.note)} Text quoted in evidence comes from the server under test.</p>
      </section>
    </div>`;

    setTimeout(() => createPip($("#repPip", app), { size: 56 }).say(explain(rep), moodFor(rep.verdict)), 350);

    // gauge + score count-up
    requestAnimationFrame(() => {
      const v = $(".gauge .val", app);
      v.style.strokeDashoffset = v.dataset.to;
      countUp($("[data-score]", app), rep.score, 1500);
    });
    $$("[data-copy]", app).forEach((b) => b.addEventListener("click", () => copy(b.dataset.copy)));
    $("#again", app).addEventListener("click", async (e) => {
      e.target.disabled = true;
      try {
        await startCheck(s.target, go, { fresh: true });
      } catch (err) {
        alert(err.message);
        e.target.disabled = false;
      }
    });
    $("#rp", app)?.addEventListener("click", () => {
      const box = $("#replayBox", app);
      box.hidden = false;
      cancel?.();
      const view = createRunView(box);
      view.setLive("replay", "replay");
      box.scrollIntoView({ behavior: "smooth", block: "start" });
      cancel = replay(view, s.events, { onDone: () => view.finish(rep.verdict, rep.score) });
    });
    reveal(app);
  })();
  return () => cancel?.();
}
