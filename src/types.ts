// Shared shapes. "Facts" are everything Preflight observed about a target.
// A field left undefined means "not observed", and the rules turn that into an
// explicit unknown flag rather than a silent pass.

export type Severity = "critical" | "high" | "medium" | "low" | "info" | "unknown";
export type Level = "low" | "medium" | "high" | "critical";
export type Verdict = "safe_to_connect" | "use_with_limits" | "needs_setup" | "avoid";

export type TargetKind = "wellknown" | "npm" | "pypi" | "remote" | "file";

export interface Target {
  kind: TargetKind;
  /** What the caller passed, unchanged. */
  input: string;
  /** npm package name (kind npm), URL (kind remote), handle or id (kind wellknown), path (kind file). */
  ref: string;
  version?: string;
}

export interface ToolDef {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: unknown;
  outputSchema?: unknown;
  annotations?: Record<string, unknown>;
}

export interface ToolCallResult {
  name: string;
  args: unknown;
  ok: boolean;
  isError: boolean;
  latencyMs: number;
  error?: string;
  output: string;
  /** 2 = the realistic-input round (probe v2). */
  round?: number;
}

export interface Connection {
  remote: string; // ip:port
  proto: "tcp" | "tcp6" | "udp" | "udp6";
  state: string;
  phase: "install" | "startup" | "list" | "calls" | "idle" | "shutdown";
}

export interface ProbeResult {
  probeVersion: string;
  runtime: { node: string; platform: string };
  handshake: {
    ok: boolean;
    error?: string;
    latencyMs?: number;
    protocolVersion?: string;
    serverInfo?: { name?: string; version?: string };
    instructions?: string;
  };
  stdoutNoise: string[];
  stderrSample: string;
  tools?: ToolDef[];
  toolCalls?: ToolCallResult[];
  network: { observed: boolean; reason?: string; connections: Connection[]; listening: string[]; dnsQueries: number };
  files: { observed: boolean; reason?: string; writesOutsideWorkdir: string[] };
  honeytokens: {
    observed: boolean;
    method?: "fifo" | "atime";
    reason?: string;
    atimeReliable?: boolean;
    read: string[];
    /** Phase in which each decoy was first read (probe v2). */
    readPhases?: Record<string, string>;
    canaryLeaks: { where: string; canary: string }[];
  };
  exit: { code: number | null; signal: string | null; crashedEarly: boolean };
  /** Install scripts run under observation (probe v2). */
  installRun?: { ran: boolean; exitCode: number | null; ms: number; log: string };
  /** Long timers run this many times faster (probe v2). */
  clockScale?: number;
  /** Decoy settings the server was restarted with after asking for them (probe v3). */
  autoConfig?: { env: Record<string, string>; args: string[]; firstError: string };
}

export interface RegistryFacts {
  found: boolean;
  source: string; // URL used
  id?: string;
  handle?: string;
  name?: string;
  kind?: string;
  status?: string;
  statusReason?: string;
  claimed?: boolean;
  endpoints?: { url: string; type: string }[];
  reliability?: { successRate: number; probes: number; basis?: string };
  tls?: { url: string; chainValid: boolean; daysToExpiry: number | null; chainError: string | null }[];
  authRequired?: boolean;
  events30d?: Record<string, number>;
  packageFacts?: { name: string; registry: string; publishedAt?: string; latestVersion?: string; weeklyDownloads?: number };
  tools?: ToolDef[];
}

export interface Facts {
  target: Target;
  fetchedAt: string;
  registry?: RegistryFacts;
  /** How behaviour was observed: a sandbox run, a remote handshake, or not at all. */
  behaviour?: {
    mode: "sandbox" | "remote" | "local-dev";
    sandboxId?: string;
    provider?: string;
    probe: ProbeResult;
    install?: { version?: string; deps?: string[]; installScripts: string[]; log: string };
  };
  /** Why behaviour is missing, when it is. */
  behaviourSkipped?: string;
  /** A user-supplied access token was used for the remote handshake (the token itself is never kept). */
  authSupplied?: boolean;
}

export interface Flag {
  id: string;
  severity: Severity;
  points: number;
  title: string;
  explanation: string;
  evidence: unknown;
  source: string;
}

export interface Report {
  target: Target;
  verdict: Verdict;
  level: Level;
  score: number;
  flags: Flag[];
  summary: string;
  facts: Facts;
  fetched_at: string;
  rules_version: string;
  note: string;
}

/** Live progress, streamed to the web UI and printed by the CLI. */
export type StepId = "lookup" | "sandbox" | "install" | "probe" | "handshake" | "score";
export type RunEvent =
  | { type: "step"; step: StepId; status: "running" | "done" | "failed" | "skipped"; detail?: string }
  | { type: "probe"; event: { type: string; at?: number; [k: string]: unknown } };
export type Emit = (ev: RunEvent) => void;
