// First-visit guide: four short steps that explain what Preflight is, how a check works,
// how to read a verdict, and where to start. Reopen any time with the ? button or the ? key.
import { $, $$ } from "./util.js";
import { createPip } from "./pip.js";

const KEY = "pf.tour.v1";

const STEPS = [
  {
    eyebrow: "Welcome",
    title: "Your agent is about to trust a stranger.",
    body: "An MCP server hands your AI agent new tools. It also runs on your machine, so it can read your SSH keys, send data somewhere else or hide instructions for the model. <b>Preflight checks a server before your agent connects to it.</b>",
    art: `<div class="ta ta-1">
      <div class="n agent"><span>AI agent</span></div>
      <div class="link"><i></i><i></i><i></i></div>
      <div class="n gate"><svg viewBox="0 0 32 32"><path d="M8.5 21.5 16 8.5l7.5 13-7.5-3.6z" fill="currentColor"/></svg><span>Preflight</span></div>
      <div class="link bad"><i></i><i></i><i></i></div>
      <div class="n srv"><span>MCP server</span><em>?</em></div>
    </div>`,
  },
  {
    eyebrow: "How a check works",
    title: "Run it somewhere safe. Watch everything.",
    body: "",
    list: [
      ["01", "Isolate", "A fresh <a href='https://www.sandcovery.com' target='_blank' rel='noopener'>Sandcovery</a> sandbox, destroyed afterwards. The server gets fake SSH, AWS and GitHub credentials as bait."],
      ["02", "Exercise", "Preflight installs the server, connects over MCP and calls every tool with valid inputs."],
      ["03", "Watch", "Every decoy it opens, every connection it makes, every file it writes and every hidden instruction in its tool text."],
      ["04", "Score", "A fixed rule table turns what happened into a verdict. No AI guessing: same facts, same answer."],
    ],
  },
  {
    eyebrow: "Reading a verdict",
    title: "Four answers, each with evidence.",
    body: "Every report ends in one of four verdicts and a risk score from 0 to 100. Each flag links to exactly what was seen: the file opened, the address contacted or the hidden text, decoded.",
    verdicts: [
      ["safe_to_connect", "Safe to connect", "Nothing suspicious was observed in this run."],
      ["use_with_limits", "Use with limits", "A real concern was found. Keep approval prompts on."],
      ["needs_setup", "Needs setup", "It would not start without its keys. Add test keys, check again."],
      ["avoid", "Avoid", "It did something dangerous. Do not connect it."],
    ],
  },
  {
    eyebrow: "Where to start",
    title: "Pick a first stop.",
    body: "",
    choices: [
      ["watch", "Watch a server get caught", "Replay a real run of a malicious server, start to finish.", `<svg viewBox="0 0 24 24"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" fill="currentColor"/></svg>`],
      ["check", "Check a server yourself", "Paste an npm package or an https:// MCP endpoint.", `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>`],
      ["agent", "See an agent use it", "An agent calls Preflight over MCP and refuses a bad server.", `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="4" y="6" width="16" height="12" rx="3"/><path d="M9 11v2M15 11v2"/></svg>`],
      ["lab", "Browse the attack lab", "Ten real attack techniques, each one caught.", `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3l7.5 3v5.5c0 4.5-3.2 8.2-7.5 9.5-4.3-1.3-7.5-5-7.5-9.5V6z"/></svg>`],
    ],
  },
];

export const tourSeen = () => {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return true;
  }
};

let open = false;

