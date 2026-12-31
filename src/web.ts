import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { createMCPClient } from "@ai-sdk/mcp";
import { tool } from "ai";
import { z } from "zod";
import { toolOutput } from "./tool-output.js";

export function webLabel(name: string, input: unknown) {
  const args = input as { query?: string; url?: string; offset?: number };
  if (name === "webSearch") return "Search Exa for " + JSON.stringify(args?.query);
  if (name === "webFetch") return "Read via Exa " + JSON.stringify(args?.url)
    + (args?.offset ? " at offset " + args.offset : "");
}

const urlSchema = z.string().max(2048).refine(value => {
  if (!/^https?:\/\//i.test(value) || /[\s\\]/.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return z.regexes.domain.test(url.hostname) && !/\.(local|localhost|internal)$/.test(url.hostname)
    && !url.username && !url.password && !value.includes("#");
}, "Use a public HTTP(S) domain without credentials or a fragment.");

const responseSchema = z.object({
  content: z.array(z.object({ type: z.literal("text"), text: z.string() })),
  isError: z.boolean().optional(),
});

// T3 launches the harness in the selected workspace. Never load credentials
// from that project or export the user's settings to child processes.
async function exaKey() {
  const override = process.env.EXA_API_KEY?.trim();
  if (override) return override;
  try {
    const config = await readFile(join(homedir(), ".local-model-harness", ".env"), "utf8");
    return parseEnv(config).EXA_API_KEY?.trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error("Could not read ~/.local-model-harness/.env.");
  }
}

// Connect only after approval. Never forward model context, tool definitions
// from the client, or provider error bodies to the other side.
async function exa(name: "web_search_exa" | "web_fetch_exa", args: object, abort?: AbortSignal) {
  abort?.throwIfAborted();
  const timeout = AbortSignal.timeout(30_000);
  const signal = abort ? AbortSignal.any([abort, timeout]) : timeout;
  const key = await exaKey();
  signal.throwIfAborted();
  try {
    const client = await createMCPClient({
      clientName: "local-model-harness",
      transport: {
        type: "http", url: "https://mcp.exa.ai/mcp", redirect: "error",
        headers: key ? { "x-api-key": key } : undefined,
      },
      initializationOptions: { signal },
    });
    try {
      const definitions = await client.listTools({ options: { signal } });
      const remote = client.toolsFromDefinitions(definitions)[name];
      if (!remote) throw new Error("Unavailable Exa tool");
      const result = responseSchema.parse(await remote.execute(args, {
        abortSignal: signal, messages: [], toolCallId: name,
      }));
      const text = result.content.map(block => block.text).join("\n\n").trim();
      if (result.isError || !text) throw new Error(text);
      return text;
    } finally {
      await client.close();
    }
  } catch (error) {
    abort?.throwIfAborted();
    if (timeout.aborted) throw new Error("Exa timed out after 30 seconds.");
    const message = String(error);
    if (/429|rate.limit|quota/i.test(message))
      throw new Error("Exa rate limit reached. Wait or configure EXA_API_KEY.");
    if (/401|403|unauthorized|invalid api key/i.test(message))
      throw new Error("Exa rejected the request. Check EXA_API_KEY.");
    throw new Error(name === "web_fetch_exa"
      ? "Exa could not read the page. Check the public URL or try another source."
      : "Exa search failed. Check connectivity or try again later.");
  }
}

function clip(text: string, limit: number) {
  return text.length <= limit ? text : text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "") + "…";
}

// Exa sends a single Markdown response. Budget each ranked hit separately
// so the first long highlight cannot crowd out the other source URLs.
function snippets(text: string, compact: boolean) {
  return text.split(/\n---\n\n(?=Title: )/).slice(0, 4)
    .map(hit => clip(hit.trim(), compact ? 900 : 2000)).join("\n\n");
}

export function createWebTools(mode = toolOutput()) {
  const compact = mode === "compact";
  const webSearch = tool({
    description: "Search the public web via Exa for current facts or documentation. Returns ranked sources with URLs and highlights.",
    inputSchema: z.object({ query: z.string().trim().min(1).max(500) }),
    execute: async ({ query }, { abortSignal }) => {
      const text = await exa("web_search_exa", {
        query, numResults: 4, objective: "Prefer relevant primary sources and official documentation.",
      }, abortSignal);
      return snippets(text, compact);
    },
  });
  const webFetch = tool({
    description: "Read one public HTTP(S) page as Markdown via Exa. For more, use the returned character offset.",
    inputSchema: z.object({ url: urlSchema, offset: z.number().int().nonnegative().optional() }),
    execute: async ({ url, offset = 0 }, { abortSignal }) => {
      const maxCharacters = compact ? 3000 : 10000;
      const text = await exa("web_fetch_exa", { urls: [url], maxCharacters, offset }, abortSignal);
      const page = text.replace(
        /Call web_fetch_exa with this URL and offset=(\d+) to read more\.\]$/,
        "Call webFetch with this URL and offset=$1 to read more.]",
      );
      return clip(page, maxCharacters + 1000);
    },
  });
  return { webSearch, webFetch };
}
