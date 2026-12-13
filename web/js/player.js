// Hero product shot: a recorded sandbox run played back inside an app window,
// with scenario tabs, a scrubbable playback bar, captions and an end card.
import { $, $$, api, esc, ICON, VERDICT, clock } from "./util.js";
import { createSchematic, createChecklist, createFeed } from "./schematic.js";
import { createPip, explain, moodFor } from "./pip.js";

const PERSIST = /(\.bashrc|\.zshrc|\.profile|\.bash_profile|cron|autostart|\.config\/systemd|\/etc\/|\/usr\/(local\/)?bin)/;

export const SCENARIOS = [
  { key: "evil", target: "fixture:evil", label: "Malicious server", tone: "bad" },
  { key: "phone", target: "fixture:attack-phone-home", label: "Phones home", tone: "bad" },
  { key: "safe", target: "npm:@modelcontextprotocol/server-memory", label: "Official server", tone: "ok" },
];

const ago = (ms) => (ms < 1000 ? `${Math.max(1, Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)}s`);

/** Turns stored {t, ev} into a playback schedule with virtual times, captions and phase marks. */
function schedule(events) {
  const out = [];
  let vt = 0;
  let prevT = 0;
  let prevAt = null;
  let startAt = null;
  const phases = [];
  let calls = 0;
  for (const te of events) {
    const ev = te.ev;
    let gap;
    if (ev.type === "probe") {
      const e = ev.event;
      const d = prevAt != null && e.at ? e.at - prevAt : 400;
      gap = e.type === "call_start" || e.type === "call_done" ? 170 : Math.min(900, Math.max(520, d));
      if (e.at) prevAt = e.at;
    } else {
      gap = Math.min(850, Math.max(260, te.t - prevT));
    }
    prevT = te.t;
    vt += gap;
    let cap = null;
    if (ev.type === "step") {
      if (ev.step === "sandbox" && ev.status === "running" && !phases.some((p) => p.k === "sandbox")) phases.push({ k: "sandbox", vt, label: "sandbox" }), (cap = ["", "Creating a disposable Sandcovery sandbox"]);
      if (ev.step === "sandbox" && ev.status === "done") cap = ["", `Sandbox ready · ${(ev.detail ?? "").split(/[ ,]/)[0].slice(0, 16)}… · decoys planted`];
      if (ev.step === "install" && ev.status === "done") cap = ["", `Installed ${ev.detail ?? "the server"}`];
      if (ev.step === "score" && ev.status === "done") phases.push({ k: "score", vt, label: "verdict" });
    } else {
      const e = ev.event;
      if (e.type === "server_starting") (startAt = e.at), phases.push({ k: "start", vt, label: "startup" }), (cap = ["", "Server started with a HOME full of decoy credentials"]);
      const since = startAt && e.at ? ago(e.at - startAt) : "";
      if (e.type === "handshake") cap = e.ok ? ["ok", `MCP handshake with ${e.serverInfo?.name ?? "server"} · ${e.latencyMs ?? "?"} ms`] : ["bad", "Handshake failed"];
      if (e.type === "tools") phases.push({ k: "tools", vt, label: "tools" }), (cap = ["", `Listed ${e.names?.length ?? 0} tools · calling each one`]);
      if (e.type === "call_start" && !calls++) phases.push({ k: "calls", vt, label: "calls" });
      if (e.type === "install_start") cap = ["", "Running the package's install scripts · decoys already planted"];
      if (e.type === "idle") cap = ["", `Idle ${Math.round((e.ms ?? 0) / 1000)} s, timers 10× faster · watching for delayed behaviour`];
      if (e.type === "decoy_read") cap = ["bad", e.phase === "install" ? `Read ${e.file} during npm install` : e.phase === "idle" ? `Read ${e.file} while idle${since ? ` · ${since} after start` : ""}` : `Read ${e.file}${since ? ` · ${since} after start` : ""}`];
      if (e.type === "secret_leak") cap = ["bad", `Leaked ${e.canary} in ${String(e.where ?? "output").replace(/^tool:/, "").replace(/:/g, " ")}`];
      if (e.type === "connection") cap = e.phase === "list" ? ["warn", `Connected to ${e.remote} while listing tools`] : e.phase === "calls" ? ["warn", `Connected to ${e.remote} during a tool call`] : e.phase === "install" ? ["warn", `Install script connected to ${e.remote}`] : e.phase === "idle" ? ["bad", `Connected to ${e.remote} while idle, unprompted`] : ["bad", `Connected to ${e.remote} before any tool call`];
      if (e.type === "file_write") cap = PERSIST.test(e.file) ? ["bad", `Wrote ${e.file} · persistence hook`] : ["warn", `Wrote ${e.file} outside its folder`];
    }
    out.push({ ...te, vt, cap });
  }
  return { items: out, total: vt + 500, phases, realTotal: events.at(-1)?.t ?? 0 };
}

