import { $, esc, clock, shortTarget } from "./util.js";
import { createRunView } from "./schematic.js";
import { createPip, explain, moodFor, narrate } from "./pip.js";

export function renderRun(app, jobId, target, go) {
  app.innerHTML = `
  <div class="wrap">
    <div class="run-head">
      <div>
        <span class="eyebrow">Preflight in progress</span>
        <h1 id="rt" style="margin-top:14px">${esc(shortTarget(target) || "…")}</h1>
        <div class="sub" id="rs">Connecting…</div>
        <div class="run-tip">You can watch it live below. When the verdict is in, this page opens the full report by itself.</div>
      </div>
      <div class="clock"><span id="clk">00:00</span><small>elapsed</small></div>
    </div>
    <div class="run-pip" id="runPip"></div>
    <div id="rv"></div>
  </div>`;
  const view = createRunView($("#rv", app));
  const pip = createPip($("#runPip", app), { size: 48 }).say("Getting a sandbox ready for this check…", "think");
  let alarmed = false;
  view.setLive("connecting", "replay");
  let t0 = null;
  let timer = null;
  const status = (m) => ($("#rs", app).textContent = m);
  const src = new EventSource(`/api/jobs/${jobId}/events`);
  src.addEventListener("status", (m) => {
    const s = JSON.parse(m.data);
    if (s.target) $("#rt", app).textContent = shortTarget(s.target);
    if (s.status === "queued") status(`Queued, position ${s.position}. One sandbox runs at a time.`), view.setLive("queued", "replay");
    if (s.status === "running" || s.status === "done") {
      status("Running in an isolated sandbox. Packages take 30–120 seconds: Preflight really installs and runs them.");
      view.setLive("live");
      if (!t0) {
        t0 = Date.now() - (s.elapsed ?? 0);
        timer = setInterval(() => ($("#clk", app).textContent = clock(Date.now() - t0)), 250);
      }
    }
  });
  src.addEventListener("progress", (m) => {
    const te = JSON.parse(m.data);
    view.handle(te);
    const line = narrate(te);
    if (!line) return;
    // Once something bad happened, Pip stays alarmed for the rest of the run.
    if (line[1] === "bad") alarmed = true;
    pip.say(line[0], alarmed ? "bad" : line[1]);
  });
  src.addEventListener("report", async (m) => {
    const { id } = JSON.parse(m.data);
    src.close();
    clearInterval(timer);
    status("Verdict ready.");
    try {
      const s = await (await fetch(`/api/reports/${id}`)).json();
      view.finish(s.report.verdict, s.report.score);
      pip.say(explain(s.report), moodFor(s.report.verdict));
    } catch {
      view.finish();
    }
    setTimeout(() => go(`/r/${id}`), 4200);
  });
  src.addEventListener("failed", (m) => {
    src.close();
    clearInterval(timer);
    view.finish();
    view.setLive("failed", "");
    status(`Check failed: ${JSON.parse(m.data).error}`);
    pip.say(`I couldn't finish this check: ${JSON.parse(m.data).error}. Try again in a minute, or try another server.`, "setup");
  });
  src.onerror = () => {
    if (src.readyState === EventSource.CLOSED) status("Lost connection to the server.");
  };
  return () => {
    src.close();
    clearInterval(timer);
  };
}
