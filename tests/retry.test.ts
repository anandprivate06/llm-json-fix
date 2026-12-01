import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { type ChatMessage, RetryExhaustedError, withRetry } from "../src/index.js";

/** A fake LLM that returns scripted replies and records every conversation it saw. */
function fakeLlm(replies: string[]) {
  const seen: ChatMessage[][] = [];
  const call = vi.fn(async (messages: ChatMessage[]) => {
    seen.push(messages);
    const reply = replies[seen.length - 1];
    if (reply === undefined) throw new Error("fake LLM ran out of replies");
    return reply;
  });
  return { call, seen };
}

const schema = {
  type: "object",
  properties: { title: { type: "string" }, priority: { type: "integer", minimum: 1, maximum: 5 } },
  required: ["title", "priority"],
};

const initial: ChatMessage[] = [
  { role: "system", content: "Return a JSON task." },
  { role: "user", content: "Create a task for fixing the login bug." },
];

describe("withRetry", () => {
  it("succeeds on the first attempt with repairs", async () => {
    const llm = fakeLlm(["```json\n{title: 'Fix login', priority: 2,}\n```"]);
    const r = await withRetry({ call: llm.call, messages: initial, schema });
    expect(r.value).toEqual({ title: "Fix login", priority: 2 });
    expect(r.attempts).toBe(1);
    expect(r.repairs.length).toBeGreaterThan(0);
    expect(llm.call).toHaveBeenCalledTimes(1);
  });

  it("re-prompts with precise errors and the schema", async () => {
    const llm = fakeLlm([
      '{"title": "Fix login", "priority": "high"}',
      '{"title": "Fix login", "priority": 1}',
    ]);
    const r = await withRetry({ call: llm.call, messages: initial, schema, maxAttempts: 3 });
    expect(r.value).toEqual({ title: "Fix login", priority: 1 });
    expect(r.attempts).toBe(2);
    const second = llm.seen[1] as ChatMessage[];
    expect(second).toHaveLength(4);
    expect(second[2]).toEqual({
      role: "assistant",
      content: '{"title": "Fix login", "priority": "high"}',
    });
    const fix = second[3] as ChatMessage;
    expect(fix.role).toBe("user");
    expect(fix.content).toContain("/priority: must be integer");
    expect(fix.content).toContain('"maximum": 5');
    expect(fix.content).toContain("Reply with only the corrected JSON");
  });

  it("does not mutate the caller's messages", async () => {
    const msgs = [...initial];
    const llm = fakeLlm(["nope", '{"title": "x", "priority": 1}']);
    await withRetry({ call: llm.call, messages: msgs, schema });
    expect(msgs).toEqual(initial);
  });

  it("explains parse failures", async () => {
    const llm = fakeLlm(["Sorry, I can't do that.", '{"title": "t", "priority": 3}']);
    const r = await withRetry({ call: llm.call, messages: initial, schema });
    expect(r.attempts).toBe(2);
    expect(llm.seen[1]?.[3]?.content).toContain("could not be parsed as JSON");
  });

  it("throws RetryExhaustedError with the full history", async () => {
    const llm = fakeLlm(["{}", "{}", "{}"]);
    const onAttempt = vi.fn();
    const p = withRetry({ call: llm.call, messages: initial, schema, maxAttempts: 3, onAttempt });
    await expect(p).rejects.toBeInstanceOf(RetryExhaustedError);
    const err = (await p.catch((e: unknown) => e)) as RetryExhaustedError;
    expect(err.attempts).toHaveLength(3);
    expect(err.lastErrors.map((e) => e.path)).toEqual(["/title", "/priority"]);
    expect(onAttempt).toHaveBeenCalledTimes(3);
    expect(llm.call).toHaveBeenCalledTimes(3);
  });

  it("works with Zod and omits the schema text from the prompt", async () => {
    const Task = z.object({ title: z.string().min(3) });
    const llm = fakeLlm(['{"title": "x"}', '{"title": "Fix it"}']);
    const r = await withRetry({ call: llm.call, messages: initial, schema: Task });
    expect(r.value.title).toBe("Fix it");
    const fix = llm.seen[1]?.[3]?.content ?? "";
    expect(fix).toContain("/title:");
    expect(fix).not.toContain("JSON Schema");
  });

  it("only requires valid JSON when no schema is given", async () => {
    const llm = fakeLlm(["[1, 2, 3,]"]);
    const r = await withRetry({ call: llm.call, messages: initial });
    expect(r.value).toEqual([1, 2, 3]);
  });

  it("supports a custom fix prompt", async () => {
    const llm = fakeLlm(["{}", '{"title": "a", "priority": 1}']);
    await withRetry({
      call: llm.call,
      messages: initial,
      schema,
      buildFixPrompt: ({ errors }) => `FIX ${errors.length}`,
    });
    expect(llm.seen[1]?.[3]?.content).toBe("FIX 2");
  });

  it("propagates errors from call()", async () => {
    await expect(
      withRetry({
        call: async () => {
          throw new Error("429");
        },
        messages: initial,
      }),
    ).rejects.toThrow("429");
  });

  it("validates maxAttempts", async () => {
    await expect(
      withRetry({ call: async () => "{}", messages: initial, maxAttempts: 0 }),
    ).rejects.toThrow(RangeError);
  });
});
