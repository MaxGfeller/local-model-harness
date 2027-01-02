import { randomUUID } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import {
  agent, methods, PROTOCOL_VERSION, RequestError,
  type AgentContext, type McpServer, type ContentBlock, type SessionConfigOption, type SessionUpdate,
  type StopReason, type ToolCall, type ToolKind,
} from "@agentclientprotocol/sdk";
import type { Session, ToolCallInfo } from "@openharness/core";
import type { LanguageModel, ModelMessage } from "ai";
import { createSession, stepLimit } from "./agent.js";
import { AcpHistory } from "./acp-history.js";
import type { SessionMcp } from "./mcp.js";
import { createModel, defaultModel } from "./model.js";
import { Evidence, sendTurn } from "./verification.js";
import { webLabel } from "./web.js";

const kinds: Record<string, ToolKind> = {
  mcpListTools: "execute", mcpCallTool: "execute", skill: "read", bash: "execute", editFile: "edit", writeFile: "edit",
  deleteFile: "delete", readFile: "read", listFiles: "read",
  webSearch: "search", webFetch: "fetch",
};

function describeTool(directory: string, { toolName, input }: ToolCallInfo): ToolCall {
  const args = input as Record<string, unknown> | undefined;
  const path = args?.filePath ?? args?.dirPath;
  const absolute = typeof path === "string" ? resolve(directory, path) : undefined;
  const title = webLabel(toolName, input) ?? (toolName === "bash" ? "Host Bash: " + args?.command
    : toolName === "skill" ? "Load skill " + args?.name
    : [toolName, path ?? ".", args?.replaceAll && "(replace all)"].filter(Boolean).join(" "));
  const tool: ToolCall = {
    toolCallId: randomUUID(), name: toolName, title, kind: kinds[toolName] ?? "other",
    locations: absolute ? [{ path: absolute }] : [], rawInput: input, status: "in_progress",
  };
  if (toolName === "editFile" && absolute) {
    tool.content = [{ type: "diff", path: absolute,
      oldText: String(args?.oldString), newText: String(args?.newString) }];
  } else if (toolName === "writeFile") {
    tool.title += " (create or overwrite)";
    tool.content = [{ type: "content", content: { type: "text", text: String(args?.content) } }];
  }
  return tool;
}

