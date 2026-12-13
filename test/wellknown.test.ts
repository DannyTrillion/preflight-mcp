import { afterEach, describe, expect, it, vi } from "vitest";
import { clearCache } from "../src/http.js";
import { parseTarget } from "../src/preflight.js";
import { splitPackageSpec } from "../src/rules.js";
import { loadRegistryFacts, packageQueries } from "../src/wellknown.js";
import { FETCHED_AT, fixture } from "./helpers.js";

function mockWellknown(prefix: "weather" | "files") {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const u = new URL(url);
      const kind = u.pathname.endsWith("/status") ? "status" : u.pathname.endsWith("/history") ? "history" : u.pathname.endsWith("/tools") ? "tools" : "record";
      return new Response(JSON.stringify(fixture(`wellknown/${prefix}-${kind}.json`)), { status: 200 });
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearCache();
});

describe("loadRegistryFacts (saved Wellknown responses)", () => {
  it("maps a remote server record: reliability, TLS, auth, events", async () => {
    mockWellknown("weather");
    const r = await loadRegistryFacts("weather-got-simplified", FETCHED_AT);
    expect(r.found).toBe(true);
    expect(r.handle).toBe("weather-got-simplified");
    expect(r.status).toBe("live");
    expect(r.authRequired).toBe(true);
    expect(r.claimed).toBe(false);
    expect(r.reliability?.successRate).toBeGreaterThan(0.9);
    expect(r.tls?.every((t) => t.chainValid)).toBe(true);
    expect(r.events30d?.auth_posture_changed).toBeGreaterThan(0);
  });

  it("maps an npm package record and keeps the observed package facts", async () => {
    mockWellknown("files");
    const r = await loadRegistryFacts("files", FETCHED_AT);
    expect(r.endpoints?.[0]).toEqual({ url: "npm:@abhishekmcp/files", type: "package_npm" });
    expect(r.packageFacts?.name).toBe("@abhishekmcp/notes");
    expect(r.status).toBe("unknown");
  });

  it("reports an upstream failure clearly", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { code: "not_found", message: "No such agent" } }), { status: 404 })));
    await expect(loadRegistryFacts("nope", FETCHED_AT)).rejects.toThrow(/Wellknown: HTTP 404: No such agent/);
  });
});

describe("targets", () => {
  it.each([
    ["npm:@scope/pkg@1.0.0", { kind: "npm", ref: "@scope/pkg", version: "1.0.0" }],
    ["npm:plain", { kind: "npm", ref: "plain", version: undefined }],
    ["pypi:mcp-server-fetch", { kind: "pypi", ref: "mcp-server-fetch", version: undefined }],
    ["pypi:mcp-server-git==2025.1.14", { kind: "pypi", ref: "mcp-server-git", version: "2025.1.14" }],
    ["https://example.com/mcp", { kind: "remote", ref: "https://example.com/mcp" }],
    ["weather-got-simplified", { kind: "wellknown", ref: "weather-got-simplified" }],
    ["ag_u7af2tzyha98", { kind: "wellknown", ref: "ag_u7af2tzyha98" }],
  ])("%s", (input, expected) => {
    expect(parseTarget(input)).toMatchObject(expected);
  });
  it("rejects bad input", () => {
    expect(() => parseTarget("")).toThrow();
    expect(() => parseTarget("npm:../../etc")).toThrow(/valid npm package/);
    expect(() => parseTarget("pypi:../evil")).toThrow(/valid PyPI package/);
    expect(() => parseTarget("pypi:a b")).toThrow(/valid PyPI package/);
    expect(() => parseTarget("rm -rf /")).toThrow(/Cannot read target/);
  });
  it("splitPackageSpec", () => {
    expect(splitPackageSpec("@a/b@2")).toEqual({ name: "@a/b", version: "2" });
    expect(splitPackageSpec("@a/b")).toEqual({ name: "@a/b" });
    expect(splitPackageSpec("c@1")).toEqual({ name: "c", version: "1" });
  });
  it("packageQueries strips scope and filler words", () => {
    expect(packageQueries("@modelcontextprotocol/server-filesystem")).toEqual(["@modelcontextprotocol/server-filesystem", "filesystem", "modelcontextprotocol filesystem"]);
  });
});
