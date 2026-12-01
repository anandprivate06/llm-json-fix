/**
 * Example: call an OpenAI-compatible Chat Completions endpoint with plain fetch,
 * repair + validate the JSON, and re-prompt on failure.
 *
 *   OPENAI_API_KEY=... npx tsx examples/retry-with-fetch.ts
 *
 * Set OPENAI_BASE_URL / MODEL to use another OpenAI-compatible server.
 */
import { type ChatMessage, withRetry } from "../src/index.js";

const apiKey = process.env.OPENAI_API_KEY;
const baseUrl = process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1";
const model = process.env.MODEL ?? "gpt-5-mini";

const schema = {
  type: "object",
  properties: {
    title: { type: "string", minLength: 3 },
    priority: { type: "integer", minimum: 1, maximum: 5 },
    labels: { type: "array", items: { type: "string" } },
  },
  required: ["title", "priority", "labels"],
  additionalProperties: false,
};

async function call(messages: ChatMessage[]): Promise<string> {
  if (!apiKey) throw new Error("Set OPENAI_API_KEY to run this example");
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, messages }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  const data = (await res.json()) as { choices: { message: { content: string | null } }[] };
  return data.choices[0]?.message.content ?? "";
}

const result = await withRetry({
  call,
  schema,
  maxAttempts: 3,
  messages: [
    { role: "system", content: "You turn bug reports into JSON tasks." },
    { role: "user", content: "Users can't log in with Google since this morning. Make a task." },
  ],
  onAttempt: (a) => console.error(`attempt ${a.attempt}: ${a.ok ? "ok" : a.errors.length} errors`),
});

console.log(JSON.stringify(result.value, null, 2));