// T3 Code currently labels every file permission "Changed files", even for
// deletion. Show the exact proposed operation before its approval buttons.
function proposal(tool: ToolCall) {
  const lines = [tool.title];
  const preview = tool.content?.[0];
  if (preview?.type === "diff") {
    lines.push(...(preview.oldText ?? "").split("\n").map(line => "- " + line));
    lines.push(...preview.newText.split("\n").map(line => "+ " + line));
  } else if (preview?.type === "content" && preview.content.type === "text") {
    lines.push(preview.content.text);
  }
  // Keep file contents and model-generated filenames inside the code fence.
  const body = lines.join("\n");
  const fence = (body.match(/`{3,}/g) ?? []).reduce(
    (current, run) => run.length >= current.length ? run + "`" : current, "```",
  );
  return "\n\nProposed change\n\n" + fence + "\n" + body + "\n" + fence + "\n\n";
}

function promptText(blocks: ContentBlock[]) {
  const prompt = blocks.map(block => {
    if (block.type === "text") return block.text;
    // Pass references as text. Only the guarded workspace tools may open files.
    if (block.type === "resource_link") return block.uri;
    if (block.type === "resource" && "text" in block.resource)
      return block.resource.uri + "\n" + block.resource.text;
    throw RequestError.invalidParams(undefined, "Only text and text resources are supported.");
  }).join("\n");
  if (!prompt.trim()) throw RequestError.invalidParams(undefined, "Empty prompt.");
  return prompt;
}

function workspace(cwd: string) {
  if (!isAbsolute(cwd) || !statSync(cwd, { throwIfNoEntry: false })?.isDirectory())
    throw RequestError.invalidParams(undefined, "Expected an absolute workspace directory.");
  return realpathSync(cwd);
}

// T3 wraps the user's text in instructions and adds a separate runtime block.
// Keep both in the model input, but show only the request in titles and replay.
function visiblePrompt(blocks: ContentBlock[], t3: boolean): ContentBlock[] {
  if (!t3) return blocks;
  return blocks.flatMap<ContentBlock>((block, index) => {
    if (block.type !== "text") return [block];
    if (index > 0 && block.text.startsWith("<runtime_info>") && block.text.includes("</runtime_info>")) return [];
    const wrapped = /^<t3_code_instructions>.*?<\/t3_code_instructions>\s*<user_request>\n(.*)\n<\/user_request>\s*$/s.exec(block.text);
    return wrapped ? [{ ...block, text: wrapped[1]! }] : [block];
  });
}

class Turn {
  readonly updates: SessionUpdate[] = [];
  readonly controller = new AbortController();
  readonly signal: AbortSignal;
  private readonly calls = new Map<string, { tool: ToolCall; sent: Promise<void> }>();
  private approvals = Promise.resolve();

  constructor(
    readonly directory: string,
    readonly sessionId: string,
    readonly client: AgentContext,
    requestSignal: AbortSignal,
    readonly t3: boolean,
    readonly mcp: SessionMcp,
  ) {
    this.signal = AbortSignal.any([this.controller.signal, requestSignal]);
  }

  private update(update: SessionUpdate) {
    // Keep replay separate from model context, which includes internal review
    // prompts. Combine adjacent deltas without changing live streaming.
    const previous = this.updates.at(-1);
    if (previous?.sessionUpdate === "agent_message_chunk" && previous.content.type === "text"
        && update.sessionUpdate === "agent_message_chunk" && update.content.type === "text") {
      previous.content.text += update.content.text;
    } else if (update.sessionUpdate === "agent_message_chunk") {
      this.updates.push({ ...update, content: { ...update.content } });
    } else {
      this.updates.push(update);
    }
    return this.client.notify(methods.client.session.update, { sessionId: this.sessionId, update });
  }

  private text(text: string) {
    return this.update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
  }

  // An abort can leave partial assistant output or an unanswered tool call.
  // Rebuild only matched calls and results, never a proposal or an approval.
  interrupted(prompt: string) {
    const messages: ModelMessage[] = [{ role: "user", content: prompt }];
    const calls = new Map<string, ToolCall>();
    const updates: SessionUpdate[] = [];
    for (const item of this.updates) {
      if (item.sessionUpdate === "user_message_chunk") updates.push(item);
      if (item.sessionUpdate === "tool_call") calls.set(item.toolCallId, item);
      if (item.sessionUpdate !== "tool_call_update") continue;
      const call = calls.get(item.toolCallId);
      if (!call?.name) continue;
      updates.push({ ...call, sessionUpdate: "tool_call" }, item);
      const ref = { toolCallId: call.toolCallId, toolName: call.name };
      const value = typeof item.rawOutput === "string" ? item.rawOutput : JSON.stringify(item.rawOutput);
      messages.push(
        { role: "assistant", content: [{ ...ref, type: "tool-call", input: call.rawInput }] },
        { role: "tool", content: [{ ...ref, type: "tool-result",
          output: { type: item.status === "failed" ? "error-text" : "text", value } }] },
      );
    }
    const text = "Turn interrupted. Changes may remain on disk. Only continue if requested and recheck current state.";
    messages.push({ role: "assistant", content: text });
    updates.push({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Turn interrupted." } });
    return { messages, updates };
  }

  // OpenHarness may ask for approval before the stream yields tool.start.
  // Announce the call just once and always before the permission request.
  private start(call: ToolCallInfo) {
    let entry = this.calls.get(call.toolCallId);
    if (!entry) {
      const tool = describeTool(this.directory, call);
      tool.title = this.mcp.preview(call) ?? tool.title;
      entry = { tool, sent: this.update({ sessionUpdate: "tool_call", ...tool }) };
      this.calls.set(call.toolCallId, entry);
    }
    return entry;
  }

  approve(call: ToolCallInfo) {
    // A single step can request several edits. Pair each preview with one decision.
    const decision = this.approvals.then(() => this.requestPermission(call));
    this.approvals = decision.then(() => {}, () => {});
    return decision;
  }

  private async requestPermission(call: ToolCallInfo) {
    if (this.signal.aborted) return false;
    const { tool, sent } = this.start(call);
    await sent;
    if (this.signal.aborted) return false;
    if (this.t3 && (tool.kind === "edit" || tool.kind === "delete")) {
      await this.text(proposal(tool));
      if (this.signal.aborted) return false;
    }
    const { outcome } = await this.client.request(methods.client.session.requestPermission, {
      sessionId: this.sessionId,
      // T3 auto-approves local searches even in Supervised mode. Ask for
      // the network fetch while keeping the activity itself a search.
      toolCall: this.t3 && tool.name === "webSearch" ? { ...tool, kind: "fetch" } : tool,
      options: [
        { kind: "allow_once", optionId: "allow", name: "Allow once" },
        { kind: "reject_once", optionId: "reject", name: "Deny" },
      ],
    }, { cancellationSignal: this.signal, stopWaitingOnCancel: true });
    return !this.signal.aborted && outcome.outcome === "selected" && outcome.optionId === "allow";
  }

  async run(session: Session, prompt: string) {
    const evidence = new Evidence();
    let stopReason: StopReason = "end_turn";
    // T3 records these per-turn counters even when negotiating ACP v1.
    let usage: { inputTokens: number; outputTokens: number; totalTokens: number } | undefined;
    let failure: Error | undefined;
    let followUps = 0;
    const events = sendTurn(session, prompt, evidence, this.signal, {
      onLoop: loop => this.text("\n\nPossible loop (" + loop + "). Stop the turn to interrupt it.\n\n"),
    });
    for await (const event of events) {
      if (this.signal.aborted) continue;
      if (evidence.continuations > followUps) {
        followUps = evidence.continuations;
        if (!evidence.review) {
          await this.text("\n\n_Resuming after output limit…_\n\n");
        } else if (evidence.review !== "summary") {
          // T3 joins adjacent message chunks into the final answer. Keep
          // these progress labels transient and out of the replay transcript.
          const text = evidence.review === "caller" ? "Checking the saved result…\n" : "Checking the original requirements…\n";
          await this.client.notify(methods.client.session.update, {
            sessionId: this.sessionId, update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text } },
          });
        }
      }
      switch (event.type) {
        case "text.delta":
          await this.text(event.text);
          break;
        case "tool.start":
          await this.start(event).sent;
          break;
        case "tool.done":
        case "tool.error": {
          const entry = this.calls.get(event.toolCallId);
          if (!entry) break;
          this.calls.delete(event.toolCallId);
          const output = event.type === "tool.error" ? event.error : event.output;
          const result = output as { error?: string; exitCode?: number };
          const failed = event.type === "tool.error" || result?.error || result?.exitCode;
          const text = typeof output === "string" ? output : JSON.stringify(output, null, 2);
          await this.update({
            sessionUpdate: "tool_call_update", toolCallId: entry.tool.toolCallId,
            status: failed ? "failed" : "completed", rawOutput: output,
            content: [{ type: "content", content: { type: "text", text } }],
          });
          break;
        }
        case "error":
          failure = event.error;
          break;
        case "step.done":
          if (event.finishReason === "content-filter") stopReason = "refusal";
          break;
        case "done":
          if (event.result === "max_steps") stopReason = "max_turn_requests";
          if (event.result === "stopped" && stopReason !== "refusal") stopReason = "max_tokens";
          if (event.result === "error") failure ??= new Error("Model request failed.");
          break;
        case "turn.done": {
          const { inputTokens, outputTokens } = event.usage;
          if (inputTokens != null && outputTokens != null)
            usage = { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens };
          break;
        }
      }
    }
    if (failure) throw RequestError.internalError(undefined, failure.message);
    return { stopReason, usage };
  }
}

interface Conversation {
  sessionId: string;
  revision: number;
  directory: string;
  model: string;
  session: ReturnType<typeof createSession>;
  servers: McpServer[];
  turn?: Turn;
}

interface HarnessOptions {
  historyDirectory?: string;
  models?: string[];
  maxSteps?: string;
  modelFor?: (name: string) => LanguageModel;
}

// One app per stdio connection, with independent workspaces and histories.
export function harnessAgent(options: HarnessOptions = {}) {
  const conversations = new Map<string, Conversation>();
  const loading = new Set<string>();
  let t3 = false;
  const modelFor = options.modelFor ?? (name => createModel("ollama", name));
  const models = [...new Set(options.models ?? [defaultModel("ollama")])];
  const maxSteps = stepLimit(options.maxSteps);
  const initialModel = models[0] ?? "";
  if (!initialModel || models.some(name => !name.trim())) throw new Error("Expected a model name.");
  const history = new AcpHistory(options.historyDirectory);

  function get(id: string) {
    if (loading.has(id)) throw RequestError.invalidRequest(undefined, "Session is loading.");
    const state = conversations.get(id);
    if (!state) throw RequestError.sessionNotFound(id);
    return state;
  }

  function modelOptions(currentValue: string): SessionConfigOption[] {
    return [{
      id: "model", category: "model", name: "Model", type: "select", currentValue,
      options: models.map(value => ({ value, name: value })),
    }];
  }

  function create(sessionId: string, directory: string, model: string, servers: McpServer[] = [], revision = 0) {
    const state: Conversation = {
      sessionId, directory, model, revision, servers,
      session: createSession(directory, modelFor(model),
        call => state.turn?.approve(call) ?? false, maxSteps, servers),
    };
    return state;
  }

  async function restore(sessionId: string, cwd: string, servers?: McpServer[], client?: AgentContext) {
    if (conversations.get(sessionId)?.turn || loading.has(sessionId))
      throw RequestError.invalidRequest(undefined, "Session is busy.");
    const directory = workspace(cwd);
    const saved = history.load(sessionId, directory);
    const model = models.includes(saved.model) ? saved.model : initialModel;
    const state = create(sessionId, directory, model, servers, saved.revision);
    state.session.messages = saved.messages;
    loading.add(sessionId);
    try {
      if (client) {
        for (const update of saved.updates) {
          await client.notify(methods.client.session.update, { sessionId, update, _meta: { isReplay: true } });
        }
      }
      await conversations.get(sessionId)?.session.mcp.close();
      conversations.set(sessionId, state);
      return { configOptions: modelOptions(model) };
    } finally {
      loading.delete(sessionId);
    }
  }

  const { session } = methods.agent;
  return agent({ name: "local-model-harness" })
    .onConnect(connection => {
      void connection.closed.then(() => {
        for (const state of conversations.values()) {
          state.turn?.controller.abort();
          void state.session.mcp.close();
        }
        history.close();
      });
    })
    .onRequest(methods.agent.initialize, ({ params }) => {
      t3 = params.clientInfo?.name === "t3-code";
      return {
        protocolVersion: PROTOCOL_VERSION,
        agentInfo: { name: "local-model-harness", title: "Local Model Harness", version: "0.1.0" },
        agentCapabilities: {
          mcpCapabilities: { http: true, sse: true },
          promptCapabilities: { embeddedContext: true },
          loadSession: true,
          sessionCapabilities: { close: {}, list: {}, resume: {}, delete: {} },
        },
        authMethods: [],
      };
    })
    .onRequest(session.new, ({ params: { cwd, mcpServers } }) => {
      const sessionId = randomUUID();
      conversations.set(sessionId, create(sessionId, workspace(cwd), initialModel, mcpServers));
      return { sessionId, configOptions: modelOptions(initialModel) };
    })
    .onRequest(session.list, ({ params }) => ({
      sessions: history.list(params.cwd == null ? undefined : workspace(params.cwd)),
    }))
    .onRequest(session.load, ({ params, client }) => restore(params.sessionId, params.cwd, params.mcpServers, client))
    .onRequest(session.resume, ({ params }) => restore(params.sessionId, params.cwd, params.mcpServers))
    .onRequest(session.delete, ({ params: { sessionId } }) => {
      if (loading.has(sessionId) || conversations.get(sessionId)?.turn)
        throw RequestError.invalidRequest(undefined, "Session is busy.");
      history.delete(sessionId);
      void conversations.get(sessionId)?.session.mcp.close();
      conversations.delete(sessionId);
      return {};
    })
    .onRequest(session.setConfigOption, ({ params: { sessionId, configId, value } }) => {
      const state = get(sessionId);
      if (state.turn) throw RequestError.invalidRequest(undefined, "Turn in progress.");
      if (configId !== "model" || typeof value !== "string" || !models.includes(value))
        throw RequestError.invalidParams(undefined, "Unknown model or option.");
      if (state.model !== value) {
        const next = create(sessionId, state.directory, value, state.servers);
        if (state.revision) next.revision = history.save(state, value);
        next.session.messages = state.session.messages;
        conversations.set(sessionId, next);
        void state.session.mcp.close();
      }
      return { configOptions: modelOptions(value) };
    })
    .onRequest(session.prompt, async ({ params: { sessionId, prompt }, client, signal }) => {
      const state = get(sessionId);
      if (state.turn) throw RequestError.invalidRequest(undefined, "Turn in progress.");
      const text = promptText(prompt);
      history.check(state);
      const before = state.session.messages;
      const turn = new Turn(state.directory, sessionId, client, signal, t3, state.session.mcp);
      for (const content of visiblePrompt(prompt, t3))
        turn.updates.push({ sessionUpdate: "user_message_chunk", content });
      state.turn = turn;
      try {
        const response = await turn.run(state.session, text);
        turn.signal.throwIfAborted();
        state.revision = history.save(state, state.model, {
          messages: state.session.messages.slice(before.length), updates: turn.updates,
        });
        return response;
      } catch (error) {
        state.session.messages = before;
        if (turn.signal.aborted) {
          const interrupted = turn.interrupted(text);
          state.revision = history.save(state, state.model, interrupted);
          state.session.messages = [...before, ...interrupted.messages];
          return { stopReason: "cancelled" };
        }
        throw error;
      } finally {
        turn.controller.abort();
        state.turn = undefined;
      }
    })
    .onNotification(session.cancel, ({ params }) => conversations.get(params.sessionId)?.turn?.controller.abort())
    .onRequest(session.close, async ({ params }) => {
      const state = get(params.sessionId);
      state.turn?.controller.abort();
      conversations.delete(params.sessionId);
      await state.session.mcp.close();
      return {};
    });
}
