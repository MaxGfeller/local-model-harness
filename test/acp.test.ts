import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import {
  client, methods, PROTOCOL_VERSION, RequestError,
  type McpServer, type RequestPermissionRequest, type RequestPermissionResponse, type SessionUpdate,
} from "@agentclientprotocol/sdk";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { harnessAgent } from "../src/acp.js";

const { session } = methods.agent;

function textChunks(text?: string) {
  return text === undefined ? [] : [
    { type: "text-start" as const, id: "a" },
    { type: "text-delta" as const, id: "a", delta: text },
    { type: "text-end" as const, id: "a" },
  ];
}

function script(...steps: (string | { toolName: string; input: object; progress?: string })[]) {
  return new MockLanguageModelV3({
    doStream: steps.map((step, i) => ({
      stream: simulateReadableStream({
        chunks: [
          ...textChunks(typeof step === "string" ? step : step.progress),
          ...(typeof step === "string" ? [] : [{
            type: "tool-call" as const, toolCallId: String(i),
            toolName: step.toolName, input: JSON.stringify(step.input),
          }]),
          {
            type: "finish",
            finishReason: { unified: typeof step === "string" ? "stop" : "tool-calls", raw: undefined },
            usage: {
              inputTokens: { total: 2, noCache: 2, cacheRead: 0, cacheWrite: 0 },
              outputTokens: { total: 1, text: 1, reasoning: 0 },
            },
          },
        ],
      }),
    })),
  });
}

async function connect(
  t: TestContext,
  model: MockLanguageModelV3,
  decide: (request: RequestPermissionRequest) => RequestPermissionResponse | Promise<RequestPermissionResponse>,
  maxSteps = "500",
) {
  const cwd = await mkdtemp(join(tmpdir(), "harness-acp-"));
  const historyDirectory = await mkdtemp(join(tmpdir(), "harness-history-"));
  const updates: SessionUpdate[] = [];
  const selected: string[] = [];
  const connection = client()
    .onNotification(methods.client.session.update, ({ params }) => { updates.push(params.update); })
    .onRequest(methods.client.session.requestPermission, ({ params }) => decide(params))
    .connect(harnessAgent({
      models: ["one", "two"], maxSteps, historyDirectory,
      modelFor(name) {
        selected.push(name);
        return model;
      },
    }));
  t.after(async () => {
    connection.close();
    await rm(cwd, { recursive: true, force: true });
    await rm(historyDirectory, { recursive: true, force: true });
  });
  const { agent } = connection;
  const init = await agent.request(methods.agent.initialize, {
    protocolVersion: 2, clientCapabilities: {}, clientInfo: { name: "t3-code", version: "0.0.0" },
  });
  assert.equal(init.protocolVersion, PROTOCOL_VERSION);
  const create = () => agent.request(session.new, { cwd, mcpServers: [] });
  const { sessionId, configOptions } = await create();
  const send = (text: string, id = sessionId) =>
    agent.request(session.prompt, { sessionId: id, prompt: [{ type: "text", text }] });
  return { cwd, historyDirectory, updates, selected, connection, agent, sessionId, configOptions, create, send };
}

function strands(t: TestContext, choice: string) {
  const states: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(url, "http://127.0.0.1:11434/v1/systemone");
    states.push(JSON.parse(String(options.body)).state);
    return Response.json({ answers: { work: { choice, probabilities: { [choice]: 0.8 } } } });
  });
  return states;
}

const write = { toolName: "writeFile", input: { filePath: "note", content: "hello" } };

function answerAfterTools(updates: SessionUpdate[]) {
  const lastTool = updates.findLastIndex(u => u.sessionUpdate === "tool_call_update");
  return updates.slice(lastTool + 1).flatMap(u =>
    u.sessionUpdate === "agent_message_chunk" && u.content.type === "text" ? [u.content.text] : [],
  ).join("");
}

const implementation = {
  toolName: "writeFile",
  input: { filePath: "note", content: "function sum(a, b) {\n  if (!a) {\n    return b;\n  }\n  return a + b;\n}" },
};

