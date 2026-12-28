import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { setTimeout as wait } from "node:timers/promises";
import { fixtures } from "./fixtures.js";
import { decide, glimmer, request, resident, send } from "./ollama.js";
import { percentile } from "./replay.js";

const tasks = ["CSV parser", "LRU cache", "task queue", "directory walker"];
type Mode = "before" | "idle" | "active" | "after";

async function burst(model: string, index: number) {
  const calls = [];
  for (let i = 0; i < 3; i++) {
    if (i) await wait(250);
    const start = performance.now();
    const { ms } = await decide(model, fixtures[index * 3 + i]!.state);
    calls.push({ start, ms });
  }
  return calls;
}

/** Start the competing requests only after Glimmer sends its first token.
 * Discard every generated chunk. No generated code is stored or executed. */
async function generate(model: string, mode: Mode, index: number) {
  const start = performance.now();
  const response = await send("/api/chat", {
    model: glimmer, stream: true, think: false,
    messages: [{ role: "user", content: `Write a TypeScript ${tasks[index]} with full tests. Return code only.` }],
    options: { num_ctx: 4096, num_predict: 96, temperature: 0, seed: 42 },
  });
  const input = Readable.from(response.body! as unknown as AsyncIterable<Uint8Array>);
  let first: number | undefined;
  let calls: ReturnType<typeof burst> | undefined;
  for await (const line of createInterface({ input })) {
    const chunk = JSON.parse(line);
    if (chunk.error) throw new Error(chunk.error);
    if (!first && (chunk.message?.content || chunk.message?.thinking)) {
      first = performance.now();
      if (mode === "active") calls = burst(model, index);
    }
    if (!chunk.done) continue;
    const end = performance.now();
    if (!first || !chunk.eval_count || !chunk.eval_duration) throw new Error("Missing Glimmer stream metrics");
    const responses = await calls ?? [];
    const cycleMs = Math.max(end, ...responses.map(c => c.start + c.ms)) - start;
    const decisions = responses.map(call => ({
      ms: call.ms, startedDuring: call.start < end, finishedDuring: call.start + call.ms <= end,
    }));
    return {
      mode, index, count: chunk.eval_count as number, cached: chunk.prompt_eval_cached_count ?? 0,
      rate: chunk.eval_count * 1e9 / chunk.eval_duration, ttft: first - start, wall: end - start, cycleMs, decisions,
    };
  }
  throw new Error("Incomplete Glimmer stream");
}

async function isLoaded(model: string) {
  const { models }: { models: { name: string }[] } = await request("/api/ps");
  return models.some(m => m.name === model + ":latest");
}

export async function alongside(model: string) {
  const loaded = (await request("/api/ps")).models;
  if (loaded.length) throw new Error("Start alongside measurements with no Ollama models loaded");
  const rows = [];
  try {
    await generate(model, "before", 0); // Exclude model loading and shader compilation.
    const alone = await resident(glimmer);
    for (const index of tasks.keys()) rows.push(await generate(model, "before", index));

    await decide(model, fixtures[0]!.state);
    const judge = await resident(model);
    // Ollama can swap one model out to serve the other. Test concurrent
    // requests anyway, and distinguish queuing from actual stream overlap.
    const checks = [await isLoaded(glimmer)];
    for (const index of tasks.keys()) {
      const order: Mode[] = index % 2 ? ["active", "idle"] : ["idle", "active"];
      for (const mode of order) {
        if (mode === "idle" && !(await isLoaded(model))) {
          await decide(model, fixtures[0]!.state);
        }
        rows.push(await generate(model, mode, index));
        checks.push(await isLoaded(glimmer) && await isLoaded(model));
      }
      console.log(model, "paired prompt", index + 1);
    }
    const together = checks.every(Boolean)
      ? { glimmer: await resident(glimmer), judge: await resident(model) }
      : undefined;
    if (await isLoaded(model)) stop(model);
    for (const index of tasks.keys()) rows.push(await generate(model, "after", index));
    return { model, alone, judge, together, checks, rows };
  } finally {
    for (const name of [model, glimmer]) {
      if (await isLoaded(name)) stop(name);
    }
  }
}

export function stop(model: string) {
  execFileSync("ollama", ["stop", model], { stdio: "ignore" });
}

export function compare({ rows, model, together, checks }: Awaited<ReturnType<typeof alongside>>) {
  const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  const rates = (mode: Mode) => rows.filter(row => row.mode === mode).map(row => row.rate);
  const solo = mean([...rates("before"), ...rates("after")]);
  const active = mean(rates("active"));
  const calls = rows.flatMap(r => r.decisions);
  return {
    model, before: mean(rates("before")), after: mean(rates("after")), solo,
    idle: mean(rates("idle")), active, percentChange: (active / solo - 1) * 100,
    startedDuring: calls.filter(c => c.startedDuring).length,
    finishedDuring: calls.filter(c => c.finishedDuring).length,
    p50: percentile(calls.map(c => c.ms), 0.5), p95: percentile(calls.map(c => c.ms), 0.95),
    coResident: Boolean(together), residencyChecks: checks,
    judgeBytes: together?.judge.size, glimmerBytes: together?.glimmer.size,
    soloWall: mean(rows.filter(r => r.mode === "before" || r.mode === "after").map(r => r.wall)),
    activeCycle: mean(rows.filter(r => r.mode === "active").map(r => r.cycleMs ?? r.wall)),
  };
}