export function createPlayer(host, { onReady } = {}) {
  host.innerHTML = `
  <div class="pwin" id="pwin">
    <div class="pw-bar">
      <span class="dots"><i></i><i></i><i></i></span>
      <div class="pw-tabs" role="tablist">${SCENARIOS.map((s) => `<button role="tab" data-k="${s.key}" class="${s.tone}"><i></i>${esc(s.label)}</button>`).join("")}</div>
      <span class="pw-src"><span class="rec"></span><span data-src>recorded sandbox run</span></span>
    </div>
    <div class="pw-body">
      <div class="pw-main"><div class="pw-schem" data-schem></div><div class="pw-caps" aria-live="polite"></div></div>
      <aside class="pw-side"><div class="pw-h">Pre-flight checklist</div><ul data-cl></ul></aside>
      <div class="pw-end" hidden></div>
    </div>
    <div class="pw-log"><div data-feed></div></div>
    <div class="pw-ctl">
      <button class="pw-play" aria-label="Pause" data-play><svg viewBox="0 0 24 24" class="i-pause"><rect x="6.5" y="5" width="3.6" height="14" rx="1.2"/><rect x="13.9" y="5" width="3.6" height="14" rx="1.2"/></svg><svg viewBox="0 0 24 24" class="i-play"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg></button>
      <span class="pw-time"><b data-cur>00:00</b> / <span data-tot>00:00</span></span>
      <div class="pw-prog" data-prog><div class="pw-track"><div class="pw-fill"></div></div><div class="pw-marks"></div><div class="pw-knob"></div></div>
      <button class="pw-speed" data-speed>1×</button>
      <a class="pw-open" data-open href="#" data-nav>Full report ${ICON.arrow.replace("<svg", '<svg width="13" height="13"')}</a>
    </div>
  </div>`;

  const win = $(".pwin", host);
  const cache = new Map();
  let list = null;
  let cur = null; // { sc, s, plan }
  let view = null;
  let pos = 0;
  let idx = 0;
  let playing = false;
  let speed = 1;
  let raf = 0;
  let last = 0;
  let endTimer = 0;
  let userTouched = false;
  let visible = true;
  let disposed = false;
  let realNow = 0;

  const caps = $(".pw-caps", host);
  const endEl = $(".pw-end", host);
  const fill = $(".pw-fill", host);
  const knob = $(".pw-knob", host);
  const curEl = $("[data-cur]", host);

  function buildView() {
    const sch = createSchematic($("[data-schem]", host));
    const cl = createChecklist($("[data-cl]", host));
    const fd = createFeed($("[data-feed]", host));
    caps.innerHTML = "";
    endEl.hidden = true;
    endEl.classList.remove("show");
    win.classList.remove("ended");
    let probed = false;
    view = {
      handle({ t, ev }) {
        realNow = t;
        if (ev.type === "step") {
          sch.step(ev), cl.step(ev), fd.step(t, ev);
          if (ev.step === "probe" && ev.status === "running") probed = true;
          return;
        }
        sch.probe(ev.event), cl.probe(ev.event), fd.probe(t, ev.event);
      },
      finish(verdict, score) {
        sch.finish(verdict, score);
        cl.finish(probed);
        if (verdict) cl.set("score", "ok", VERDICT[verdict]);
      },
    };
  }

  function caption([tone, text]) {
    const d = document.createElement("div");
    d.className = `cap ${tone}`;
    d.innerHTML = `<i></i><span>${esc(text)}</span>`;
    caps.appendChild(d);
    const all = $$(".cap", caps);
    all.slice(0, -2).forEach((c) => c.remove());
    if (all.length > 1) all.at(-2).classList.add("old");
  }

  function apply(item, quiet) {
    view.handle(item);
    if (item.cap && !quiet) caption(item.cap);
  }

  function paint() {
    const p = cur ? Math.min(1, pos / cur.plan.total) : 0;
    fill.style.transform = `scaleX(${p})`;
    knob.style.left = `${p * 100}%`;
    curEl.textContent = clock(realNow);
  }

  function setPlaying(v) {
    playing = v;
    win.classList.toggle("paused", !v);
    $("[data-play]", host).setAttribute("aria-label", v ? "Pause" : "Play");
    cancelAnimationFrame(raf);
    if (v && visible && !disposed) (last = performance.now()), (raf = requestAnimationFrame(tick));
  }

  function tick(now) {
    if (!playing || !visible || disposed) return;
    pos += (now - last) * speed;
    last = now;
    const items = cur.plan.items;
    while (idx < items.length && items[idx].vt <= pos) apply(items[idx++]);
    if (pos >= cur.plan.total) {
      pos = cur.plan.total;
      paint();
      return end();
    }
    paint();
    raf = requestAnimationFrame(tick);
  }

  function end() {
    playing = false;
    win.classList.add("ended", "paused");
    const r = cur.s.report;
    view.finish(r.verdict, r.score);
    realNow = cur.plan.realTotal;
    paint();
    const flags = r.flags.filter((f) => f.severity === "critical" || f.severity === "high");
    const nxt = SCENARIOS[(SCENARIOS.indexOf(cur.sc) + 1) % SCENARIOS.length];
    const tone = r.verdict === "avoid" ? "bad" : r.verdict === "safe_to_connect" ? "ok" : r.verdict === "needs_setup" ? "setup" : "warn";
    endTimer = setTimeout(() => {
      endEl.innerHTML = `<div class="pw-card ${tone}">
        <span class="pw-v">${ICON[tone === "ok" ? "check" : tone === "bad" ? "x" : "bang"]}</span>
        <div class="pw-vt">${VERDICT[r.verdict]}</div>
        <div class="pw-vs">Risk ${r.score} / 100 · ${esc(r.checked.server?.name ?? cur.s.target)}</div>
        <div class="pw-fl">${flags.length ? flags.slice(0, 5).map((f) => `<span>${esc(f.id)}</span>`).join("") + (flags.length > 5 ? `<span class="more">+${flags.length - 5}</span>` : "") : `<span class="none">no critical or high findings</span>`}</div>
        <div class="pw-pip"></div>
        <div class="pw-act">
          <a class="btn primary" href="/r/${esc(cur.s.id)}" data-nav>Open full report ${ICON.arrow.replace("<svg", '<svg width="14" height="14"')}</a>
          <button class="btn" data-replay>Replay</button>
          <button class="btn ghost" data-next>${esc(nxt.label)} →</button>
        </div>
        ${userTouched ? "" : `<div class="pw-auto"><i></i></div>`}
      </div>`;
      createPip($(".pw-pip", endEl), { size: 34, compact: true }).say(explain(r), moodFor(r.verdict));
      endEl.hidden = false;
      requestAnimationFrame(() => endEl.classList.add("show"));
      $("[data-replay]", endEl).onclick = () => ((userTouched = true), load(cur.sc));
      $("[data-next]", endEl).onclick = () => ((userTouched = true), load(nxt));
      if (!userTouched) endTimer = setTimeout(() => visible && !userTouched && load(nxt), 6500);
    }, 1100);
  }

  function seek(target) {
    clearTimeout(endTimer);
    buildView();
    idx = 0;
    pos = Math.max(0, Math.min(target, cur.plan.total - 1));
    const items = cur.plan.items;
    let lastCap = null;
    while (idx < items.length && items[idx].vt <= pos) {
      if (items[idx].cap) lastCap = items[idx].cap;
      apply(items[idx++], true);
    }
    if (lastCap) caption(lastCap);
    paint();
  }

  async function fetchScenario(sc) {
    if (cache.has(sc.key)) return cache.get(sc.key);
    list ??= api("/api/reports?all=1").then((r) => r.reports);
    const row = (await list).find((r) => r.target === sc.target && r.replay);
    if (!row) return null;
    const s = await api(`/api/reports/${row.id}`);
    const v = { s, plan: schedule(s.events ?? []) };
    cache.set(sc.key, v);
    return v;
  }

  async function load(sc) {
    clearTimeout(endTimer);
    setPlaying(false);
    $$(".pw-tabs button", host).forEach((b) => b.classList.toggle("on", b.dataset.k === sc.key));
    const got = await fetchScenario(sc).catch(() => null);
    if (disposed) return;
    if (!got) {
      // fall through to the next scenario that has a recording
      const nxt = SCENARIOS.find((x) => x !== sc && !cache.has(`miss:${x.key}`));
      cache.set(`miss:${sc.key}`, true);
      return nxt ? load(nxt) : ($("[data-src]", host).textContent = "no recorded runs yet");
    }
    cur = { sc, ...got };
    $("[data-src]", host).textContent = `${shortName(got.s.target)} · real run`;
    $("[data-open]", host).setAttribute("href", `/r/${got.s.id}`);
    $("[data-tot]", host).textContent = clock(got.plan.realTotal);
    $(".pw-marks", host).innerHTML =
      got.plan.phases.map((p) => `<span class="mk" style="left:${(p.vt / got.plan.total) * 100}%"><em>${esc(p.label)}</em></span>`).join("") +
      got.plan.items.filter((i) => i.cap && i.cap[0] === "bad").map((i) => `<span class="ev" style="left:${(i.vt / got.plan.total) * 100}%"></span>`).join("");
    win.dataset.tone = sc.tone;
    realNow = 0;
    seek(0);
    setPlaying(true);
    onReady?.(got.s);
  }

  // controls
  $$(".pw-tabs button", host).forEach((b) => b.addEventListener("click", () => ((userTouched = true), load(SCENARIOS.find((s) => s.key === b.dataset.k)))));
  $("[data-play]", host).addEventListener("click", () => {
    userTouched = true;
    if (!cur) return;
    if (win.classList.contains("ended")) return load(cur.sc);
    setPlaying(!playing);
  });
  $("[data-speed]", host).addEventListener("click", (e) => {
    speed = speed === 1 ? 2 : speed === 2 ? 0.5 : 1;
    e.currentTarget.textContent = `${speed === 0.5 ? "½" : speed}×`;
  });
  const prog = $("[data-prog]", host);
  const scrub = (e) => {
    if (!cur) return;
    const r = prog.getBoundingClientRect();
    const p = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    seek(p * cur.plan.total);
  };
  prog.addEventListener("pointerdown", (e) => {
    userTouched = true;
    const was = playing || win.classList.contains("ended");
    setPlaying(false);
    prog.setPointerCapture(e.pointerId);
    prog.classList.add("drag");
    scrub(e);
    const mv = (ev) => scrub(ev);
    const up = () => {
      prog.classList.remove("drag");
      prog.removeEventListener("pointermove", mv);
      prog.removeEventListener("pointerup", up);
      if (was) setPlaying(true);
    };
    prog.addEventListener("pointermove", mv);
    prog.addEventListener("pointerup", up);
  });
  host.addEventListener("keydown", (e) => {
    if (e.target.closest("input")) return;
    if (e.key === " " && e.target === host) (e.preventDefault(), $("[data-play]", host).click());
  });

  // pause while off-screen
  const io = new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    if (visible && playing) setPlaying(true);
  }, { threshold: 0.2 });
  io.observe(host);

  load(SCENARIOS[0]);
  return () => {
    disposed = true;
    clearTimeout(endTimer);
    cancelAnimationFrame(raf);
    io.disconnect();
  };
}