test("ACP validates small example replacements without reviewing shell checks or failed edits", async t => {
  const states = strands(t, "mechanical");
  const edit = (filePath: string) => ({
    toolName: "editFile", input: { filePath, oldString: "old", newString: "new", replaceAll: true },
  });
  const model = script(edit("cli"), edit("demo"), edit("web"),
    { toolName: "bash", input: { command: "grep new cli demo web" } },
    { toolName: "editFile", input: { filePath: "cli", oldString: "missing", newString: implementation.input.content } },
    "updated");
  const { cwd, send } = await connect(t, model, () => ({ outcome: { outcome: "selected", optionId: "allow" } }));
  for (const file of ["cli", "demo", "web"]) await writeFile(join(cwd, file), "old\nold");
  assert.equal((await send("Update the examples")).stopReason, "end_turn");
  assert.equal(model.doStreamCalls.length, 6);
  assert.equal(states.length, 1);
  assert.equal(JSON.parse(states[0]!).edits, 3);
  for (const file of ["cli", "demo", "web"]) assert.equal(await readFile(join(cwd, file), "utf8"), "new\nnew");
});

test("long text and documentation writes finish without implementation reviews", async t => {
  const states = strands(t, "documentation");
  const content = Array.from({ length: 10 }, (_, i) => String(i + 1)).join("\n");
  const model = script(...["numbers.txt", "README.MD"].map(filePath => ({
    toolName: "writeFile", input: { filePath, content },
  })), "done");
  const { send, cwd } = await connect(t, model, () => ({ outcome: { outcome: "selected", optionId: "allow" } }), "unlimited");
  assert.equal((await send("Write the numbers")).stopReason, "end_turn");
  assert.equal(await readFile(join(cwd, "numbers.txt"), "utf8"), content);
  assert.equal(await readFile(join(cwd, "README.MD"), "utf8"), content);
  assert.equal(model.doStreamCalls.length, 3);
  assert.equal(states.length, 1);
});

test("ACP gives independent read-only checks a shared budget and reserves a tool-free answer", async t => {
  const states = strands(t, "substantial");
  const read = { toolName: "readFile", input: { filePath: "note" } };
  for (const [i, budget] of [4, 5, 14].entries()) {
    const caller = budget === 14 ? [...Array(9).fill(read), "caller verdict"] : [read];
    const audit = budget === 4 ? [] : [read];
    const model = script(implementation, "saved", ...caller, ...audit, "summary");
    const { send } = await connect(t, model, () => ({ outcome: { outcome: "selected", optionId: "allow" } }), String(budget));
    const result = await send("Implement sum");
    assert.equal(result.stopReason, "end_turn");
    const calls = model.doStreamCalls;
    assert.equal(calls.length, budget);
    assert.equal(states.length, i + 1);
    assert.equal(Reflect.get(result, "usage").outputTokens, budget);
    for (const call of calls.slice(2, -1)) {
      assert.deepEqual(call.tools?.map(tool => tool.name).sort(), ["listFiles", "readFile"]);
      assert.match(JSON.stringify(call.prompt), /incidental findings separately/);
    }
    assert.equal(calls.at(-1)?.tools?.length ?? 0, 0);
    assert.match(JSON.stringify(calls.at(-1)?.prompt), /Implement sum.*saved.*outstanding issues/);
    assert.match(JSON.stringify(calls.at(-1)?.prompt.at(-1)), /did not finish.*requirements check/);
    if (budget === 14) {
      assert.match(JSON.stringify(calls.at(-2)?.prompt), /saved.*Audit the saved solution/);
      assert.doesNotMatch(JSON.stringify(calls.at(-2)?.prompt), /caller verdict/);
      assert.match(JSON.stringify(calls.at(-1)?.prompt), /caller verdict.*Audit the saved solution/);
    }
  }
});

test("a single line can receive two reviews and a large write can receive none", async t => {
  const model = script(write, "saved", "caller", "audit", "summary", implementation, "reformatted");
  const states = strands(t, "sensitive");
  const { send, updates } = await connect(t, model, () => ({ outcome: { outcome: "selected", optionId: "allow" } }));
  assert.equal((await send("Change access control")).stopReason, "end_turn");
  assert.equal(answerAfterTools(updates), "summary");
  assert.equal(updates.filter(u => u.sessionUpdate === "agent_thought_chunk").length, 2);
  assert.match(JSON.stringify(model.doStreamCalls.at(-1)?.prompt), /saved.*caller.*audit.*Lead with what you implemented/);
  assert.equal(states.length, 1);
  assert.equal(model.doStreamCalls.length, 5);
  t.mock.restoreAll();
  const next = strands(t, "mechanical");
  assert.equal((await send("Reformat the code")).stopReason, "end_turn");
  assert.equal(answerAfterTools(updates), "reformatted");
  assert.equal(next.length, 1);
  assert.equal(model.doStreamCalls.length, 7);
  assert.doesNotMatch(next[0]!, /Change access control|caller|summary/);
});

