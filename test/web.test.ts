import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { asSchema } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { createFixtureSession, createSession } from "../src/agent.js";
import { changePreview } from "../src/transcript.js";
import { createWebTools } from "../src/web.js";

const options = { toolCallId: "test", messages: [] };
const url = "https://example.com/guide";

async function isolateHome(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), "harness-web-"));
  const previous = { HOME: process.env.HOME, EXA_API_KEY: process.env.EXA_API_KEY };
  process.env.HOME = home;
  delete process.env.EXA_API_KEY;
  t.after(async () => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(home, { recursive: true, force: true });
  });
}

test("web tools are interactive only and terminal approval identifies each request", async t => {
  const old = process.env.HARNESS_WEB;
  t.after(() => {
    if (old === undefined) delete process.env.HARNESS_WEB;
    else process.env.HARNESS_WEB = old;
  });
  delete process.env.HARNESS_WEB;
  const model = new MockLanguageModelV3();
  const active = createSession(".", model, () => false).agent;
  const fixture = createFixtureSession(".", model).agent;
  process.env.HARNESS_WEB = "off";
  const disabled = createSession(".", model, () => true).agent;
  for (const call of [
    { toolName: "webSearch", toolCallId: "1", input: { query: "public docs" } },
    { toolName: "webFetch", toolCallId: "2", input: { url } },
  ]) {
    assert.ok(active.tools?.[call.toolName]);
    assert.equal(await active.approve!(call), false);
    const preview = changePreview(call).render(100).join("\n");
    assert.match(preview, /Send to Exa/);
    assert.ok(preview.includes(call.input.query ?? url));
    assert.equal(fixture.tools?.[call.toolName], undefined);
    assert.equal(disabled.tools?.[call.toolName], undefined);
  }
  assert.doesNotMatch(disabled.systemPrompt!, /webSearch|webFetch/);
});

// Exercise the real MCP transport, including its initialize and discovery requests.
function mockExa(t: TestContext, reply: (name: string) => string, isError = false) {
  const calls: { name: string; arguments: Record<string, unknown> }[] = [];
  const requests: { url: string; key: string | null; body: string }[] = [];
  t.mock.method(globalThis, "fetch", async (address: string, init: RequestInit) => {
    const body = String(init.body ?? "");
    requests.push({ url: address, key: new Headers(init.headers).get("x-api-key"), body });
    if (init.method !== "POST") return new Response(null, { status: 405 });
    const { id, method, params } = JSON.parse(body);
    if (id == null) return new Response(null, { status: 202 });
    let result;
    if (method === "initialize") {
      result = {
        protocolVersion: params.protocolVersion, capabilities: { tools: {} },
        serverInfo: { name: "exa", version: "1" },
      };
    } else if (method === "tools/list") {
      result = { tools: ["web_search_exa", "web_fetch_exa"].map(name => ({
        name, inputSchema: { type: "object", properties: {} },
      })) };
    } else {
      assert.equal(method, "tools/call");
      calls.push(params);
      result = { isError, content: [{ type: "text", text: reply(params.name) }] };
    }
    return Response.json({ jsonrpc: "2.0", id, result });
  });
  return { calls, requests };
}

test("Exa reads the user key per call and gives the process environment priority", async t => {
  await isolateHome(t);
  const { requests } = mockExa(t, () => "result");
  const { webFetch } = createWebTools();
  async function check(expected: string | null) {
    requests.length = 0;
    await webFetch.execute!({ url }, options);
    assert.ok(requests.length > 0);
    assert.ok(requests.every(request => request.key === expected));
  }
  await check(null);
  const dir = join(homedir(), ".local-model-harness");
  await mkdir(dir);
  await writeFile(join(dir, ".env"), 'EXA_API_KEY="user-key"\n', { mode: 0o600 });
  await check("user-key");
  assert.equal(process.env.EXA_API_KEY, undefined);
  process.env.EXA_API_KEY = "override";
  await check("override");
});

test("Exa sends only approved arguments, bounds each hit and preserves page continuations", async t => {
  await isolateHome(t);
  process.env.EXA_API_KEY = "test-only-key";
  const { calls, requests } = mockExa(t, name => name === "web_search_exa"
    ? [1, 2, 3, 4].map(i => "Title: Doc\nURL: " + url + i + "\n" + "x".repeat(3000)).join("\n\n---\n\n")
    : "# Doc\n[Showing characters 15 to 201. Call web_fetch_exa with this URL and offset=201 to read more.]");
  const { webSearch, webFetch } = createWebTools("compact");
  const results = await webSearch.execute!({ query: "public docs" }, {
    ...options, messages: [{ role: "user", content: "private conversation" }],
  });
  assert.equal(typeof results, "string");
  assert.ok(String(results).length < 4096);
  assert.match(String(results), /guide1.*guide2.*guide3.*guide4/s);
  const page = await webFetch.execute!({ url, offset: 15 }, options);
  assert.match(String(page), /# Doc.*webFetch.*offset=201/s);
  assert.deepEqual(calls.map(c => c.name), ["web_search_exa", "web_fetch_exa"]);
  assert.equal(calls[0]?.arguments.query, "public docs");
  assert.deepEqual(calls[1]?.arguments, { urls: [url], offset: 15, maxCharacters: 3000 });
  for (const req of requests) {
    assert.equal(req.url, "https://mcp.exa.ai/mcp");
    assert.equal(req.key, "test-only-key");
    assert.doesNotMatch(req.body, /private conversation|test-only-key/);
  }
});

test("invalid URLs, offsets and empty searches fail validation without a request", async t => {
  const { requests } = mockExa(t, () => "");
  const { webSearch, webFetch } = createWebTools();
  const fetchSchema = asSchema(webFetch.inputSchema);
  for (const bad of ["file:///tmp/secret", "https://user:pass@example.com", url + "#private",
    "http://127.0.0.1/", "http://localhost:8080", "http://server.local", "a b"]) {
    assert.equal((await fetchSchema.validate!({ url: bad })).success, false);
  }
  assert.equal((await fetchSchema.validate!({ url, offset: -1 })).success, false);
  assert.equal((await fetchSchema.validate!({ url })).success, true);
  assert.equal((await asSchema(webSearch.inputSchema).validate!({ query: "  " })).success, false);
  assert.deepEqual(requests, []);
});

test("Exa rate limits and provider errors cannot leak response bodies", async t => {
  await isolateHome(t);
  mockExa(t, name => name === "web_search_exa" ? "rate limit: private" : "bad response: private", true);
  const { webSearch, webFetch } = createWebTools();
  await assert.rejects(async () => webSearch.execute!({ query: "docs" }, options),
    /^Error: Exa rate limit reached\. Wait or configure EXA_API_KEY\.$/);
  await assert.rejects(async () => webFetch.execute!({ url }, options),
    /^Error: Exa could not read the page\. Check the public URL or try another source\.$/);
});

test("stopping a turn aborts Exa initialization", { timeout: 3000 }, async t => {
  await isolateHome(t);
  const controller = new AbortController();
  let started!: () => void;
  const pending = new Promise<void>(resolve => { started = resolve; });
  t.mock.method(globalThis, "fetch", (_: string, init: RequestInit) => {
    if (init.method !== "POST") return Promise.resolve(new Response(null, { status: 405 }));
    started();
    return new Promise<Response>((_, reject) =>
      init.signal!.addEventListener("abort", () => reject(init.signal!.reason), { once: true }));
  });
  const request = createWebTools().webFetch.execute!({ url }, { ...options, abortSignal: controller.signal });
  await pending;
  controller.abort();
  await assert.rejects(async () => request, { name: "AbortError" });
});
