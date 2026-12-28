import {
  createOpenAICompatible,
  type OpenAICompatibleProviderSettings,
} from "@ai-sdk/openai-compatible";
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

export type Provider = "ollama" | "openrouter";

export function parseProvider(value: string): Provider {
  if (value === "ollama" || value === "openrouter") return value;
  throw new Error("Choose ollama or openrouter as the provider.");
}

export function defaultModel(provider: Provider) {
  return provider === "openrouter"
    ? "meta/muse-glimmer-1.5"
    : process.env.OLLAMA_MODEL || "muse-glimmer-1.5:latest";
}

// Reasoning and tool arguments share the hosted provider's response budget.
export function outputLimit(value = process.env.HARNESS_MAX_OUTPUT_TOKENS ?? "4096") {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) throw new Error("Expected a positive output token limit.");
  return n;
}

export const extendedLimit = 8192;

interface ModelOptions {
  gateway?: { baseURL: string; apiKey: string };
  // null explicitly delegates the limit to the provider.
  maxOutputTokens?: number | null;
  metadataExtractor?: OpenAICompatibleProviderSettings["metadataExtractor"];
  route?: string;
}

export function openRouterKey() {
  // Read just this setting without exporting the whole file to child processes.
  const key = process.env.OPENROUTER_API_KEY ||
    (existsSync(".env") && parseEnv(readFileSync(".env", "utf8")).OPENROUTER_API_KEY);
  if (!key) throw new Error("Set OPENROUTER_API_KEY in .env or the environment.");
  return key;
}

function connection(provider: Provider) {
  if (provider === "openrouter")
    return { baseURL: "https://openrouter.ai/api/v1", apiKey: openRouterKey() };

  const host = process.env.OLLAMA_HOST || "127.0.0.1:11434";
  const url = new URL(host.includes("://") ? host : `http://${host}`);
  url.pathname = "/v1";
  return { baseURL: url.href };
}

/** Both entry points share the same model settings and streaming protocol. */
export function createModel(provider: Provider, name: string, options: ModelOptions = {}) {
  const limit = provider === "openrouter" && options.maxOutputTokens === undefined
    ? outputLimit() : options.maxOutputTokens;
  const client = createOpenAICompatible({
    name: provider,
    ...(options.gateway ?? connection(provider)),
    includeUsage: true,
    metadataExtractor: options.metadataExtractor,
    transformRequestBody: (body) => ({
      ...body,
      ...(provider === "openrouter" && { max_tokens: limit === null ? undefined : body.max_tokens ?? limit }),
      // Keep Glimmer's reasoning effort comparable between local and hosted runs.
      ...(/^(meta\/)?muse-glimmer-/.test(name) && { reasoning_effort: "low" }),
      ...(provider === "openrouter" &&
        options.route && {
          provider: { only: [options.route], allow_fallbacks: false },
        }),
    }),
  });
  return client.chatModel(name);
}
