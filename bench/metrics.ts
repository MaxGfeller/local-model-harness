import type { OpenAICompatibleProviderSettings } from "@ai-sdk/openai-compatible";

export interface Call {
  provider?: string;
  finishReason?: string;
  firstTokenMs?: number;
  elapsedMs?: number;
  input?: number;
  cached?: number;
  output?: number;
  reasoning?: number;
  usd?: number;
}

interface Chunk {
  provider?: string;
  choices?: { delta?: Record<string, unknown>; finish_reason?: string }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
    completion_tokens_details?: { reasoning_tokens?: number };
    cost?: number;
  };
}

// Capture raw usage before the AI SDK and OpenHarness normalize it. Never
// persist requests, model reasoning, credentials or file contents in traces.
export function measure(
  calls: Call[],
  onComplete?: (call: Readonly<Call>) => void,
): NonNullable<OpenAICompatibleProviderSettings["metadataExtractor"]> {
  return {
    async extractMetadata() {
      return undefined;
    },
    createStreamExtractor() {
      const start = performance.now();
      const call: Call = {};
      calls.push(call);
      return {
        processChunk(chunk) {
          const { provider, choices, usage } = chunk as Chunk;
          call.provider ??= provider;
          if (choices?.[0]?.finish_reason) call.finishReason = choices[0].finish_reason;
          const delta = choices?.[0]?.delta;
          if (delta?.content || delta?.reasoning || delta?.reasoning_content || delta?.tool_calls) {
            call.firstTokenMs ??= Math.round(performance.now() - start);
          }
          if (usage) {
            call.input = usage.prompt_tokens;
            call.cached = usage.prompt_tokens_details?.cached_tokens;
            call.output = usage.completion_tokens;
            call.reasoning = usage.completion_tokens_details?.reasoning_tokens;
            call.usd = usage.cost;
          }
        },
        buildMetadata() {
          call.elapsedMs = Math.round(performance.now() - start);
          onComplete?.(call);
          return undefined;
        },
      };
    },
  };
}

// A missing counter is unknown, not a zero-cost call.
export function totals(calls: Call[]) {
  function sum(field: "input" | "cached" | "output" | "reasoning" | "usd") {
    if (!calls.length || calls.some((call) => call[field] == null)) return null;
    return calls.reduce((total, call) => total + call[field]!, 0);
  }
  const input = sum("input");
  const cached = sum("cached");
  return {
    input,
    cached,
    uncached: input != null && cached != null ? input - cached : null,
    output: sum("output"),
    reasoning: sum("reasoning"),
    usd: sum("usd"),
  };
}
