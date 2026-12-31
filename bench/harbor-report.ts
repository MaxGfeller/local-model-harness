import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

export interface Trial {
  trial_name?: string;
  task_name: string;
  task_checksum: string;
  agent_info: { name: string; model_info: { name: string; provider: string } };
  agent_result: {
    metadata: {
      maxSteps: number;
      maxOutputTokens?: number | null;
      elapsedMs: number;
      commands: number;
      calls?: number;
      failedCommands?: number;
      retrievalCommands?: number;
      contextBytes?: number;
      toolCalls?: Record<string, number>;
      toolErrors?: number;
      checks?: number;
      checkStatus?: string;
      reminded?: boolean;
      lengthStops?: number;
      result?: string;
      toolOutput?: string;
      revision?: string;
      reviewed?: boolean;
      // Historical jobs used named profiles instead of a code revision.
      profile?: string;
      toolResultBytes?: number;
      route?: string | null;
      input?: number | null;
      output: number | null;
      uncached: number | null;
      usd: number | null;
    };
  };
  verifier_result: { rewards: { reward: number } };
  reward_valid: boolean;
  exception_info: unknown;
}

async function readJson(path: string) {
  return JSON.parse(await readFile(path, "utf8"));
}

/** Read native Harbor artifacts. Missing trials and infrastructure failures
 * must not silently drop out of the comparison denominator. */
export async function loadJob(directory: string) {
  const job = await readJson(join(directory, "result.json"));
  const trials: Trial[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.includes("__")) continue;
    const result: Trial = await readJson(join(directory, entry.name, "result.json"));
    if (
      !result.reward_valid ||
      result.exception_info ||
      result.agent_info.name !== "local-model-harness" ||
      !result.agent_result?.metadata ||
      !Number.isFinite(result.verifier_result?.rewards?.reward)
    ) {
      throw new Error("Expected a scored harness trial in " + entry.name);
    }
    trials.push(result);
  }
  if (!job.finished_at || !trials.length || trials.length !== job.n_total_trials) {
    throw new Error("Incomplete Harbor job in " + directory);
  }
  return trials;
}

function identity(trial: Trial) {
  const model = trial.agent_info.model_info;
  return JSON.stringify([
    trial.task_name,
    trial.task_checksum,
    model.provider,
    model.name,
    trial.agent_result.metadata.route,
    trial.agent_result.metadata.maxSteps,
  ]);
}

function average(trials: Trial[], get: (t: Trial) => number | null) {
  const values = trials.map(get);
  if (values.some((n) => n == null)) return null;
  return Number((values.reduce<number>((sum, n) => sum + n!, 0) / trials.length).toFixed(6));
}

export function compareJobs(before: Trial[], after: Trial[]) {
  const keys = (trials: Trial[]) => JSON.stringify(trials.map(identity).sort());
  if (!before.length || keys(before) !== keys(after)) {
    throw new Error(
      "Jobs must match on task checksums, repetitions, model, provider, route and step limit.",
    );
  }
  function summarize(trials: Trial[]) {
    // Jobs from before the experiment always used the standard policy.
    const limits = new Set(trials.map((t) => t.agent_result.metadata.maxOutputTokens ??
      (t.agent_info.model_info.provider === "openrouter" ? 4096 : null)));
    if (limits.size !== 1) throw new Error("Mixed output token limits in a single job.");
    const revisions = new Set(trials.map((t) => t.agent_result.metadata.revision ?? t.agent_result.metadata.profile ?? "baseline"));
    if (revisions.size !== 1) throw new Error("Mixed revisions in a single job.");
    const modes = new Set(trials.map((t) => t.agent_result.metadata.toolOutput ?? "standard"));
    if (modes.size !== 1) throw new Error("Mixed tool output policies in a single job.");
    return {
      revision: [...revisions][0],
      policy: [...modes][0],
      maxOutputTokens: [...limits][0],
      trials: trials.length,
      reward: average(trials, (t) => t.verifier_result.rewards.reward),
      calls: average(trials, (t) => t.agent_result.metadata.calls ?? null),
      commands: average(trials, (t) => t.agent_result.metadata.commands),
      lengthStops: average(trials, (t) => t.agent_result.metadata.lengthStops ?? null),
      followUpRate: average(trials, (t) => {
        const { reminded } = t.agent_result.metadata;
        return reminded == null ? null : Number(reminded);
      }),
      toolBytes: average(trials, (t) => t.agent_result.metadata.toolResultBytes ?? null),
      input: average(trials, (t) => t.agent_result.metadata.input ?? null),
      uncached: average(trials, (t) => t.agent_result.metadata.uncached),
      output: average(trials, (t) => t.agent_result.metadata.output),
      usd: average(trials, (t) => t.agent_result.metadata.usd),
    };
  }
  const tasks = [...new Set(before.map((t) => t.task_name))].sort();
  const rows = tasks.map((task) => {
    const matching = (trials: Trial[]) => trials.filter((t) => t.task_name === task);
    const baseline = matching(before),
      candidate = matching(after);
    const base = summarize(baseline);
    const next = summarize(candidate);
    // Show changes per task so one long run cannot hide smaller regressions.
    function delta(key: "commands" | "toolBytes" | "input" | "uncached" | "output") {
      const a = base[key], b = next[key];
      return a == null || b == null ? null : Number((b - a).toFixed(2));
    }
    const change = {
      task,
      commands: delta("commands"),
      toolBytes: delta("toolBytes"),
      input: delta("input"),
      uncached: delta("uncached"),
      output: delta("output"),
    };
    // A failed trial can be arbitrarily fast. Only show successful run times.
    const solvedMs = (trials: Trial[]) => {
      const solved = trials.filter((t) => t.verifier_result.rewards.reward === 1);
      return solved.length ? average(solved, (t) => t.agent_result.metadata.elapsedMs) : null;
    };
    const outcome = {
      task,
      before: base.reward,
      after: next.reward,
      beforeSolvedMs: solvedMs(baseline),
      afterSolvedMs: solvedMs(candidate),
    };
    return { outcome, change };
  });
  return {
    byTask: rows.map((row) => row.outcome),
    changes: rows.map((row) => row.change),
    averages: { before: summarize(before), after: summarize(after) },
  };
}

/** Combine independent batches before comparing revisions. A replay is only
 * a continuation of another trial and cannot be counted as a fresh attempt. */
export function poolRevisions(jobs: Trial[][]): Trial[][] {
  const seen = new Set<string>();
  const groups = new Map<string, Trial[]>();
  for (const job of jobs) {
    for (const trial of job) {
      const { metadata } = trial.agent_result;
      if ("review" in metadata) throw new Error("Use benchmark:review for replay trials.");
      const id = trial.trial_name;
      if (!id || seen.has(id)) throw new Error("Missing or repeated trial ID: " + id);
      seen.add(id);
      const revision = metadata.revision ?? metadata.profile ?? "baseline";
      const group = groups.get(revision) ?? [];
      group.push(trial);
      groups.set(revision, group);
    }
  }
  return [...groups.values()];
}
