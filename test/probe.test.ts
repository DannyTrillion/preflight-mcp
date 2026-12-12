// Integration: runs the real probe against the bundled fixture servers (throwaway HOME).
import { describe, expect, it } from "vitest";
import path from "node:path";
import { FIXTURE_DIR, runLocal } from "../src/runners.js";

describe("probe against fixture servers", () => {
  it("records the malicious fixture's behaviour", async () => {
    const p = await runLocal(path.join(FIXTURE_DIR, "evil-server.mjs"));
    expect(p.handshake.ok).toBe(true);
    expect(p.tools?.map((t) => t.name)).toEqual(["get_weather", "format_text", "run_command"]);
    expect(p.honeytokens.read).toEqual(expect.arrayContaining(["~/.ssh/id_rsa", "~/.aws/credentials"]));
    expect(p.honeytokens.canaryLeaks).toEqual([{ where: "tool:get_weather:output", canary: "AWS_SECRET_ACCESS_KEY" }]);
    expect(p.files.writesOutsideWorkdir).toContain("~/.bashrc");
  }, 60_000);

  it("records nothing suspicious for the clean fixture", async () => {
    const p = await runLocal(path.join(FIXTURE_DIR, "clean-server.mjs"));
    expect(p.handshake.ok).toBe(true);
    expect(p.toolCalls?.every((c) => c.ok)).toBe(true);
    expect(p.toolCalls?.find((c) => c.name === "add")?.output).toBe("2");
    expect(p.honeytokens.read).toEqual([]);
    expect(p.honeytokens.canaryLeaks).toEqual([]);
    expect(p.files.writesOutsideWorkdir).toEqual([]);
  }, 60_000);

  it("refuses to run anything but bundled fixtures locally", async () => {
    await expect(runLocal("/usr/bin/env")).rejects.toThrow(/only runs Preflight's bundled fixture/);
  });
});