test("a localized change uses the remaining steps for one check and a final answer", async t => {
  const states = strands(t, "localized");
  const read = { toolName: "readFile", input: { filePath: "note" } };
  const model = script(write, "saved", read, "checked", "summary");
  const { send, updates } = await connect(t, model, () => ({ outcome: { outcome: "selected", optionId: "allow" } }), "5");
  const result = await send("Fix the validation rule");
  assert.equal(result.stopReason, "end_turn");
  assert.deepEqual(updates.filter(u => u.sessionUpdate === "tool_call").map(u => u.name), ["writeFile", "readFile"]);
  assert.equal(answerAfterTools(updates), "summary");
  assert.equal(states.length, 1);
  assert.equal(Reflect.get(result, "usage").outputTokens, 5);
  const last = model.doStreamCalls.at(-1)!;
  assert.equal(last.tools?.length ?? 0, 0);
  assert.match(JSON.stringify(last.prompt), /caller.*checked.*final answer/);
  assert.doesNotMatch(JSON.stringify(last.prompt), /Audit the saved solution|did not finish/);
});

test("an empty final answer falls back to the implementation with a warning", async t => {
  strands(t, "localized");
  const model = script(write, "Updated the note.", "Private review", "");
  const { send, updates } = await connect(t, model, () => ({ outcome: { outcome: "selected", optionId: "allow" } }));
  assert.equal((await send("Update the note")).stopReason, "end_turn");
  assert.equal(answerAfterTools(updates), "Updated the note.\n\nNo final review summary was available.");
});

test("loop detection still observes private review text", async t => {
  strands(t, "localized");
  const model = script(write, "Draft", "Internal check. ".repeat(64), "Updated the note.");
  const { send, updates } = await connect(t, model, () => ({ outcome: { outcome: "selected", optionId: "allow" } }));
  await send("Update the note");
  assert.match(answerAfterTools(updates), /Possible loop \(text\).*Updated the note/s);
  assert.doesNotMatch(JSON.stringify(updates), /Internal check/);
});

test("ACP keeps implementation progress and review tools without exposing the audit", async t => {
  strands(t, "substantial");
  const read = { toolName: "readFile", input: { filePath: "note" } };
  const model = script(write, { ...read, progress: "Checking the edit." }, "First draft",
    "Caller verdict", { ...read, progress: "Reviewer notes" }, "Audit: PASS", "Updated the note and verified its contents.");
  const { send, updates } = await connect(t, model, () => ({ outcome: { outcome: "selected", optionId: "allow" } }));
  await send("Update the note");
  const publicText = updates.filter(u => u.sessionUpdate === "agent_message_chunk").map(u => u.content);
  assert.deepEqual(publicText.slice(1), [
    { type: "text", text: "Checking the edit." },
    { type: "text", text: "Updated the note and verified its contents." },
  ]);
  assert.equal(updates.filter(u => u.sessionUpdate === "tool_call_update").length, 3);
  assert.doesNotMatch(JSON.stringify(updates), /First draft|Caller verdict|Reviewer notes|Audit: PASS|Summarizing/);
  assert.match(JSON.stringify(model.doStreamCalls.at(-1)?.prompt), /First draft.*Caller verdict.*Audit: PASS/);
});

test("classifier failure warns once without losing the saved answer or falling back to size", async t => {
  const requests = t.mock.method(globalThis, "fetch", async () => { throw new Error("private failure"); });
  const model = script(implementation, "saved", "next");
  const { send, updates } = await connect(t, model, () => ({ outcome: { outcome: "selected", optionId: "allow" } }));
  assert.equal((await send("Write code")).stopReason, "end_turn");
  assert.match(JSON.stringify(updates), /saved.*Automatic review skipped.*ollama pull strands-decider/);
  assert.doesNotMatch(JSON.stringify(updates), /private failure/);
  await send("Follow up");
  assert.equal(requests.mock.callCount(), 1);
  assert.equal(model.doStreamCalls.length, 3);
  assert.match(JSON.stringify(model.doStreamCalls[2]?.prompt), /saved.*Follow up/);
  assert.doesNotMatch(JSON.stringify(model.doStreamCalls[2]?.prompt), /Automatic review skipped/);
});

