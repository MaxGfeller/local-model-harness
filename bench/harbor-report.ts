import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

interface Trial {
  task_name: string;
  task_checksum: string;
  agent_info: { name: string; model_info: { name: string; provider: string } };
  agent_result: {
    metadata: {
      maxSteps: number;
      elapsedMs: number;
      commands: number;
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
    return {
      trials: trials.length,
      reward: average(trials, (t) => t.verifier_result.rewards.reward),
      commands: average(trials, (t) => t.agent_result.metadata.commands),
      toolBytes: average(trials, (t) => t.agent_result.metadata.toolResultBytes ?? null),
      input: average(trials, (t) => t.agent_result.metadata.input ?? null),
      uncached: average(trials, (t) => t.agent_result.metadata.uncached),
      output: average(trials, (t) => t.agent_result.metadata.output),
      usd: average(trials, (t) => t.agent_result.metadata.usd),
    };
  }
  const tasks = [...new Set(before.map((t) => t.task_name))].sort();
  const byTask = tasks.map((task) => {
    const matching = (trials: Trial[]) => trials.filter((t) => t.task_name === task);
    const baseline = matching(before),
      candidate = matching(after);
    const reward = (trials: Trial[]) => average(trials, (t) => t.verifier_result.rewards.reward);
    // A failed trial can be arbitrarily fast. Only show successful run times.
    const solvedMs = (trials: Trial[]) => {
      const solved = trials.filter((t) => t.verifier_result.rewards.reward === 1);
      return solved.length ? average(solved, (t) => t.agent_result.metadata.elapsedMs) : null;
    };
    return {
      task,
      before: reward(baseline),
      after: reward(candidate),
      beforeSolvedMs: solvedMs(baseline),
      afterSolvedMs: solvedMs(candidate),
    };
  });
  return { byTask, averages: { before: summarize(before), after: summarize(after) } };
}
