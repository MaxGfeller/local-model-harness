import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { runHarbor } from "../harbor.js";
import { loadJob } from "../harbor-report.js";
import { csv } from "./export.js";
import { reviewRows, summary } from "./review-report.js";
import { policies, rescuePolicies } from "./review.js";

const { values } = parseArgs({ options: {
  round: { type: "string", multiple: true },
  policy: { type: "string", multiple: true },
  limit: { type: "string", default: "4096" },
  report: { type: "boolean" },
  summary: { type: "boolean" },
  help: { type: "boolean" },
} });
if (values.help) {
  console.log(`pnpm benchmark:review --round N [--round M ...] [--limit 4096]
  Capture all eight local tasks and regrade each restored workspace.
  Defaults to control, always, weak, route and tuned. OpenRouter calls are paid.
  --policy NAME   Run only named reviews on existing captures (repeatable)
  --policy split|salvage  Compare fixed and Strands recovery after two cutoffs
  --summary       Summarize saved trials by limit and policy without model calls
  --report        Print CSV of paired trials without model calls`);
  process.exit(0);
}

const root = "bench-results/local-study";
const rounds = values.round ?? [];
const selected = values.policy ?? policies;
if (!rounds.length || rounds.some(n => !/^[1-9]\d*$/.test(n))) throw new Error("Use --round N (positive integer).");
if (selected.some(p => ![...policies, ...rescuePolicies].some(known => p === known))) throw new Error("Unknown review policy.");

if (new Set(rounds).size !== rounds.length || new Set(selected).size !== selected.length)
  throw new Error("Each round and policy should appear only once.");
const offline = values.report || values.summary;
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
  if (!offline && !values.policy) await run("base" + round, "capture", values.limit);
  const before = await loadJob(source);
  for (const policy of selected) {
    const name = policy + round;
    if (!offline) await run(name, policy, String(before[0]!.agent_result.metadata.maxOutputTokens));
    records.push(...reviewRows(round, policy, before, await loadJob(join(root, name))));
  }
}
if (values.report) console.log(csv(records));
else console.table(summary(records));
