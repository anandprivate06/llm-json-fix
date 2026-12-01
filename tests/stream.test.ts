import { describe, expect, it } from "vitest";
import { PartialJsonParser, parsePartialJson, streamPartialJson } from "../src/index.js";

describe("parsePartialJson", () => {
  it.each([
    ["", undefined, false],
    ["{", {}, false],
    ['{"ti', {}, false],
    ['{"title"', {}, false],
    ['{"title":', {}, false],
    ['{"title": "Hel', { title: "Hel" }, false],
    ['{"title": "Hello", "tags": ["a", "b', { title: "Hello", tags: ["a", "b"] }, false],
    ['{"n": 12', { n: 12 }, false],
    ['{"ok": tr', {}, false],
    ['{"ok": true', { ok: true }, false],
    ['{"ok": true}', { ok: true }, true],
    ["```json\n[1, 2", [1, 2], false],
    ['Here is the data: [{"a": 1}, {"a"', [{ a: 1 }, {}], false],
  ])("%j", (text, value, complete) => {
    const r = parsePartialJson(text);
    expect(r.value).toEqual(value);
    expect(r.complete).toBe(complete);
  });

  it("never throws", () => {
    expect(parsePartialJson("@@@ no json").value).toBeUndefined();
  });
});

describe("PartialJsonParser", () => {
  it("grows the value as chunks arrive", () => {
    const p = new PartialJsonParser<{ steps?: string[]; done?: boolean }>();
    const json = '{"steps": ["open the app", "tap login"], "done": true}';
    const snapshots: unknown[] = [];
    for (let k = 0; k < json.length; k += 7)
      snapshots.push(structuredClone(p.push(json.slice(k, k + 7)).value));
    expect(p.value).toEqual({ steps: ["open the app", "tap login"], done: true });
    expect(p.complete).toBe(true);
    expect(p.text).toBe(json);
    expect(snapshots[1]).toEqual({ steps: ["op"] });
  });

  it("keeps the last good value if the buffer becomes unparsable", () => {
    const p = new PartialJsonParser();
    p.push('{"a": 1');
    p.push(" @@@");
    expect(p.value).toEqual({ a: 1 });
  });
});

describe("streamPartialJson", () => {
  it("yields only when the value changes", async () => {
    async function* chunks() {
      yield "Sure: ";
      yield '{"a": ';
      yield "1";
      yield ", ";
      yield '"b": "x';
      yield 'y"}';
      yield "\n";
    }
    const out: unknown[] = [];
    for await (const r of streamPartialJson(chunks())) out.push([r.value, r.complete]);
    expect(out).toEqual([
      [{}, false],
      [{ a: 1 }, false],
      [{ a: 1, b: "x" }, false],
      [{ a: 1, b: "xy" }, true],
    ]);
  });
});
