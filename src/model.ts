import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

export const defaultModel = "muse-glimmer-1.5:latest";

/** Connect directly to Ollama's chat endpoint, without a cloud provider or API key. */
export function createModel(name: string, host = process.env.OLLAMA_HOST || "127.0.0.1:11434") {
  const url = new URL(host.includes("://") ? host : `http://${host}`);
  url.pathname = "/v1";

  const ollama = createOpenAICompatible({
    name: "ollama",
    baseURL: url.href,
    includeUsage: true,
    // Glimmer defaults to xhigh. Keep short tool calls responsive and leave
    // other models' reasoning settings alone.
    transformRequestBody: (body) =>
      name.startsWith("muse-glimmer-") ? { ...body, reasoning_effort: "low" } : body,
  });

  return ollama.chatModel(name);
}