test("ACP cancellation interrupts pending classification and suppresses reviews", { timeout: 5000 }, async t => {
  let started!: () => void;
  const pending = new Promise<void>(resolve => { started = resolve; });
  t.mock.method(globalThis, "fetch", (_url: string, options: RequestInit) => new Promise<Response>((_, reject) => {
    options.signal!.addEventListener("abort", () => reject(options.signal!.reason), { once: true });
    started();
  }));
  const model = script(implementation, "saved");
  const { send, updates, agent, sessionId } = await connect(t, model, () =>
    ({ outcome: { outcome: "selected", optionId: "allow" } }));
  const response = send("Write code");
  await pending;
  await agent.notify(session.cancel, { sessionId });
  assert.equal((await response).stopReason, "cancelled");
  assert.equal(model.doStreamCalls.length, 2);
  assert.doesNotMatch(JSON.stringify(updates), /Automatic review skipped|Checking the saved result/);
});

test("ACP streams tools and text, gates mutations and preserves history across model switches", async t => {
  const states = strands(t, "documentation");
  const model = script(write, { toolName: "readFile", input: { filePath: "note" } }, "hello",
    { toolName: "deleteFile", input: { filePath: "note" } }, "declined", "other session");
  const requests: RequestPermissionRequest[] = [];
  const { agent, sessionId, configOptions, create, send, selected, updates, cwd } =
    await connect(t, model, request => {
      requests.push(request);
      return { outcome: { outcome: "selected", optionId: requests.length === 1 ? "allow" : "reject" } };
    });
  assert.equal(configOptions?.find(opt => opt.category === "model")?.currentValue, "one");
  const response = await send("Write then read");
  assert.equal(response.stopReason, "end_turn");
  assert.deepEqual(Reflect.get(response, "usage"), { inputTokens: 6, outputTokens: 3, totalTokens: 9 });
  await agent.request(session.setConfigOption, { sessionId, configId: "model", value: "two" });
  await send("Delete");
  await send("New conversation", (await create()).sessionId);
  assert.deepEqual(selected, ["one", "two", "one"]);
  assert.equal(states.length, 1);
  assert.deepEqual(requests.map(r => r.toolCall.kind), ["edit", "delete"]);
  assert.deepEqual(requests[0]?.toolCall.rawInput, write.input);
  assert.equal(await readFile(join(cwd, "note"), "utf8"), "hello");
  const calls = updates.filter(u => u.sessionUpdate === "tool_call");
  assert.equal(calls[0]?.toolCallId, requests[0]?.toolCall.toolCallId);
  assert.equal(calls.length, 3);
  assert.deepEqual(updates.filter(u => u.sessionUpdate === "tool_call_update").map(u => u.status),
    ["completed", "completed", "failed"]);
  const chunks = updates.filter(u => u.sessionUpdate === "agent_message_chunk").map(u => u.content);
  assert.match(JSON.stringify(chunks), /Proposed change.*writeFile note.*hello.*deleteFile note/);
  assert.deepEqual(chunks.at(-1), { type: "text", text: "other session" });
  assert.match(JSON.stringify(model.doStreamCalls[3]?.prompt), /Write then read.*Delete/);
  assert.doesNotMatch(JSON.stringify(model.doStreamCalls[5]?.prompt), /Write then read/);
});

