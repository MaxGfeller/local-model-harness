import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { totals } from "../metrics.js";
import type { MeteredCall } from "./gateway.js";
import { revision, type Task } from "./tasks.js";
import type { Arm } from "./launch.js";

export function readCalls(dir: string, job: string): MeteredCall[] {
  const path = join(dir, job + ".jsonl");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
}

export function outcome(dir: string, job: string, arm: Arm, task: Task) {
  const folder = join(dir, job);
  if (!existsSync(join(folder, "result.json"))) return;
  const entries = readdirSync(folder).filter(entry => entry.startsWith(task + "__"));
  if (entries.length !== 1) return;
  const trial = entries[0]!;
  const file = join(folder, trial, "result.json");
  if (!existsSync(file)) return;
  const result = JSON.parse(readFileSync(file, "utf8"));
  if (result.task_id.git_commit_id !== revision || result.task_name !== task) {
    throw new Error("Unexpected Terminal-Bench revision or task in " + job);
  }
  const calls = readCalls(dir, job);
  if (calls.some(c => c.provider && c.provider.toLowerCase() !== "inworld")) {
    throw new Error("Unexpected inference route in " + job);
  }
  const reward = result.verifier_result?.rewards?.reward;
  const execution = result.agent_execution;
  const error: string | undefined = result.exception_info?.exception_type;
  const contacted = calls.some(c => c.provider === "Inworld" && c.output != null);
  const valid = contacted && result.reward_valid && (reward === 0 || reward === 1);
  // Infrastructure failures have no score. Keep timeouts and agent errors
  // after inference in the denominator even if the agent never finishes.
  const agentFailure = contacted && !!error &&
    /AgentTimeout|AgentExecution|NonZeroAgentExitCode|AgentOutput|AgentStepLimit/.test(error);
  const scored = valid || agentFailure;
  // A valid reward can arrive even when a process exits abnormally after
  // saving its solution. Keep that error as a separate diagnostic.
  const reason = !scored ? "infrastructure" :
    valid && reward === 1 ? "pass" :
    error === "AgentTimeoutError" ? "timeout" :
    agentFailure ? "agent-error" : "verifier";
  const elapsedMs = execution?.finished_at
    ? Date.parse(execution.finished_at) - Date.parse(execution.started_at)
    : null;
  return {
    task, arm, job, trial, checksum: result.task_checksum, reason, error: error ?? "",
    score: scored ? Number(valid && reward === 1) : null,
    calls: calls.length,
    lengthStops: calls.filter(call => call.finishReason === "length").length,
    requestErrors: calls.filter(c => c.failed || c.status !== 200).length,
    ...totals(calls), elapsedMs,
  };
}

export type Outcome = NonNullable<ReturnType<typeof outcome>>;

export function summarize(rows: Outcome[], arms: Arm[]) {
  const byTask = new Map<string, Map<Arm, Outcome>>();
  for (const row of rows) {
    if (row.score == null) continue;
    const group = byTask.get(row.task) ?? new Map<Arm, Outcome>();
    if (group.has(row.arm)) throw new Error("Duplicate score for " + row.job);
    if ([...group.values()].some(t => t.checksum !== row.checksum))
      throw new Error("Task version mismatch for " + row.task);
    group.set(row.arm, row);
    byTask.set(row.task, group);
  }
  const matched = [...byTask.values()].filter(group => arms.every(arm => group.has(arm)));
  // Keep all valid rewards. For efficiency, compare the intersection where
  // every participant has all four counters, even after a failed request.
  const measured = matched.filter(group => arms.every(arm => {
    const row = group.get(arm)!;
    return row.output != null && row.uncached != null && row.elapsedMs != null && row.usd != null;
  }));
  return arms.map(arm => {
    const trials = matched.map(group => group.get(arm)!);
    const complete = measured.map(group => group.get(arm)!);
    function sum(key: "output" | "uncached" | "elapsedMs" | "usd") {
      if (!complete.length) return null;
      return Number(complete.reduce((n, row) => n + row[key]!, 0).toFixed(6));
    }
    // Use the same all-agent sample for head-to-head counts. An agent can
    // tie our total while solving a different set of problems.
    const vsLocal = arm !== "local" && arms.includes("local") ? {
      beatLocal: matched.filter(group => group.get(arm)?.score === 1 && group.get("local")?.score === 0).length,
      lostToLocal: matched.filter(group => group.get(arm)?.score === 0 && group.get("local")?.score === 1).length,
    } : {};
    return {
      arm, solved: trials.filter(row => row.score === 1).length, matched: trials.length,
      measured: complete.length, generated: sum("output"), uncached: sum("uncached"), elapsedMs: sum("elapsedMs"), usd: sum("usd"),
      ...vsLocal,
      incomplete: rows.filter(row => row.arm === arm && row.score == null).length,
    };
  });
}
