import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { type CliIO, runCli } from "../src/cli-main.js";

function io(stdin: string, files: Record<string, string> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const cli: CliIO = {
    readStdin: async () => stdin,
    readFile: async (p) => {
      const f = files[p];
      if (f === undefined) throw new Error(`ENOENT: ${p}`);
      return f;
    },
    stdout: (t) => out.push(t),
    stderr: (t) => err.push(t),
  };
  return { cli, out: () => out.join(""), err: () => err.join("") };
}

describe("runCli", () => {
  it("repairs stdin and pretty-prints", async () => {
    const t = io("```json\n{a: 1, b: [True,],}\n```");
    expect(await runCli([], t.cli)).toBe(0);
    expect(JSON.parse(t.out())).toEqual({ a: 1, b: [true] });
    expect(t.out()).toContain('\n  "a": 1');
  });

  it("prints compact JSON and repairs", async () => {
    const t = io("{'a': 1,}");
    expect(await runCli(["--compact", "--repairs"], t.cli)).toBe(0);
    expect(t.out()).toBe('{"a":1}\n');
    expect(t.err()).toContain("repaired: removed trailing commas");
  });

  it("reads a file argument", async () => {
    const t = io("", { "in.txt": "[1 2]" });
    expect(await runCli(["in.txt", "--compact"], t.cli)).toBe(0);
    expect(t.out()).toBe("[1,2]\n");
  });

  it("validates with --schema and exits 2 on failure", async () => {
    const schema = JSON.stringify({ type: "object", required: ["id"] });
    const t = io('{"name": "x"}', { "s.json": schema });
    expect(await runCli(["--schema", "s.json"], t.cli)).toBe(2);
    expect(t.err()).toContain("/id: is required but missing");
    expect(t.out()).toBe("");

    const ok = io('{"id": 1,}', { "s.json": schema });
    expect(await runCli(["--schema", "s.json", "--compact"], ok.cli)).toBe(0);
    expect(ok.out()).toBe('{"id":1}\n');
  });

  it("exits 1 when nothing can be repaired", async () => {
    const t = io("no json here");
    expect(await runCli([], t.cli)).toBe(1);
    expect(t.err()).toContain("No JSON value found");
  });

  it("supports --partial", async () => {
    const t = io('{"a": "hel');
    expect(await runCli(["--partial", "--compact"], t.cli)).toBe(0);
    expect(t.out()).toBe('{"a":"hel"}\n');
  });

  it("handles bad usage, help and version", async () => {
    const bad = io("");
    expect(await runCli(["--nope"], bad.cli)).toBe(1);
    expect(bad.err()).toContain("Unknown option --nope");
    const help = io("");
    expect(await runCli(["--help"], help.cli)).toBe(0);
    expect(help.out()).toContain("Usage: llm-json-fix");
    const v = io("");
    expect(await runCli(["-v"], v.cli, "1.2.3")).toBe(0);
    expect(v.out()).toBe("1.2.3\n");
    const missing = io("");
    expect(await runCli(["--schema"], missing.cli)).toBe(1);
    const unreadable = io("{}");
    expect(await runCli(["--schema", "missing.json"], unreadable.cli)).toBe(1);
  });
});

const built = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

describe.skipIf(!existsSync(built))("built CLI binary", () => {
  it("pipes stdin to stdout", () => {
    const out = execFileSync(process.execPath, [built, "--compact"], {
      input: "{a: 1,}",
    }).toString();
    expect(out).toBe('{"a":1}\n');
  });

  it("sets a non-zero exit code on failure", () => {
    const r = spawnSync(process.execPath, [built], { input: "nothing" });
    expect(r.status).toBe(1);
  });
});