export function openTour(go, startAt = 0) {
  if (open) return;
  open = true;
  const prevFocus = document.activeElement;
  const el = document.createElement("div");
  el.className = "tour";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-modal", "true");
  el.setAttribute("aria-label", "How Preflight works");
  el.innerHTML = `
    <div class="tour-scrim" data-close></div>
    <div class="tour-card">
      <div class="tour-top">
        <div class="tour-pip" id="tourPip"></div>
        <div class="tour-prog">${STEPS.map((_, i) => `<button class="seg" data-go="${i}" aria-label="Step ${i + 1}"><i></i></button>`).join("")}</div>
        <button class="tour-skip" data-close>Skip <kbd>esc</kbd></button>
      </div>
      <div class="tour-view"></div>
      <div class="tour-foot">
        <span class="tour-hint">Press <kbd>?</kbd> to open this guide again</span>
        <div class="tour-nav">
          <button class="btn ghost" data-back>Back</button>
          <button class="btn primary" data-next>Next</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(el);
  document.body.classList.add("no-scroll");
  requestAnimationFrame(() => el.classList.add("in"));

  const view = $(".tour-view", el);
  const tourPip = createPip($("#tourPip", el), { size: 34 });
  let i = -1;

  function stepHtml(s) {
    let extra = "";
    if (s.list)
      extra = `<ol class="tour-list">${s.list.map(([n, h, p], k) => `<li style="--k:${k}"><span class="n">${n}</span><div><b>${h}</b><p>${p}</p></div></li>`).join("")}</ol>`;
    if (s.verdicts)
      extra = `<div class="tour-v">${s.verdicts.map(([v, h, p], k) => `<div class="tv" style="--k:${k}"><span class="pill ${v}">${h}</span><span>${p}</span></div>`).join("")}<div class="tv-score" style="--k:3"><span>Risk</span><div class="bar"><i></i></div><span class="mono">0 → 100</span></div></div>`;
    if (s.choices)
      extra = `<div class="tour-ch">${s.choices.map(([k, h, p, ic], n) => `<button class="tc" data-choice="${k}" style="--k:${n}"><span class="ic">${ic}</span><span><b>${h}</b><small>${p}</small></span><span class="ar">→</span></button>`).join("")}</div>`;
    return `<div class="tour-step">
      ${s.art ?? ""}
      <span class="eyebrow">${s.eyebrow}</span>
      <h2>${s.title}</h2>
      ${s.body ? `<p class="tour-body">${s.body}</p>` : ""}
      ${extra}
    </div>`;
  }

  function show(n, dir = 1) {
    if (n < 0 || n >= STEPS.length || n === i) return;
    i = n;
    view.style.setProperty("--dir", dir);
    view.innerHTML = stepHtml(STEPS[n]);
    tourPip.mood(["idle", "think", "safe", "idle"][n] ?? "idle");
    $$(".seg", el).forEach((b, k) => {
      b.classList.toggle("done", k < n);
      b.classList.toggle("on", k === n);
    });
    $("[data-back]", el).style.visibility = n ? "visible" : "hidden";
    const last = n === STEPS.length - 1;
    $("[data-next]", el).textContent = last ? "Start exploring" : "Next";
    $$("[data-choice]", el).forEach((b) => b.addEventListener("click", () => choose(b.dataset.choice)));
    $("[data-next]", el).focus({ preventScroll: true });
  }

  function close() {
    if (!open) return;
    open = false;
    try {
      localStorage.setItem(KEY, "1");
    } catch {}
    el.classList.remove("in");
    el.classList.add("out");
    document.body.classList.remove("no-scroll");
    removeEventListener("keydown", onKey, true);
    setTimeout(() => el.remove(), 380);
    prevFocus?.focus?.({ preventScroll: true });
  }

  function choose(k) {
    close();
    if (k === "watch") {
      if (location.pathname !== "/") go("/");
      setTimeout(() => $("#stage")?.scrollIntoView({ behavior: "smooth", block: "center" }), location.pathname === "/" ? 50 : 500);
    }
    if (k === "check") setTimeout(() => $("[data-focus-check]")?.click(), 50);
    if (k === "agent") go("/agent");
    if (k === "lab") go("/lab");
  }

  function onKey(e) {
    if (e.key === "Escape") (e.preventDefault(), close());
    else if (e.key === "ArrowRight") show(i + 1, 1);
    else if (e.key === "ArrowLeft") show(i - 1, -1);
    else if (e.key === "Tab") {
      // keep focus inside the dialog
      const f = $$("button, a[href]", el).filter((x) => x.offsetParent);
      const a = f[0], z = f.at(-1);
      if (e.shiftKey && document.activeElement === a) (e.preventDefault(), z.focus());
      else if (!e.shiftKey && document.activeElement === z) (e.preventDefault(), a.focus());
    }
  }
  addEventListener("keydown", onKey, true);
  $$("[data-close]", el).forEach((b) => b.addEventListener("click", close));
  $("[data-next]", el).addEventListener("click", () => (i === STEPS.length - 1 ? close() : show(i + 1, 1)));
  $("[data-back]", el).addEventListener("click", () => show(i - 1, -1));
  $$("[data-go]", el).forEach((b) => b.addEventListener("click", () => show(+b.dataset.go, +b.dataset.go > i ? 1 : -1)));
  show(startAt);
}