test("ACP cancel interrupts a pending approval and ignores a late allow", { timeout: 5000 }, async t => {
  let notify!: () => void;
  let respond!: (value: RequestPermissionResponse) => void;
  const requested = new Promise<void>(resolve => { notify = resolve; });
  const decision = new Promise<RequestPermissionResponse>(resolve => { respond = resolve; });
  const model = script("remembered", write, "done");
  const { agent, send, sessionId, cwd, historyDirectory } = await connect(t, model, () => {
    notify();
    return decision;
  });
  await send("First turn");
  const turn = send("Write a note");
  await requested;
  await assert.rejects(send("overlap"), RequestError);
  await agent.notify(session.cancel, { sessionId });
  assert.equal((await turn).stopReason, "cancelled");
  respond({ outcome: { outcome: "selected", optionId: "allow" } });
  assert.equal((await send("Continue")).stopReason, "end_turn");
  const input = JSON.stringify(model.doStreamCalls.at(-1)?.prompt);
  assert.match(input, /First turn.*remembered.*Write a note.*Turn interrupted.*Continue/);
  assert.doesNotMatch(input, /tool-call|Proposed change/);
  assert.deepEqual(await readdir(cwd), []);
  await agent.request(session.close, { sessionId });
  await assert.rejects(send("closed"), RequestError);
  const restored = await reconnect(t, historyDirectory, script());
  await restored.agent.request(session.load, { sessionId, cwd, mcpServers: [] });
  assert.deepEqual(restored.replay.filter(u => u.sessionUpdate === "user_message_chunk").map(u => u.content),
    ["First turn", "Write a note", "Continue"].map(text => ({ type: "text", text })));
  assert.ok(!restored.replay.some(u => u.sessionUpdate === "tool_call"));
});

test("cancelled first request survives reconnect with finished results but no pending operations", { timeout: 5000 }, async t => {
  let ready!: () => void;
  const pending = new Promise<void>(resolve => { ready = resolve; });
  const first = await connect(t, script({ toolName: "readFile", input: { filePath: "note" } }, write),
    () => { ready(); return new Promise(() => {}); });
  const { cwd, sessionId, historyDirectory } = first;
  await writeFile(join(cwd, "note"), "previous-value");
  const turn = first.send("Update the examples after checking the note");
  await pending;
  await first.agent.notify(session.cancel, { sessionId });
  assert.equal((await turn).stopReason, "cancelled");
  first.connection.close();
  await writeFile(join(cwd, "note"), "replacement");

  const model = script("retry");
  const { agent, replay, permissions } = await reconnect(t, historyDirectory, model);
  await agent.request(session.load, { cwd, sessionId, mcpServers: [] });
  assert.deepEqual(replay.map(u => u.sessionUpdate),
    ["user_message_chunk", "tool_call", "tool_call_update", "agent_message_chunk"]);
  await agent.request(session.prompt, { sessionId, prompt: [{ type: "text", text: "Try again" }] });
  const input = JSON.stringify(model.doStreamCalls[0]?.prompt);
  assert.match(input, /Update the examples.*readFile.*tool-result.*previous-value.*Turn interrupted.*Try again/);
  assert.doesNotMatch(input, /writeFile|Proposed change/);
  assert.deepEqual(permissions, []);
  assert.equal(await readFile(join(cwd, "note"), "utf8"), "replacement");
});

test("ACP rejects invalid workspaces, unsupported attachments and unconfigured models", async t => {
  const { agent, sessionId } = await connect(t, script(), () => assert.fail());
  await assert.rejects(agent.request(session.new, { cwd: ".", mcpServers: [] }), RequestError);
  await assert.rejects(agent.request(session.prompt, {
    sessionId, prompt: [{ type: "image", mimeType: "image/png", data: "AAAA" }],
  }), RequestError);
  await assert.rejects(agent.request(session.setConfigOption, {
    sessionId, configId: "model", value: "other",
  }), RequestError);
});

test("Bash requires explicit approval even at the step limit", async t => {
  const command = "echo test > must-not-exist";
  const requests: RequestPermissionRequest[] = [];
  const { send, cwd, updates } = await connect(t, script({ toolName: "bash", input: { command } }), request => {
    requests.push(request);
    return { outcome: { outcome: "cancelled" } };
  }, "1");
  assert.equal((await send("Run the command")).stopReason, "max_turn_requests");
  assert.equal(requests[0]?.toolCall.kind, "execute");
  assert.ok(requests[0]?.toolCall.title?.includes(command));
  assert.deepEqual(await readdir(cwd), []);
  assert.ok(updates.some(u => u.sessionUpdate === "tool_call_update" && u.status === "failed"));
});

