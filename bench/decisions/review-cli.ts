import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { runHarbor } from "../harbor.js";
import { compareJobs, loadJob, type Trial } from "../harbor-report.js";
import { csv } from "./export.js";
import { policies, type Review } from "./review.js";

const { values } = parseArgs({ options: {
  round: { type: "string", multiple: true },
  policy: { type: "string", multiple: true },
  limit: { type: "string", default: "4096" },
  report: { type: "boolean" },
  help: { type: "boolean" },
} });
if (values.help) {
  console.log(`pnpm benchmark:review --round N [--round M ...] [--limit 4096]
  Capture all eight local tasks and regrade each restored workspace.
  Defaults to control, always, weak, route and tuned. OpenRouter calls are paid.
  --policy NAME   Run only named reviews on existing captures (repeatable)
  --report        Print CSV of paired trials without model calls`);
  process.exit(0);
}

const root = "bench-results/local-study";
const rounds = values.round ?? [];
const selected = values.policy ?? policies;
if (!rounds.length || rounds.some(n => !/^[1-9]\d*$/.test(n))) throw new Error("Use --round N (positive integer).");
if (selected.some(p => !policies.some(known => p === known))) throw new Error("Unknown review policy.");

function rows(round: string, policy: string, before: Trial[], after: Trial[]) {
  compareJobs(before, after);
  if (new Set(before.map(t => t.task_name)).size !== 8 || before.length !== 8)
    throw new Error("Expected eight unique tasks.");
  return before.map(b => {
    const a = after.find(t => t.task_name === b.task_name)!;
    const source = b.agent_result.metadata;
    const delta = a.agent_result.metadata as typeof source & { review: Review };
    const review = delta.review;
    if (source.maxOutputTokens !== delta.maxOutputTokens || review?.policy !== policy)
      throw new Error("Mismatched policy or token limits.");
    const start = b.verifier_result.rewards.reward;
    const end = a.verifier_result.rewards.reward;
    if (!review.reminder && (delta.calls || start !== end))
      throw new Error("Unchanged workspace did not reproduce " + a.trial_name);
    // Skip means no billable inference. Missing usage on a real call is unknown.
    return {
      round, task: b.task_name, checksum: b.task_checksum, limit: source.maxOutputTokens,
      base: b.trial_name, initial: start, output: source.output, uncached: source.uncached,
      usd: source.usd, ms: source.elapsedMs, stops: source.lengthStops,
      policy, trial: a.trial_name, choice: review.choice, probability: review.probabilities?.[review.choice!], reviewScore: review.probabilities?.review,
      judgeMs: review.judgeMs, judgeTokens: review.judgeTokens,
      reviewed: Number(!!review.reminder), final: end,
      extraOutput: delta.calls ? delta.output : 0, extraUncached: delta.calls ? delta.uncached : 0,
      extraUsd: delta.calls ? delta.usd : 0, extraMs: delta.elapsedMs,
    };
  });
}

const records = [];
for (const round of rounds) {
  const source = join(root, "base" + round);
  async function run(name: string, policy: string, limit: string) {
    if (existsSync(join(root, name))) throw new Error("Job already exists: " + name);
    await runHarbor("projects", {
      provider: "openrouter", route: "inworld", profile: "recover", "tool-output": "standard",
      "max-output-tokens": limit, "max-steps": "500",
    }, 1, { root, name, policy, source: policy === "capture" ? undefined : source });
    if (process.exitCode) throw new Error("Harbor failed: " + name);
  }
  if (!values.report && !values.policy) await run("base" + round, "capture", values.limit);
  const before = await loadJob(source);
  for (const policy of selected) {
    const name = policy + round;
    if (!values.report) await run(name, policy, String(before[0]!.agent_result.metadata.maxOutputTokens));
    records.push(...rows(round, policy, before, await loadJob(join(root, name))));
  }
}
if (values.report) console.log(csv(records));
else console.table(records.map(({ round, task, policy, initial, final, extraUsd }) =>
  ({ round, task, policy, initial, final, extraUsd })));
