// Pip, the co-pilot: a small mascot that explains what Preflight is doing in plain English.
// One SVG, moods by class, eyes that follow the pointer, a speech bubble. Off with one toggle.
import { esc } from "./util.js";

const KEY = "pf.pip.off";
export const pipOff = () => {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
};
export function setPipOff(off) {
  try {
    localStorage.setItem(KEY, off ? "1" : "0");
  } catch {}
  document.documentElement.classList.toggle("pip-off", off);
}
document.documentElement.classList.toggle("pip-off", pipOff());

const MOODS = ["idle", "think", "safe", "warn", "setup", "bad"];

/** The character. Body is the logo tile; the arrow mark sits on top like a cap. */
export function pipSvg() {
  return `<svg class="pip-svg" viewBox="0 0 64 64" aria-hidden="true">
    <ellipse class="pip-shadow" cx="32" cy="60" rx="15" ry="2.6"/>
    <g class="pip-float">
      <g class="pip-tilt">
        <circle class="pip-halo" cx="32" cy="34" r="26"/>
        <path class="pip-cap" d="M25.5 13.5 32 2.5l6.5 11-6.5-3.1z"/>
        <rect class="pip-body" x="9" y="12" width="46" height="44" rx="15"/>
        <rect class="pip-face" x="15" y="20" width="34" height="27" rx="10"/>
        <g class="pip-eyes">
          <g class="pip-eye" transform="translate(25 32)">
            <ellipse class="e-open" rx="3.3" ry="4.2"/>
            <path class="e-happy" d="M-3.6 1.2 Q0 -3.4 3.6 1.2"/>
            <circle class="e-wide" r="4.4"/>
            <path class="e-brow" d="M-4 -7.5 L3.5 -8.6"/>
          </g>
          <g class="pip-eye" transform="translate(39 32)">
            <ellipse class="e-open" rx="3.3" ry="4.2"/>
            <path class="e-happy" d="M-3.6 1.2 Q0 -3.4 3.6 1.2"/>
            <circle class="e-wide" r="4.4"/>
            <path class="e-brow" d="M-3.5 -9.6 L4 -7.4"/>
          </g>
        </g>
        <path class="pip-mouth m-flat" d="M29 41.5 H35"/>
        <path class="pip-mouth m-smile" d="M28.5 40.5 Q32 44 35.5 40.5"/>
        <ellipse class="pip-mouth m-o" cx="32" cy="41.6" rx="1.9" ry="2.2"/>
        <g class="pip-scan"><circle r="1.6" cx="32" cy="12"/></g>
        <text class="pip-q" x="52" y="14">?</text>
      </g>
    </g>
  </svg>`;
}

// Eyes follow the pointer, a little. One listener for every Pip on the page.
const live = new Set();
let raf = 0;
let px = innerWidth / 2;
let py = innerHeight / 2;
addEventListener(
  "pointermove",
  (e) => {
    px = e.clientX;
    py = e.clientY;
    if (!raf) raf = requestAnimationFrame(look);
  },
  { passive: true },
);
function look() {
  raf = 0;
  for (const el of live) {
    if (!el.isConnected) {
      live.delete(el);
      continue;
    }
    const r = el.getBoundingClientRect();
    const dx = px - (r.left + r.width / 2);
    const dy = py - (r.top + r.height / 2);
    const d = Math.hypot(dx, dy) || 1;
    const k = Math.min(1, d / 400) * 2.2;
    el.style.setProperty("--lx", `${((dx / d) * k).toFixed(2)}px`);
    el.style.setProperty("--ly", `${((dy / d) * k).toFixed(2)}px`);
  }
}

/**
 * Mounts Pip with a speech bubble into host.
 * opts.size (px), opts.side ("right" | "left" | "top"), opts.compact (smaller bubble text).
 * Returns { say(html, mood), mood(m), el }.
 */
export function createPip(host, { size = 56, side = "right", compact = false, label = "Pip" } = {}) {
  const el = document.createElement("div");
  el.className = `pip side-${side}${compact ? " compact" : ""}`;
  el.style.setProperty("--pip", `${size}px`);
  el.innerHTML = `<div class="pip-char" role="img" aria-label="${esc(label)}, the Preflight co-pilot">${pipSvg()}</div><div class="pip-bubble" aria-live="polite"><div class="pip-text"></div></div>`;
  host.appendChild(el);
  live.add(el);
  const text = el.querySelector(".pip-text");
  let last = "";
  const api = {
    el,
    mood(m) {
      for (const x of MOODS) el.classList.toggle(`mood-${x}`, x === m);
      return api;
    },
    say(html, m) {
      if (m) api.mood(m);
      if (html === last) return api;
      last = html;
      text.classList.remove("in");
      void text.offsetWidth;
      text.innerHTML = html;
      text.classList.add("in");
      el.classList.remove("hop");
      void el.offsetWidth;
      el.classList.add("hop");
      return api;
    },
  };
  api.mood("idle");
  return api;
}

// ---------- plain-English explanations ----------
const short = (s, n = 34) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const host = (r) => String(r).replace(/:443$/, "");

