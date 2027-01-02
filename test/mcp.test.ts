import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import { SessionMcp } from "../src/mcp.js";
import { changePreview } from "../src/transcript.js";

const options = { toolCallId: "call", messages: [] };

for (const type of ["http", "sse"] as const) {
  test(type + " MCP reuses connections, filters tools and keeps credentials out of previews", { timeout: 6000 }, async t => {
    const calls: string[] = [];
    const headers: (string | undefined)[] = [];
    let stream: ServerResponse | undefined;
    const server = createServer(async (req, res) => {
      headers.push(req.headers.authorization);
      if (req.method === "GET" && type === "sse") {
        stream = res;
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write("event: endpoint\ndata: /messages\n\n");
        return;
      }
      if (req.method !== "POST") return res.writeHead(405).end();
      let body = "";
      for await (const chunk of req) body += chunk;
      const { method, id, params } = JSON.parse(body);
      if (id == null) return res.writeHead(202).end();
      calls.push(method);
      const result = method === "initialize" ?
        { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1" } } :
        method === "tools/list" ? params?.cursor ?
          { tools: [{ name: "readFile", inputSchema: { type: "object" } }] } :
          { tools: [{ name: "delete", inputSchema: { type: "object" } }], nextCursor: "next" } :
          { content: [{ type: "text", text: "remote " + params.arguments.file }] };
      const message = JSON.stringify({ jsonrpc: "2.0", id, result });
      if (type === "sse") {
        res.writeHead(202).end();
        stream!.write("event: message\ndata: " + message + "\n\n");
      } else {
        res.writeHead(200, { "Content-Type": "application/json" }).end(message);
      }
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const url = "http://127.0.0.1:" + address.port + "/mcp?secret=private-key";
    const mcp = new SessionMcp(".", new Map([["docs", {
      source: ".mcp.json", config: { type, url, headers: { Authorization: "Bearer private-key" } }, deny: ["delete"],
    }]]));
    t.after(async () => {
      await mcp.close();
      server.closeAllConnections();
      server.close();
    });
    const { mcpListTools, mcpCallTool } = mcp.tools();
    const input = { server: "docs", name: "readFile", arguments: { file: "index" } };
    const call = { toolName: "mcpCallTool", toolCallId: "1", input };
    const preview = changePreview(call, mcp.preview(call)).render(180).join("\n");
    assert.match(preview, /MCP docs.*readFile.*127.0.0.1.*\.mcp.json.*index/s);
    assert.doesNotMatch(preview, /private-key/);
    assert.equal(headers.length, 0);
    const list = await mcpListTools!.execute!({ server: "docs", offset: 0 }, options);
    assert.deepEqual(list.tools.map((item: { name: string }) => item.name), ["readFile"]);
    const blocked = await mcpCallTool!.execute!({ ...input, name: "delete" }, options);
    assert.match(blocked.error, /disabled/);
    const result = await mcpCallTool!.execute!(input, options);
    assert.equal(result.content[0].text, "remote index");
    assert.deepEqual(calls, ["initialize", "tools/list", "tools/list", "tools/call"]);
    assert.ok(headers.every(h => h === "Bearer private-key"));
  });
}

test("a broken MCP connection is isolated, retryable and does not expose transport errors", async t => {
  let attempts = 0;
  t.mock.method(globalThis, "fetch", async () => {
    attempts++;
    throw new Error("private credential");
  });
  const mcp = new SessionMcp(".", new Map([["broken", {
    source: "ACP client", config: { type: "http", url: "https://example.invalid/private" },
  }]]));
  t.after(() => mcp.close());
  const list = mcp.tools().mcpListTools!;
  for (let i = 0; i < 2; i++) {
    await assert.rejects(async () => list.execute!({ server: "broken", offset: 0 }, options),
      { message: "MCP request failed. Check server settings and authentication." });
  }
  assert.ok(attempts >= 2);
});

test("cancelling a pending connection stops initialization and releases the session", { timeout: 4000 }, async t => {
  let notify!: () => void;
  const started = new Promise<void>(resolve => { notify = resolve; });
  t.mock.method(globalThis, "fetch", async (_url: string, { signal }: RequestInit) => {
    notify();
    return new Promise<Response>((_, reject) => {
      signal!.addEventListener("abort", () => reject(signal!.reason), { once: true });
    });
  });
  const mcp = new SessionMcp(".", new Map([["stalled", {
    source: ".mcp.json", config: { type: "sse", url: "https://example.invalid/sse" },
  }]]));
  const controller = new AbortController();
  const pending = mcp.tools().mcpListTools!.execute!({ server: "stalled", offset: 0 }, {
    ...options, abortSignal: controller.signal,
  });
  await started;
  controller.abort();
  await assert.rejects(async () => pending, { name: "AbortError" });
  await mcp.close();
});
