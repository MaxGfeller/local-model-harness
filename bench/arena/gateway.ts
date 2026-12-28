import { reminder } from "../../src/strands.js";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { defaultModel, extendedLimit, openRouterKey } from "../../src/model.js";
import { measure, type Call } from "../metrics.js";

export const model = defaultModel("openrouter");
export const maxCalls = 500;
export const cap = 4096;
export const budgets = ["fixed", "elastic", "high", "provider"] as const;
export type Budget = typeof budgets[number];

// The gateway controls what actually goes over the wire. With "provider"
// omit the field entirely, even if the client library supplies a default.
export function requestLimit(budget: Budget, requested: unknown) {
  if (budget === "provider") return undefined;
  if (budget === "high") return 16384;
  return budget === "elastic" && requested === extendedLimit ? extendedLimit : cap;
}

// Route every harness through one metering point. Do not forward caller
// credentials, choose a different backend, or expose a paid key in Docker.
export function pinnedRequest(body: Record<string, unknown>, budget: Budget = "fixed") {
  const {
    messages, tools, tool_choice, response_format, stop, stream, parallel_tool_calls,
  } = body;
  return {
    model, messages, tools, tool_choice, response_format, stop, stream, parallel_tool_calls,
    ...(stream === true && { stream_options: { include_usage: true } }),
    provider: { only: ["inworld"], allow_fallbacks: false },
    max_tokens: requestLimit(budget, body.max_tokens),
    reasoning_effort: "low",
  };
}

export type MeteredCall = Call & { limit?: number | null; status?: number; failed?: boolean; reminder?: boolean };

export async function gateway(
  record: (call: MeteredCall) => void,
  { key = openRouterKey(), request = fetch, budget = "fixed" }: {
    key?: string;
    request?: typeof fetch;
    budget?: Budget;
  } = {},
) {
  const token = randomUUID();
  let attempts = 0;
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer " + token) {
      return res.writeHead(403).end();
    }
    if (req.url !== "/v1/chat/completions" || req.method !== "POST") {
      return res.writeHead(404).end();
    }
    if (++attempts > maxCalls) return res.writeHead(400).end("Trial call limit reached");
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    const calls: MeteredCall[] = [];
    const meter = measure(calls).createStreamExtractor!();
    const call = calls[0]!;
    try {
      let raw = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 32_000_000) throw new Error("Request too large");
      }
      const body = pinnedRequest(JSON.parse(raw), budget);
      call.limit = body.max_tokens ?? null;
      // Audit delivery independently of the judge log without saving the prompt.
      if (Array.isArray(body.messages) && body.messages.some(message =>
        message?.role === "user" && message.content === reminder)) call.reminder = true;
      const upstream = await request("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        body: JSON.stringify(body),
        headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
        signal: abort.signal,
      });
      call.status = upstream.status;
      const streaming = upstream.headers.get("content-type")?.includes("text/event-stream");
      res.writeHead(upstream.status, {
        "content-type": streaming ? "text/event-stream" : "application/json",
      });
      let buffer = "";
      function observe(data: string) {
        if (!data || data === "[DONE]") return;
        const parsed = JSON.parse(data);
        if (parsed.error) call.failed = true;
        meter.processChunk(parsed);
      }
      // Forward frames immediately, but parse complete lines only. JSON and
      // UTF-8 code points can both span several upstream network chunks.
      if (upstream.body) {
        const decoder = new TextDecoder();
        for await (const bytes of upstream.body) {
          res.write(bytes);
          buffer += decoder.decode(bytes, { stream: true });
          if (!streaming) continue;
          const lines = buffer.split("\n");
          buffer = lines.pop()!;
          for (const line of lines) {
            if (line.startsWith("data:")) observe(line.slice(5).trim());
          }
        }
        buffer += decoder.decode();
      }
      if (!streaming) observe(buffer.trim());
      else if (buffer.startsWith("data:")) observe(buffer.slice(5).trim());
      res.end();
    } catch {
      call.failed = true;
      if (!res.headersSent) res.writeHead(502);
      res.end();
    } finally {
      meter.buildMetadata();
      record(call);
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No gateway port");
  return {
    token,
    url: (docker: boolean) =>
      "http://" + (docker ? "host.docker.internal" : "127.0.0.1") + ":" + address.port + "/v1",
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
