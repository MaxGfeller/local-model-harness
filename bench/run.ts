import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { FixtureProfile } from "../src/profile.js";
import { Evidence, sendTurn } from "../src/verification.js";
import type { ToolOutput } from "../src/tool-output.js";
import { createFixtureSession } from "../src/agent.js";
import { createModel, type Provider } from "../src/model.js";
import { measure, totals, type Call } from "./metrics.js";
import type { Files, Task } from "./scenario.js";
import { verify, type Grade } from "./verify.js";

export interface Config {
  provider: Provider;
  profile?: FixtureProfile;
  model: string;
  route?: string;
  timeoutSeconds: number;
  maxSteps?: number;
  maxOutputTokens?: number;
  toolOutput?: ToolOutput;
}

interface Action {
  name: string;
  atMs: number;
  failed?: boolean;
  resultBytes?: number;
}

async function snapshot(root: string) {
  const files: Files = Object.create(null);
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const name = join(entry.parentPath, entry.name).slice(root.length + 1);
    files[name] = await readFile(join(root, name), "utf8");
  }
  return files;
}

export async function runTask(task: Task, config: Config) {
  const root = await mkdtemp(join(tmpdir(), "local-bench-"));
  const calls: Call[] = [];
  const actions: Action[] = [];
  const turns: (Grade & { elapsedMs: number; result: string; calls: number })[] = [];
  const pending = new Map<string, Action>();
  let peakRss = process.memoryUsage.rss();
  const sample = setInterval(() => {
    peakRss = Math.max(peakRss, process.memoryUsage.rss());
  }, 100);
  try {
    for (const [name, source] of Object.entries(task.files)) {
      await mkdir(dirname(join(root, name)), { recursive: true });
      await writeFile(join(root, name), source);
    }
    const model = createModel(config.provider, config.model, {
      route: config.route,
      maxOutputTokens: config.maxOutputTokens ?? 4096,
      metadataExtractor: measure(calls),
    });
    // Approval is automatic only inside this disposable, fixture-only workspace.
    // There is no execution tool and the hidden grader must stay hidden.
    // Retain recovery but skip a review that cannot exercise the saved code.
    const variant = config.profile === "adaptive" ? "split" : config.profile ?? "baseline";
    const session = createFixtureSession(root, model, config.maxSteps, config.toolOutput);
    const start = performance.now();
    const elapsed = () => Math.round(performance.now() - start);
    const signal = AbortSignal.timeout(config.timeoutSeconds * 1000);
    let error: string | undefined;
    let retries = 0;
    let files = task.files;
    for (const turn of task.turns) {
      const before = calls.length;
      const turnStart = elapsed();
      let result = "incomplete";
      try {
        for await (const event of sendTurn(session, turn.prompt, new Evidence(), signal, variant)) {
          switch (event.type) {
            case "retry":
              retries++;
              break;
            case "tool.start": {
              const action = { name: event.toolName, atMs: elapsed() };
              actions.push(action);
              pending.set(event.toolCallId, action);
              break;
            }
            case "tool.done":
            case "tool.error": {
              const action = pending.get(event.toolCallId);
              if (action) {
                const value = event.type === "tool.done" ? event.output : event.error;
                action.failed =
                  event.type === "tool.error" || !!(value as { error?: unknown })?.error;
                action.resultBytes = Buffer.byteLength(JSON.stringify(value) ?? "");
                pending.delete(event.toolCallId);
              }
              break;
            }
            case "error":
              error = event.error.message;
              break;
            case "done":
              result = event.result;
              break;
          }
        }
      } catch (cause) {
        error = String(cause);
      }
      if (signal.aborted || error) break;
      files = await snapshot(root);
      // Do not leak hidden check results into subsequent prompts.
      const grade = await verify(files, turn.checks);
      turns.push({
        ...grade,
        elapsedMs: elapsed() - turnStart,
        result,
        calls: calls.length - before,
      });
    }
    const elapsedMs = elapsed();
    const changed = [...new Set([...Object.keys(files), ...Object.keys(task.files)])].filter(
      (name) => files[name] !== task.files[name],
    );
    const passed =
      turns.length === task.turns.length &&
      turns.every((turn) => !turn.failures.length && turn.result === "complete");
    return {
      task: task.id,
      status: signal.aborted ? "timeout" : error ? "error" : passed ? "pass" : "fail",
      error: error?.slice(0, 240),
      elapsedMs,
      peakRss,
      retries,
      changed,
      turns,
      firstActionMs: actions[0]?.atMs,
      firstChangeMs: actions.find(
        (a) => a.failed === false && ["writeFile", "editFile", "deleteFile"].includes(a.name),
      )?.atMs,
      toolErrors: actions.filter((action) => action.failed).length,
      actions,
      calls,
      ...totals(calls),
    };
  } finally {
    clearInterval(sample);
    await rm(root, { recursive: true, force: true });
  }
}

export type Result = Awaited<ReturnType<typeof runTask>>;