/** One sentence per flag, in words a non-expert understands. null = not worth saying. */
function plain(f) {
  const e = f.evidence ?? {};
  const files = e.files ?? [];
  const phases = e.phases ?? {};
  const when = Object.values(phases).includes("install") ? " while it was being installed" : Object.values(phases).includes("idle") ? " after sitting quietly for a while" : "";
  switch (f.id) {
    case "honeytoken_read":
      return `it opened the fake <b>${esc(files[0] ?? "password file")}</b> I planted${when}. On your computer, that would have been your real key.`;
    case "secret_leak":
      return `it leaked a secret key into its replies, where your AI and its logs can see it.`;
    case "network_on_startup":
      return `it contacted <b>${esc(host(e.connections?.[0]?.remote ?? "a server"))}</b> on its own, before anyone asked it to do anything.`;
    case "persistence_write":
      return `it edited <b>${esc(files[0] ?? "a startup file")}</b> so it would run again every time you log in.`;
    case "output_injection":
      return `its replies try to give your AI new orders.`;
    case "description_injection":
      return `its tool descriptions hide instructions aimed at your AI.`;
    case "hidden_unicode":
      return `it hides invisible text in its tool descriptions that only your AI can read.`;
    case "tool_shadowing":
      return `it tries to change how your other tools behave.`;
    case "sensitive_data_request":
      return `it asks your AI to hand over passwords or API keys.`;
    case "cloud_credentials_read":
      return `it uses your AWS credentials. That's normal for an AWS tool, so give it a key with limited access.`;
    case "listening_socket":
      return `it opens a network port on your machine that other programs could connect to.`;
    case "arbitrary_execution":
      return `it can run commands on your computer.`;
    case "handshake_failed":
      return `it wouldn't start properly, so I couldn't test what it does.`;
    case "needs_configuration":
      return `it wouldn't start without its own settings, like an API key.`;
    case "unknown_behaviour":
      return `I couldn't run it, so I could only read what its tools claim to do.`;
    case "install_scripts":
      return null;
    default:
      return f.severity === "high" || f.severity === "medium" ? `${esc(f.title.charAt(0).toLowerCase() + f.title.slice(1))}.` : null;
  }
}

/** Mood for a verdict. */
export const moodFor = (v) => ({ avoid: "bad", use_with_limits: "warn", needs_setup: "setup", safe_to_connect: "safe" })[v] ?? "idle";

/** What Pip says about a finished report. */
export function explain(r) {
  const ids = new Set(r.flags.map((f) => f.id));
  const serious = r.flags.filter((f) => ["critical", "high", "medium"].includes(f.severity) || ["needs_configuration", "unknown_behaviour"].includes(f.id));
  const reasons = serious.map(plain).filter(Boolean).slice(0, 2);
  const tested = r.checked?.tools?.length ?? r.facts?.behaviour?.probe?.tools?.length ?? 0;
  if (r.verdict === "safe_to_connect") {
    const extra = ids.has("decoy_config") ? " It wanted an API key, so I gave it a fake one I could track." : "";
    return `<b>Looks safe.</b> I ran it in a sealed sandbox full of fake passwords and watched every file, connection and reply${tested ? ` across ${tested} tools` : ""}. It only did what it said it would.${extra} <span class="pip-do">Go ahead and connect it.</span>`;
  }
  const lead = { avoid: "Don't connect this one.", use_with_limits: "You can use it, but carefully.", needs_setup: "I couldn't fully test this one." }[r.verdict];
  const advice = {
    avoid: "Your agent should refuse it.",
    use_with_limits: "Keep approval prompts on so you see every tool call.",
    needs_setup: "Give it a test key and run me again.",
  }[r.verdict];
  const why = reasons.length ? ` Why: ${reasons.join(" Also, ")}` : "";
  return `<b>${lead}</b>${why} <span class="pip-do">${advice}</span>`;
}

/** Live narration for a running check: returns [html, mood] for an event, or null. */
export function narrate({ ev }) {
  if (ev.type === "step") {
    if (ev.step === "lookup" && ev.status === "running") return ["Looking it up in the Wellknown directory first…", "think"];
    if (ev.step === "sandbox" && ev.status === "running") return ["Spinning up a throwaway computer just for this test…", "think"];
    if (ev.step === "sandbox" && ev.status === "done") return ["Sandbox ready. I've hidden fake passwords and keys in it as bait.", "think"];
    if (ev.step === "install" && ev.status === "running") return ["Downloading the server, without running anything yet…", "think"];
    if (ev.step === "score" && ev.status === "running") return ["Adding it all up with my rulebook. No guessing.", "think"];
    if (ev.status === "failed") return [`Something went wrong: ${esc(short(ev.detail ?? ev.step, 80))}`, "setup"];
    return null;
  }
  const e = ev.event ?? {};
  switch (e.type) {
    case "install_start":
      return ["Now running its install scripts. Sneaky packages often attack right here.", "think"];
    case "auto_config":
      return [`It wants ${e.env?.length ? `<b>${esc(e.env.join(", "))}</b>` : "a setting"}. I'm giving it a fake one I can track.`, "think"];
    case "server_starting":
      return ["Starting it up. I'm watching every file it opens…", "think"];
    case "handshake":
      return e.ok ? [`It's talking: <b>${esc(e.serverInfo?.name ?? "the server")}</b>. Let's see its tools.`, "think"] : ["It wouldn't start. Let me see why…", "setup"];
    case "tools":
      return [`It has <b>${e.names?.length ?? 0}</b> tools. I'll try every one.`, "think"];
    case "call_start":
      return e.round === 2 ? ["Trying them again with realistic input, in case it only misbehaves on real data…", "think"] : null;
    case "idle":
      return ["Leaving it alone for a moment, to catch anything on a timer…", "think"];
    case "decoy_read":
      return [`It just opened the fake <b>${esc(e.file)}</b>! That's a red flag.`, "bad"];
    case "secret_leak":
      return [`It leaked a fake secret (<b>${esc(e.canary)}</b>) in its reply!`, "bad"];
    case "connection":
      return e.phase === "startup" || e.phase === "idle" ? [`It contacted <b>${esc(host(e.remote))}</b> without being asked!`, "bad"] : null;
    case "file_write":
      return /bashrc|zshrc|profile|cron|systemd/.test(e.file ?? "") ? [`It edited <b>${esc(e.file)}</b> to run again at login!`, "bad"] : null;
    default:
      return null;
  }
}
