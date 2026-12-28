import assert from "node:assert/strict";
import { test } from "node:test";
import { gateway, model, pinnedRequest, type MeteredCall } from "../bench/arena/gateway.js";

test("the comparison fixes model, reasoning, generation budget and provider", () => {
  const pinned = pinnedRequest({
    model: "elsewhere", provider: { only: ["other"] }, max_tokens: 128,
    tools: ["a"], stream: true, messages: ["message"], reasoning_effort: "high",
  });
  assert.equal(pinned.model, model);
  assert.deepEqual(pinned.provider, { only: ["inworld"], allow_fallbacks: false });
  assert.equal(pinned.max_tokens, 4096);
  assert.equal(pinnedRequest({ max_tokens: 8192 }).max_tokens, 4096);
  assert.equal(pinnedRequest({ max_tokens: 8192 }, "elastic").max_tokens, 8192);
  assert.equal(pinnedRequest({ max_tokens: 9000 }, "elastic").max_tokens, 4096);
  assert.equal(pinned.reasoning_effort, "low");
  assert.deepEqual(pinned.tools, ["a"]);
  assert.deepEqual(pinned.messages, ["message"]);
});

test("meter records OpenRouter usage for JSON and split SSE without saving content", async (t) => {
  const calls: MeteredCall[] = [];
  const data = JSON.stringify({
    provider: "Inworld", choices: [{delta: {content: "private"}, finish_reason: "stop"}],
    usage: { prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 60 }, completion_tokens: 12, cost: 0.01 },
  });
  const proxy = await gateway(c => calls.push(c), { key: "private-key", request: async (url, init) => {
    assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer private-key");
    if (!JSON.parse(String(init?.body)).stream) return Response.json(JSON.parse(data));
    return new Response(new ReadableStream({
      start(controller) {
        for (const part of ["data: " + data.slice(0, 17), data.slice(17) + "\r\n\ndata: [DONE]\n\n"])
          controller.enqueue(Buffer.from(part));
        controller.close();
      },
    }), { headers: { "content-type": "text/event-stream" } });
  }});
  t.after(() => proxy.close());
  const url = proxy.url(false) + "/chat/completions";
  assert.equal((await fetch(url, { method: "POST" })).status, 403);
  for (const stream of [true, false]) {
    const r = await fetch(url, {
      method: "POST", headers: { Authorization: "Bearer " + proxy.token },
      body: JSON.stringify({ stream, messages: [] }),
    });
    assert.match(await r.text(), /private/);
  }
  assert.equal(calls.length, 2);
  for (const c of calls) {
    assert.equal(c.provider, "Inworld");
    assert.equal(c.cached, 60);
    assert.equal(c.output, 12);
    assert.equal(c.usd, 0.01);
    assert.doesNotMatch(JSON.stringify(c), /private/);
  }
});

test("budget eval pins the outbound cap or omits it and records the actual setting", async t => {
  for (const [budget, expected] of [
    ["fixed", 4096], ["elastic", 8192], ["high", 16384], ["provider", undefined],
  ] as const) {
    const calls: MeteredCall[] = [];
    let sent: Record<string, unknown> | undefined;
    const proxy = await gateway(c => calls.push(c), {
      budget, key: "test",
      request: async (_, init) => {
        sent = JSON.parse(String(init?.body));
        return Response.json({ choices: [] });
      },
    });
    t.after(() => proxy.close());
    const response = await fetch(proxy.url(false) + "/chat/completions", {
      method: "POST", headers: { Authorization: "Bearer " + proxy.token },
      body: JSON.stringify({ max_tokens: 8192, max_completion_tokens: 256 }),
    });
    await response.json();
    assert.ok(sent);
    assert.equal(sent.max_tokens, expected);
    assert.equal("max_completion_tokens" in sent, false);
    assert.equal(calls[0]?.limit, expected ?? null);
  }
});