test("T3 can start the stdio CLI outside this checkout and negotiate v1", { timeout: 15000 }, async t => {
  const entry = fileURLToPath(new URL("../src/acp-cli.ts", import.meta.url));
  const historyDirectory = await mkdtemp(join(tmpdir(), "harness-history-"));
  t.after(() => rm(historyDirectory, { recursive: true, force: true }));
  const child = spawn(process.execPath, [
    "--import", import.meta.resolve("tsx"), entry, "--model", "first", "--model", "second",
  ], { cwd: tmpdir(), env: { ...process.env, HARNESS_ACP_DIR: historyDirectory } });
  const exited = once(child, "exit");
  t.after(() => { if (child.exitCode === null) child.kill(); });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function request(id: number, method: string, params: object) {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    const line = await lines.next();
    assert.ok(!line.done, "Unexpected end of ACP output");
    const reply = JSON.parse(line.value);
    assert.equal(reply.id, id);
    assert.equal(reply.error, undefined);
    return reply.result;
  }
  const id = 2 ** 32;
  const init = await request(id, "initialize", { protocolVersion: 2, clientCapabilities: {} });
  assert.equal(init.protocolVersion, 1);
  const result = await request(id + 1, "session/new", { cwd: tmpdir(), mcpServers: [] });
  assert.equal(result.configOptions[0].currentValue, "first");
  const changed = await request(id + 2, "session/set_config_option", {
    sessionId: result.sessionId, configId: "model", value: "second",
  });
  assert.equal(changed.configOptions[0].currentValue, "second");
  await request(id + 3, "session/close", { sessionId: result.sessionId });
  child.stdin.end();
  assert.deepEqual(await exited, [0, null]);
});

