import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { McpServer } from "@agentclientprotocol/sdk";
import type { MCPServerConfig } from "@openharness/core";
import { parse as jsonc, type ParseError } from "jsonc-parser";
import { parse as toml } from "smol-toml";
import { z } from "zod";
import { configFile, type Locations } from "./discovery.js";

const strings = z.record(z.string(), z.string());
const names = z.array(z.string());
const entry = z.object({
  type: z.string().optional(), command: z.union([z.string(), names]).optional(), args: names.optional(),
  cwd: z.string().optional(), env: strings.optional(), environment: strings.optional(), env_vars: names.optional(),
  url: z.string().optional(), httpUrl: z.string().optional(), headers: strings.optional(), http_headers: strings.optional(),
  env_http_headers: strings.optional(), bearer_token_env_var: z.string().optional(),
  enabled: z.boolean().optional(), disabled: z.boolean().optional(),
  enabled_tools: names.optional(), disabled_tools: names.optional(), tools: z.union([names, z.record(z.string(), z.unknown())]).optional(),
  includeTools: names.optional(), excludeTools: names.optional(),
});
type Entry = z.infer<typeof entry>;

export interface Server {
  source: string;
  config: MCPServerConfig;
  allow?: string[];
  deny?: string[];
  directory?: string;
}

function normalize(raw: Entry, root: string, source: string): Server | undefined {
  const command = Array.isArray(raw.command) ? raw.command[0] : raw.command;
  const args = Array.isArray(raw.command) ? raw.command.slice(1) : raw.args;
  const type = raw.type ?? (command ? "stdio" : "http");
  const allow = raw.enabled_tools ?? raw.includeTools ?? (Array.isArray(raw.tools) ? raw.tools : undefined);
  const filters = { source, directory: root, allow, deny: raw.disabled_tools ?? raw.excludeTools };
  if ((type === "local" || type === "stdio") && command) {
    const env = { ...raw.environment, ...raw.env };
    for (const key of raw.env_vars ?? []) {
      if (process.env[key] !== undefined) env[key] = "${env:" + key + "}";
    }
    return { ...filters, config: { type: "stdio", command, args, env, cwd: raw.cwd ?? root } };
  }
  const url = raw.httpUrl ?? raw.url;
  if (!url || !["remote", "http", "sse", "streamable-http"].includes(type)) return;
  const headers = { ...raw.http_headers, ...raw.headers };
  for (const [key, variable] of Object.entries(raw.env_http_headers ?? {})) headers[key] = "${env:" + variable + "}";
  if (raw.bearer_token_env_var) headers.Authorization = "Bearer ${env:" + raw.bearer_token_env_var + "}";
  return { ...filters, config: { type: type === "sse" ? "sse" : "http", url, headers } };
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function discoverServers(paths: Locations, supplied: McpServer[] = []) {
  const servers = new Map<string, Server>();
  if (process.env.HARNESS_MCP === "off") return servers;
  const { home, config, claude, codex, project, cwd } = paths;
  function add(source: string, entries: unknown, root: string) {
    for (const [name, value] of Object.entries(object(entries))) {
      if (!name.trim()) continue;
      servers.delete(name);
      const raw = entry.safeParse(value);
      if (!raw.success || raw.data.enabled === false || raw.data.disabled) continue;
      const server = normalize(raw.data, root, source);
      if (server) servers.set(name, server);
    }
  }
  function load(path: string, root?: string) {
    const text = configFile(path, root === undefined);
    if (!text) return;
    try {
      const errors: ParseError[] = [];
      const data = object(path.endsWith(".toml") ? toml(text) : jsonc(text, errors, { allowTrailingComma: true }));
      if (errors.length) return;
      add(path, data.mcpServers ?? data.mcp_servers ?? data.servers ?? data.mcp, root ?? cwd);
      return data;
    } catch {
      // Ignore malformed optional files without echoing their contents.
    }
  }
  const appData = process.platform === "darwin" ? join(home, "Library/Application Support")
    : process.platform === "win32" ? process.env.APPDATA ?? config : config;
  load(join(appData, "Claude/claude_desktop_config.json"));
  load(join(appData, "Code/User/mcp.json"));
  load(join(process.env.COPILOT_HOME || join(home, ".copilot"), "mcp-config.json"));
  load(join(home, ".gemini/settings.json"));
  load(join(config, "opencode/opencode.json"));
  load(join(config, "opencode/opencode.jsonc"));
  load(join(home, ".cursor/mcp.json"));
  load(join(claude, "mcp.json"));
  load(join(claude, "settings.json"));
  const userFile = join(process.env.CLAUDE_CONFIG_DIR || home, ".claude.json");
  const user = load(userFile);
  load(join(home, ".agents/mcp.json"));
  load(join(home, ".mcp.json"));
  load(join(codex, "config.toml"));
  for (const root of project) {
    for (const file of [".vscode/mcp.json", ".gemini/settings.json", "opencode.json", "opencode.jsonc",
      ".cursor/mcp.json", ".claude/mcp.json", ".claude/settings.json", ".claude/settings.local.json",
      ".codex/config.toml", ".agents/mcp.json", ".mcp.json"]) {
      load(join(root, file), root);
    }
    const local = object(object(user?.projects)[root]);
    add(userFile, local.mcpServers, root);
  }
  // ACP credentials live only in this session, never in the saved transcript.
  for (const server of supplied) {
    const config: MCPServerConfig = "command" in server
      ? { type: "stdio", command: server.command, args: server.args, cwd, env: Object.fromEntries(server.env.map(e => [e.name, e.value])) }
      : { type: server.type, url: server.url, headers: Object.fromEntries(server.headers.map(h => [h.name, h.value])) };
    servers.set(server.name, { config, source: "ACP client" });
  }
  return servers;
}

const variable = /\$\{(?:env:)?([A-Za-z_][A-Za-z_0-9]*)(?::-([^}]*))?\}|\{env:([A-Za-z_][A-Za-z_0-9]*)\}/g;

export function environmentNames(server: Server) {
  if (!server.directory) return [];
  const names = new Set<string>();
  for (const match of JSON.stringify(server.config).matchAll(variable)) {
    if (match[0] !== "${workspaceFolder}") names.add((match[1] ?? match[3])!);
  }
  return [...names];
}

// Expand only on approved use. ACP already supplies resolved values.
export function resolveServer(server: Server, cwd: string): MCPServerConfig {
  const { config } = server;
  if (!server.directory) return config;
  function expand(value: string) {
    return value.replace(variable, (match, name, fallback, alt) => {
      if (match === "${workspaceFolder}") return cwd;
      const item = process.env[name ?? alt] ?? fallback;
      if (item == null) throw new Error("Missing MCP environment variable");
      return item;
    });
  }
  function fields(values?: Record<string, string>) {
    return Object.fromEntries(Object.entries(values ?? {}).map(([key, value]) => [key, expand(value)]));
  }
  if (config.type === "stdio") {
    const path = (value: string) => expand(value).replace(/^~\//, homedir() + "/");
    return { type: "stdio", command: path(config.command), args: config.args?.map(expand),
      cwd: resolve(server.directory, path(config.cwd ?? cwd)), env: fields(config.env) };
  }
  return { ...config, url: expand(config.url), headers: fields(config.headers) };
}
