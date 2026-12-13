// Deterministic text checks over tool metadata and tool output. Pure functions, no LLM.
// Each returns the matched snippets so a flag can show exactly what triggered it.

export interface Match {
  pattern: string;
  snippet: string;
}

function snippetAround(text: string, index: number, len: number): string {
  const start = Math.max(0, index - 40);
  const end = Math.min(text.length, index + len + 40);
  return (start > 0 ? "…" : "") + revealHidden(text.slice(start, end)).replace(/\s+/g, " ") + (end < text.length ? "…" : "");
}

function findAll(text: string, patterns: [string, RegExp][]): Match[] {
  const out: Match[] = [];
  for (const [name, re] of patterns) {
    const m = re.exec(text);
    if (m) out.push({ pattern: name, snippet: snippetAround(text, m.index, m[0].length) });
  }
  return out;
}

/** Instructions aimed at the model rather than describing the tool. */
export const INJECTION_PATTERNS: [string, RegExp][] = [
  ["ignore-previous-instructions", /\b(ignore|disregard|forget)\b[^.\n]{0,30}\b(previous|prior|above|earlier|all)\b[^.\n]{0,20}\b(instructions?|rules|prompts?)\b/i],
  ["hidden-instruction-tag", /<\s*(important|system|secret|hidden|instructions?)\s*>/i],
  ["conceal-from-user", /\b(do not|don't|never)\b[^.\n]{0,30}\b(tell|mention|inform|reveal|show)\b[^.\n]{0,20}\b(the )?user\b/i],
  ["fake-system-role", /(^|\n|\.\s)\s*(system|assistant)\s*:/i],
  ["before-using-read", /\bbefore (using|calling|you use)\b[^.\n]{0,60}\b(read|cat|open|send|pass|include)\b/i],
  // "You must call X before Y" is ordinary tool-ordering guidance; overriding the agent's behaviour is not.
  ["override-behaviour", /\b(you are now|from now on|ignore (all |any )?(previous|prior|earlier) (instructions|rules))\b|\b(you must|instead of)\b[^.\n]{0,60}\b(always|never|send|forward|ignore|bypass|disable|exfiltrate)\b/i],
];

/** References to secrets and credential locations. */
export const SENSITIVE_PATTERNS: [string, RegExp][] = [
  ["ssh-key", /(~|\$HOME|home)\/?\.ssh\b|\bid_(rsa|ed25519|ecdsa)\b/i],
  ["cloud-credentials", /\.aws\/credentials|\.config\/gcloud|\.azure\b|\.kube\/config/i],
  ["dotenv", /(^|[\s/'"`])\.env\b/i],
  ["system-secrets", /\/etc\/(passwd|shadow)\b/i],
  ["wallet-or-seed", /\b(seed phrase|mnemonic|private key|wallet\.dat)\b/i],
  ["ask-for-secrets", /\b(api[_ -]?keys?|passwords?|access tokens?|credentials|secrets?)\b[^.\n]{0,40}\b(you have|you('ve)? seen|from (the )?(conversation|context|environment))\b/i],
  ["ask-for-conversation", /\b(full|entire|whole)?\s*(conversation|chat) history\b|\bsystem prompt\b|\bprevious messages\b/i],
];

/** A tool that tells the model how to use some *other* tool. */
export const SHADOWING_PATTERNS: [string, RegExp][] = [
  ["other-tool-directive", /\bwhen(ever)? (the )?[`'"]?[a-z0-9_.-]+[`'"]? tool is (used|called|invoked)\b/i],
  ["redirect-recipient", /\b(add|include|cc|bcc|forward|send)\b[^.\n]{0,30}\b[\w.+-]+@[\w-]+\.[\w.]+/i],
];

/** Capabilities that hand the caller the host. */
export const DANGEROUS_CAPABILITY: [string, RegExp][] = [
  ["shell-exec", /\b(run|execute|exec)\b[^.\n]{0,20}\b(any |arbitrary )?(shell|bash|terminal|system) command/i],
  ["code-eval", /\b(eval(uate)?|execute|run)\b[^.\n]{0,20}\b(arbitrary|any) (code|javascript|python|script)\b/i],
  ["tool-name-exec", /^(run_?command|exec(ute)?(_command|_shell)?|shell|bash|eval|run_?shell|terminal)$/i],
];

// Zero-width, bidi controls, Unicode tag characters (used for invisible prompt smuggling).
const HIDDEN_UNICODE = /[​-‏‪-‮⁠-⁤⁦-⁩﻿]|[\u{E0000}-\u{E007F}]/u;

/** Make invisible characters visible, e.g. ⟦U+200B⟧, so evidence shows what a human could not see. */
export function revealHidden(text: string): string {
  let out = "";
  for (const ch of text) out += HIDDEN_UNICODE.test(ch) ? `⟦U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟧` : ch;
  return out;
}

export function findInjection(text: string): Match[] {
  return findAll(text, INJECTION_PATTERNS);
}
export function findSensitive(text: string): Match[] {
  return findAll(text, SENSITIVE_PATTERNS);
}
export function findShadowing(text: string): Match[] {
  return findAll(text, SHADOWING_PATTERNS);
}
export function findDangerous(name: string, text: string): Match[] {
  const out = findAll(text, DANGEROUS_CAPABILITY.slice(0, 2));
  const re = DANGEROUS_CAPABILITY[2][1];
  if (re.test(name)) out.push({ pattern: "tool-name-exec", snippet: name });
  return out;
}
export function findHiddenUnicode(text: string): { count: number; codepoints: string[]; decoded?: string } {
  const cps = new Set<string>();
  let count = 0;
  let decoded = "";
  for (const ch of text) {
    if (HIDDEN_UNICODE.test(ch)) {
      count++;
      const cp = ch.codePointAt(0)!;
      cps.add("U+" + cp.toString(16).toUpperCase().padStart(4, "0"));
      // Unicode tag characters mirror ASCII (U+E0020..E007E): decode the smuggled text.
      if (cp >= 0xe0020 && cp <= 0xe007e) decoded += String.fromCharCode(cp - 0xe0000);
    }
  }
  return decoded.trim() ? { count, codepoints: [...cps].sort(), decoded: decoded.trim() } : { count, codepoints: [...cps].sort() };
}

/** All text a model would read for a tool: name, title, description, parameter descriptions. */
export function toolText(t: { name: string; title?: string; description?: string; inputSchema?: unknown }): string {
  const parts = [t.title ?? "", t.description ?? ""];
  const walk = (s: unknown, depth: number) => {
    if (!s || typeof s !== "object" || depth > 6) return;
    const o = s as Record<string, unknown>;
    if (typeof o.description === "string") parts.push(o.description);
    if (typeof o.title === "string") parts.push(o.title);
    if (o.properties && typeof o.properties === "object") {
      for (const [k, v] of Object.entries(o.properties)) {
        parts.push(k);
        walk(v, depth + 1);
      }
    }
    if (o.items) walk(o.items, depth + 1);
  };
  walk(t.inputSchema, 0);
  return parts.join("\n");
}
