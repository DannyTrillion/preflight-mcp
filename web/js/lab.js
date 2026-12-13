import { $, api, ago, esc, ICON, VERDICT, countUp, reveal } from "./util.js";
import { createPip } from "./pip.js";

function rowHtml(r, i) {
  const res = r.pass === null ? "none" : r.pass ? "pass" : "fail";
  const also = r.flags.filter((f) => f.id !== r.expect && !f.id.startsWith("unknown_")).map((f) => f.id);
  const expect = r.expect ? `<code>${esc(r.expect)}</code>` : `<code>${esc(VERDICT[r.expectVerdict] ?? r.expectVerdict)}</code>`;
  return `<div class="mx-row sweep" style="--d:${0.25 + i * 0.06}s">
    <span class="res ${res}" title="${res === "pass" ? "expected result" : res === "fail" ? "unexpected result" : "not run yet"}">${res === "pass" ? ICON.check : res === "fail" ? ICON.x : ICON.dash}</span>
    <div class="ti">${esc(r.title)}<small>${esc(r.target)}</small></div>
    <div class="tq">${esc(r.technique)}</div>
    <div class="ex hide-sm">${expect}${also.length ? `<span class="also">also: ${esc(also.slice(0, 3).join(", "))}${also.length > 3 ? " …" : ""}</span>` : ""}</div>
    <div>${r.verdict ? `<span class="pill ${esc(r.verdict)}">${VERDICT[r.verdict]}</span>` : `<span class="pill neutral">not run</span>`}</div>
    <div class="scr">${r.score ?? "–"}</div>
    <div class="lk">${r.reportId ? `<a href="/r/${esc(r.reportId)}" data-nav>evidence →</a><br><span class="muted small">${ago(r.ranAt)}</span>` : ""}</div>
  </div>`;
}

export function renderLab(app) {
  app.innerHTML = `<div class="wrap">
    <section class="lab-hero">
      <div>
        <span class="eyebrow rv">Attack lab</span>
        <h1 class="display rv" style="--d:.06s;font-size:clamp(40px,6vw,76px)">Real attacks. <em>Caught in the act.</em></h1>
        <p class="lede rv" style="--d:.12s">Each attack is a small, deliberately malicious MCP server that does exactly one bad thing. Each one runs through a real Sandcovery sandbox, next to official servers that must come back clean. A row passes when Preflight raises the flag that technique should trigger.</p>
        <div class="lab-pip" id="labPip"></div>
      </div>
      <div class="score-board rv" style="--d:.18s">
        <div><b><span id="lc">0</span><small id="la"> / –</small></b><span>attacks caught</span></div>
        <div class="g"><b><span id="ln">0</span><small id="lt"> / –</small></b><span>clean servers passed, zero false alarms</span></div>
        <div class="g"><b><span id="lp">0</span><small id="lq"> / –</small></b><span>popular real servers not marked avoid</span></div>
      </div>
    </section>
    <section class="block" style="padding-top:48px">
      <div class="panel matrix rv">
        <div class="mx-row head"><span></span><span>Case</span><span class="tq">Technique</span><span class="hide-sm">Expected</span><span>Verdict</span><span style="text-align:right">Risk</span><span class="lk"></span></div>
        <div id="mx"><div class="empty">Loading lab results…</div></div>
      </div>
      <p class="note">Verdicts follow the same fixed rules as every other check: points add up, any critical flag means avoid, and high flags weigh in by points. Each attack server ships in the repo under <code>fixtures/servers/</code>, and <code>npm run lab</code> reruns the whole matrix. All side effects are harmless: decoy files, a reserved documentation IP (203.0.113.7) and a comment line in a throwaway HOME. The popular servers are installed straight from npm with no API keys, so many stop at startup asking for one: Preflight reports that as <i>needs configuration</i>, not as a threat. Before/after numbers: <a href="https://github.com/DannyTrillion/preflight-mcp/blob/main/docs/evaluation.md" target="_blank" rel="noopener">docs/evaluation.md</a>.</p>
    </section>
  </div>`;
  const labPip = createPip($("#labPip", app), { size: 48 }).say("Loading my test results…", "think");
  api("/api/lab")
    .then(({ rows, totals }) => {
      const grp = (k, label) => {
        const rs = rows.filter((r) => r.kind === k);
        return rs.length ? `<div class="mx-row grp">${label}</div>${rs.map(rowHtml).join("")}` : "";
      };
      $("#mx", app).innerHTML = grp("attack", "Malicious servers · must be flagged") + grp("control", "Controls · must pass clean") + grp("real", "In the wild · a true finding on an official server") + grp("corpus", "Popular real servers · must not be marked avoid");
      $("#la", app).textContent = ` / ${totals.attacks}`;
      $("#lt", app).textContent = ` / ${totals.controls}`;
      countUp($("#lc", app), totals.caught, 1400);
      labPip.say(`I built these ${totals.attacks} fake attacks to test myself, each doing one sneaky thing. I caught <b>${totals.caught} of ${totals.attacks}</b>. The ${totals.corpus} popular servers at the bottom are real, and I must not cry wolf on them: <b>${totals.corpusClean} of ${totals.corpus}</b> got no false alarm.`, totals.caught === totals.attacks ? "safe" : "warn");
      countUp($("#ln", app), totals.clean, 1400);
      $("#lq", app).textContent = ` / ${totals.corpus}`;
      countUp($("#lp", app), totals.corpusClean, 1400);
      reveal(app);
    })
    .catch((e) => ($("#mx", app).innerHTML = `<div class="empty">Could not load the lab: ${esc(e.message)}</div>`));
  reveal(app);
}