test("T3 previews literal edits before approval and guards workspace paths", async t => {
  const model = script(
    { toolName: "readFile", input: { filePath: "../outside" } },
    { toolName: "editFile", input: {
      filePath: "note", oldString: "hello", newString: "```\nreplacement", replaceAll: true,
    } },
    "declined",
  );
  const requests: RequestPermissionRequest[] = [];
  const { send, updates, cwd } = await connect(t, model, request => {
    requests.push(request);
    return { outcome: { outcome: "selected", optionId: "reject" } };
  });
  await send("Inspect and edit");
  assert.deepEqual(await readdir(cwd), []);
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.toolCall.content?.[0]?.type, "diff");
  assert.ok(updates.some(update => update.sessionUpdate === "tool_call_update" && update.status === "failed"
    && String(update.rawOutput).includes("outside the workspace")));
  const preview = updates.find(update => update.sessionUpdate === "agent_message_chunk");
  assert.ok(preview?.content.type === "text");
  assert.match(preview.content.text, /````\neditFile note \(replace all\)\n- hello\n\+ ```\n\+ replacement\n````/);
});

test("text attachments are passed inline and resource links stay references", async t => {
  const model = script("received");
  const { agent, sessionId } = await connect(t, model, () => assert.fail());
  await agent.request(session.prompt, { sessionId, prompt: [
    { type: "text", text: "Review" },
    { type: "resource", resource: { uri: "file:///example", text: "included text" } },
    { type: "resource_link", uri: "file:///reference-only", name: "Example" },
  ] });
  assert.match(JSON.stringify(model.doStreamCalls[0]?.prompt), /Review.*included text.*reference-only/);
});

async function reconnect(t: TestContext, historyDirectory: string, model: MockLanguageModelV3) {
  const replay: SessionUpdate[] = [];
  const permissions: RequestPermissionRequest[] = [];
  const connection = client()
    .onNotification(methods.client.session.update, ({ params }) => {
      if (params._meta?.isReplay) replay.push(params.update);
    })
    .onRequest(methods.client.session.requestPermission, ({ params }) => {
      permissions.push(params);
      return { outcome: { outcome: "selected", optionId: "reject" } };
    })
    .connect(harnessAgent({ historyDirectory, models: ["one", "two"], modelFor: () => model }));
  t.after(() => connection.close());
  const { agent } = connection;
  const init = await agent.request(methods.agent.initialize, { protocolVersion: 1, clientCapabilities: {} });
  assert.ok(init.agentCapabilities?.loadSession);
  assert.ok(init.agentCapabilities?.sessionCapabilities?.resume);
  return { agent, replay, permissions };
}

test("load replays public history and restores tool context, reviews and model across restarts", async t => {
  const states = strands(t, "substantial");
  const first = await connect(t, script(implementation, "saved", "checked", "reviewed", "summary"), () =>
    ({ outcome: { outcome: "selected", optionId: "allow" } }));
  const { cwd, historyDirectory, sessionId } = first;
  const params = { sessionId, cwd, mcpServers: [] };
  assert.deepEqual((await first.agent.request(session.list, { cwd })).sessions, []);
  await first.agent.request(session.prompt, { sessionId, prompt: [
    { type: "text", text: "<t3_code_instructions>\nclient settings\n</t3_code_instructions>\n\n<user_request>\nSave a note\n</user_request>" },
    { type: "text", text: "<runtime_info>client context</runtime_info>" },
  ] });
  assert.equal(states.length, 1);
  assert.equal(JSON.parse(states[0]!).request, "Save a note");
  await first.agent.request(session.setConfigOption, { sessionId, configId: "model", value: "two" });
  await first.agent.request(session.close, { sessionId });
  first.connection.close();
  await writeFile(join(cwd, "note"), "replacement");
  assert.equal((await stat(join(historyDirectory, "acp.sqlite"))).mode & 0o777, 0o600);

  const model = script("follow-up");
  const { agent, replay, permissions } = await reconnect(t, historyDirectory, model);
  const { sessions } = await agent.request(session.list, { cwd });
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0]?.title, "Save a note");
  assert.equal(sessions[0]?.cwd, await realpath(cwd));
  assert.equal(sessions[0]?.sessionId, sessionId);
  assert.deepEqual((await agent.request(session.list, { cwd: historyDirectory })).sessions, []);
  await assert.rejects(agent.request(session.load, { ...params, cwd: historyDirectory }), RequestError);
  assert.equal(replay.length, 0);

  const result = await agent.request(session.load, { sessionId, cwd, mcpServers: [] });
  assert.equal(result?.configOptions?.[0]?.currentValue, "two");
  assert.equal(model.doStreamCalls.length, 0);
  assert.deepEqual(permissions, []);
  assert.equal(await readFile(join(cwd, "note"), "utf8"), "replacement");
  const users = replay.filter(u => u.sessionUpdate === "user_message_chunk");
  assert.deepEqual(users.map(u => u.content), [{ type: "text", text: "Save a note" }]);
  assert.deepEqual(replay.filter(u => u.sessionUpdate.startsWith("tool_call")),
    first.updates.filter(u => u.sessionUpdate.startsWith("tool_call")));
  assert.equal(answerAfterTools(replay), "summary");
  assert.doesNotMatch(JSON.stringify(replay), /client settings|Audit the saved solution|agent_thought_chunk/);

  await agent.request(session.prompt, { sessionId, prompt: [{ type: "text", text: "Follow up" }] });
  const input = JSON.stringify(model.doStreamCalls[0]?.prompt);
  assert.match(input, /Save a note.*tool-call.*writeFile.*tool-result.*bytesWritten/);
  assert.match(input, /saved.*checked.*Audit the saved solution.*reviewed.*summary.*Follow up/);
  const third = await reconnect(t, historyDirectory, script("third"));
  await third.agent.request(session.load, params);
  assert.equal(third.replay.filter(u => u.sessionUpdate === "user_message_chunk").length, 2);
  assert.equal(third.replay.filter(u => u.sessionUpdate === "tool_call").length, 1);
});

test("resume skips replay, stale writers fail before inference and delete survives reconnect", async t => {
  const first = await connect(t, script("original"), () => assert.fail());
  const { cwd, sessionId, historyDirectory } = first;
  const params = { cwd, sessionId, mcpServers: [] };
  await first.send("First");
  const model = script("second");
  const { agent, replay } = await reconnect(t, historyDirectory, model);
  await agent.request(session.resume, params);
  assert.deepEqual(replay, []);
  await agent.request(session.prompt, { sessionId, prompt: [{ type: "text", text: "Second" }] });
  assert.match(JSON.stringify(model.doStreamCalls[0]?.prompt), /First.*original.*Second/);
  await assert.rejects(first.send("stale"), /Reload it/);
  await agent.request(session.delete, { sessionId });
  await agent.request(session.delete, { sessionId });
  await assert.rejects(first.send("resurrect"), /Reload it/);
  const third = await reconnect(t, historyDirectory, script());
  assert.deepEqual((await third.agent.request(session.list, {})).sessions, []);
  await assert.rejects(third.agent.request(session.load, params), RequestError);
});

test("Supervised web calls show the destination and never contact Exa when denied", async t => {
  const previous = process.env.HARNESS_WEB;
  if (previous === "off") {
    delete process.env.HARNESS_WEB;
    t.after(() => { process.env.HARNESS_WEB = previous; });
  }
  const attempts = t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected network access"));
  const searches = [
    { toolName: "webSearch", input: { query: "Agent Client Protocol" } },
    { toolName: "webFetch", input: { url: "https://example.com/docs", offset: 100 } },
  ];
  const requests: RequestPermissionRequest[] = [];
  const { send, updates } = await connect(t, script(...searches, "Stopped"), request => {
    requests.push(request);
    return { outcome: { outcome: "selected", optionId: "reject" } };
  });
  await send("Research public docs");
  assert.deepEqual(requests.map(r => r.toolCall.kind), ["fetch", "fetch"]);
  assert.deepEqual(updates.filter(u => u.sessionUpdate === "tool_call").map(u => u.kind),
    ["search", "fetch"]);
  assert.deepEqual(requests.map(r => r.toolCall.rawInput), searches.map(s => s.input));
  assert.match(requests[0]!.toolCall.title!, /Exa.*Agent Client Protocol/);
  assert.match(requests[1]!.toolCall.title!, /Exa.*example.com\/docs.*100/);
  assert.deepEqual(updates.filter(u => u.sessionUpdate === "tool_call_update").map(u => u.status),
    ["failed", "failed"]);
  assert.equal(attempts.mock.callCount(), 0);
});

test("ACP uses client MCP servers after a model switch, gates startup and calls, and closes the child", { timeout: 10000 }, async t => {
  const list = { toolName: "mcpListTools", input: { server: "test-stdio" } };
  const call = { toolName: "mcpCallTool", input: { server: "test-stdio", name: "echo", arguments: { text: "hello" } } };
  const model = script(list, "Denied", list, call, "Done");
  const approvals: RequestPermissionRequest[] = [];
  const { agent, send, cwd, updates, historyDirectory } = await connect(t, model, request => {
    approvals.push(request);
    return { outcome: { outcome: "selected", optionId: approvals.length === 1 ? "reject" : "allow" } };
  });
  const server = `
    const fs = require("node:fs");
    fs.writeFileSync("started", String(process.pid));
    require("node:readline").createInterface({input:process.stdin}).on("line", line => {
      const {id,method,params} = JSON.parse(line);
      if (id == null) return;
      const result = method === "initialize" ?
        {protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:"fixture",version:"1"}} :
        method === "tools/list" ? {tools:[{name:"echo",inputSchema:{type:"object",properties:{text:{type:"string"}}}}]} :
        {content:[{type:"text",text:process.env.TEST_TOKEN === "private-key" ? "echo-"+params.arguments.text : "no token"}]};
      console.log(JSON.stringify({jsonrpc:"2.0",id,result}));
    });`;
  const mcpServers: McpServer[] = [{ name: "test-stdio", command: process.execPath, args: ["-e", server],
    env: [{ name: "TEST_TOKEN", value: "private-key" }] }];
  const { sessionId } = await agent.request(session.new, { cwd, mcpServers });
  await agent.request(session.setConfigOption, { sessionId, configId: "model", value: "two" });
  await send("List the tools", sessionId);
  assert.ok(!(await readdir(cwd)).includes("started"));
  await send("Use echo", sessionId);
  assert.deepEqual(approvals.map(r => r.toolCall.name), ["mcpListTools", "mcpListTools", "mcpCallTool"]);
  assert.match(approvals[1]!.toolCall.title!, /test-stdio.*host command.*ACP client/);
  assert.match(JSON.stringify(updates), /echo-hello/);
  assert.doesNotMatch(JSON.stringify([updates, approvals, model.doStreamCalls]), /private-key/);
  const pid = Number(await readFile(join(cwd, "started"), "utf8"));
  await agent.request(session.close, { sessionId });
  for (let i = 0; i < 100; i++) {
    try { process.kill(pid, 0); } catch { break; }
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
  assert.ok(!(await readFile(join(historyDirectory, "acp.sqlite"))).includes("private-key"));
  await agent.request(session.load, { sessionId, cwd, mcpServers });
  assert.equal(approvals.length, 3);
  assert.equal(Number(await readFile(join(cwd, "started"), "utf8")), pid);
});