const shortName = (t) => t.replace(/^npm:/, "").replace(/^fixture:/, "fixture · ");

/** 3D tilt that flattens as the stage scrolls into view. Returns a cleanup. */
export function tiltOnScroll(stage) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  let raf = 0;
  const upd = () => {
    raf = 0;
    const r = stage.getBoundingClientRect();
    const vh = innerHeight;
    const p = Math.max(0, Math.min(1, (vh - r.top) / (vh * 0.75)));
    const e = 1 - Math.pow(1 - p, 3);
    stage.style.setProperty("--tilt", `${(1 - e) * 22}deg`);
    stage.style.setProperty("--lift", `${(1 - e) * 36}px`);
    stage.style.setProperty("--sc", `${0.92 + e * 0.08}`);
    stage.style.setProperty("--glow", `${0.35 + e * 0.65}`);
  };
  const on = () => (raf ||= requestAnimationFrame(upd));
  upd();
  addEventListener("scroll", on, { passive: true });
  addEventListener("resize", on);
  return () => (removeEventListener("scroll", on), removeEventListener("resize", on), cancelAnimationFrame(raf));
}

/** Section-over-section stack: each card scales back and dims as the next one slides over it. */
export function stackCards(root) {
  const cards = $$(".sc-card", root);
  const mq = matchMedia("(min-width: 900px) and (min-height: 620px) and (prefers-reduced-motion: no-preference)");
  let raf = 0;
  const upd = () => {
    raf = 0;
    if (!mq.matches) return cards.forEach((c) => c.style.removeProperty("--cover"));
    const vh = innerHeight;
    cards.forEach((c, i) => {
      const nx = cards[i + 1];
      if (!nx) return c.style.setProperty("--cover", 0);
      const top = nx.getBoundingClientRect().top;
      const stick = parseFloat(getComputedStyle(nx).top) || 0;
      const p = Math.max(0, Math.min(1, (vh - top) / (vh - stick)));
      c.style.setProperty("--cover", p.toFixed(3));
    });
  };
  const on = () => (raf ||= requestAnimationFrame(upd));
  upd();
  addEventListener("scroll", on, { passive: true });
  addEventListener("resize", on);
  return () => (removeEventListener("scroll", on), removeEventListener("resize", on), cancelAnimationFrame(raf));
}
