import { createMCPClient, type MCPClient, type ListToolsResult } from "@ai-sdk/mcp";
import { Experimental_StdioMCPTransport } from "@ai-sdk/mcp/mcp-stdio";
import { closeMCPClients, type ToolCallInfo } from "@openharness/core";
import { tool, type ToolSet } from "ai";
import { z } from "zod";
import { environmentNames, resolveServer, type Server } from "./mcp-config.js";

export function mcpLabel({ toolName, input }: Pick<ToolCallInfo, "toolName" | "input">) {
  if (toolName !== "mcpListTools" && toolName !== "mcpCallTool") return;
  const args = input as { server?: string; name?: string };
  return "MCP " + args?.server + (toolName === "mcpListTools" ? " · list tools" : " · " + args?.name);
}

type Connection = { client: MCPClient; definitions: ListToolsResult };

// OpenHarness connects all configured servers before model inference. Instead,
// put both discovery and execution behind its per-tool approval boundary.
export class SessionMcp {
  private connections = new Map<string, Promise<Connection>>();
  private lifetime = new AbortController();

  constructor(private cwd: string, private servers: Map<string, Server>) {}

  preview(call: ToolCallInfo) {
    const label = mcpLabel(call);
    if (!label) return;
    const server = this.servers.get((call.input as { server: string }).server);
    if (!server) return label;
    const { config, source } = server;
    // Avoid credentials in arguments, headers, query strings or URL paths.
    const destination = config.type === "stdio" ? "host command " + config.command
      : URL.canParse(config.url) ? new URL(config.url).origin : "remote endpoint";
    const variables = environmentNames(server);
    return label + " · " + destination + " · " + source + (variables.length ? " · uses " + variables.join(", ") : "");
  }

  tools(): ToolSet {
    if (!this.servers.size) return {};
    const server = z.enum([...this.servers.keys()]);
    return {
      mcpListTools: tool({
        description: "Connect to a configured MCP server and list its tools, descriptions and input schemas. Start here before mcpCallTool.",
        inputSchema: z.object({ server, offset: z.number().int().nonnegative().default(0) }),
        execute: ({ server, offset }, { abortSignal }) => this.run(server, abortSignal, async ({ definitions }) => {
          const end = offset + 10;
          return {
            tools: definitions.tools.slice(offset, end).map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
            nextOffset: end < definitions.tools.length ? end : undefined,
          };
        }),
      }),
      mcpCallTool: tool({
        description: "Call a tool advertised by mcpListTools on that server. Supply arguments matching its input schema.",
        inputSchema: z.object({ server, name: z.string().min(1), arguments: z.record(z.string(), z.unknown()).default({}) }),
        execute: ({ server, name, arguments: args }, options) =>
          this.run(server, options.abortSignal, async ({ client, definitions }, signal) => {
            const remote = client.toolsFromDefinitions(definitions)[name];
            if (!remote) return { error: "Unknown or disabled MCP tool. Use mcpListTools to check available tools." };
            const result = await remote.execute(args, { ...options, abortSignal: signal, messages: [] });
            if (Symbol.asyncIterator in result) throw new Error("Expected a single MCP result.");
            if (result.isError) return { error: "The MCP tool reported a failure.", content: result.content };
            return { content: result.content, structuredContent: result.structuredContent };
          }),
      }),
    };
  }

  private async connect(server: Server, signal: AbortSignal): Promise<Connection> {
    const config = resolveServer(server, this.cwd);
    const transport = config.type === "stdio"
      ? new Experimental_StdioMCPTransport({ ...config, stderr: "ignore" })
      : { ...config, redirect: "error" as const };
    const client = await createMCPClient({ clientName: "local-model-harness", transport, initializationOptions: { signal } });
    try {
      const tools: ListToolsResult["tools"] = [];
      let cursor: string | undefined;
      const seen = new Set<string>();
      do {
        const page = await client.listTools({ params: { cursor }, options: { signal } });
        tools.push(...page.tools.filter(({ name }) =>
          (!server.allow || server.allow.includes("*") || server.allow.includes(name)) && !server.deny?.includes(name)));
        cursor = page.nextCursor;
        if (cursor && seen.has(cursor)) throw new Error("Repeated MCP cursor.");
        if (cursor) seen.add(cursor);
      } while (cursor);
      return { client, definitions: { tools } };
    } catch (error) {
      await closeMCPClients([client]);
      throw error;
    }
  }

  private async run<T>(name: string, abort: AbortSignal | undefined, use: (connection: Connection, signal: AbortSignal) => Promise<T>) {
    const server = this.servers.get(name);
    if (!server) throw new Error("Unknown MCP server.");
    const timeout = AbortSignal.timeout(60_000);
    const signal = AbortSignal.any([this.lifetime.signal, timeout, ...(abort ? [abort] : [])]);
    signal.throwIfAborted();
    const pending = this.connections.get(name) ?? this.connect(server, signal);
    this.connections.set(name, pending);
    try {
      const connection = await pending;
      signal.throwIfAborted();
      return await use(connection, signal);
    } catch {
      if (this.connections.get(name) === pending) {
        this.connections.delete(name);
        await pending.then(({ client }) => closeMCPClients([client]), () => {});
      }
      abort?.throwIfAborted();
      // Transport errors can contain credentials or complete HTTP responses.
      throw new Error(timeout.aborted ? "MCP request timed out." : "MCP request failed. Check server settings and authentication.");
    }
  }

  async close() {
    this.lifetime.abort();
    const pending = [...this.connections.values()];
    this.connections.clear();
    await Promise.all(pending.map(p => p.then(({ client }) => closeMCPClients([client]), () => {})));
  }
}
