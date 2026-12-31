import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { runHarbor } from "../harbor.js";
import { loadJob } from "../harbor-report.js";
import { csv } from "./export.js";
import { reviewRows, summary } from "./review-report.js";
import { auditPolicies, loadSnapshot, planReview, policies, rescuePolicies } from "./review.js";

const { values } = parseArgs({ options: {
  suite: { type: "string", default: "local" },
  "capture-only": { type: "boolean" },
  shadow: { type: "boolean" },
  round: { type: "string", multiple: true },
  policy: { type: "string", multiple: true },
  limit: { type: "string", default: "4096" },
  report: { type: "boolean" },
  summary: { type: "boolean" },
  help: { type: "boolean" },
} });
if (values.help) {
  console.log(`pnpm benchmark:review --round N [--round M ...] [--limit 4096]
  Capture original attempts and regrade each restored workspace.
  --suite local|hard  Original eight tasks or four longer projects
  --shadow        Ask local Strands about existing captures without executing any review
  --capture-only  Save initial solutions for later --policy runs
  Defaults to control, always, weak, route and tuned. OpenRouter calls are paid.
  --policy NAME   Run only named reviews on existing captures (repeatable)
  --policy audit|independent  Review with the same checklist, with or without prior messages
  --policy adaptive|paired  Challenge one assumption or check both implementation and caller risks
  --policy compact     Repeat adaptive with shortened older successful Bash output
  --policy interactions  Add interacting rules and direct test exit checks to the audit
  --policy split|salvage  Compare fixed and Strands recovery after two cutoffs
  --summary       Summarize saved trials by limit and policy without model calls
  --report        Print CSV of paired trials without model calls`);
  process.exit(0);
}

if (!["local", "hard"].includes(values.suite)) throw new Error("Use --suite local or hard.");
const hard = values.suite === "hard";
const root = "bench-results/" + values.suite + "-study";
const rounds = values.round ?? [];
const selected = values.policy ?? policies;
if (!rounds.length || rounds.some(n => !/^[1-9]\d*$/.test(n))) throw new Error("Use --round N (positive integer).");
if (selected.some(p => ![...policies, ...rescuePolicies, ...auditPolicies].some(known => p === known))) throw new Error("Unknown review policy.");

if (new Set(rounds).size !== rounds.length || new Set(selected).size !== selected.length)
  throw new Error("Each round and policy should appear only once.");
const offline = values.report || values.summary;
if (values["capture-only"] && (offline || values.policy))
  throw new Error("--capture-only requires a new round without --policy or report flags.");
// Use only the pre-grading message snapshots. Export identifiers and
// measurements for an offline join with the actual paired review outcomes.
if (values.shadow) {
  if (offline || values.policy || values["capture-only"])
    throw new Error("--shadow reads existing captures and cannot run other policies or reports.");
  const decisions = [];
  for (const round of rounds) {
    const source = join(root, "base" + round);
    const ids = readdirSync(source).filter(name => /^[a-z0-9-]+__[a-zA-Z0-9_-]+$/.test(name)).sort();
    if (ids.length !== (hard ? 4 : 8)) throw new Error("Incomplete capture: " + source);
    for (const trial of ids) {
      const snapshot = loadSnapshot(join(source, trial, "agent/session.json"));
      const result = await planReview("weak", snapshot, 500 - snapshot.steps);
      decisions.push({
        round, trial, choice: result.choice ?? "skipped", reviewProbability: result.probabilities?.review,
        ms: result.judgeMs, tokens: result.judgeTokens,
      });
    }
  }
  console.log(csv(decisions));
  process.exit(0);
}

const records = [];
for (const round of rounds) {
  const source = join(root, "base" + round);
  async function run(name: string, policy: string, limit: string) {
    if (existsSync(join(root, name))) throw new Error("Job already exists: " + name);
    await runHarbor(hard ? "bench/hard" : "projects", {
      provider: "openrouter", route: "inworld", profile: "recover", "tool-output": "standard",
      "max-output-tokens": limit, "max-steps": "500",
    }, 1, { root, name, policy, source: policy === "capture" ? undefined : source });
    if (process.exitCode) throw new Error("Harbor failed: " + name);
  }
  if (!offline && !values.policy) await run("base" + round, "capture", values.limit);
  const before = await loadJob(source);
  if (values["capture-only"]) {
    console.log(source, before.length, "original solutions saved");
    continue;
  }
  for (const policy of selected) {
    const name = policy + round;
    if (!offline) await run(name, policy, String(before[0]!.agent_result.metadata.maxOutputTokens));
    records.push(...reviewRows(round, policy, before, await loadJob(join(root, name)), hard ? 4 : 8));
  }
}
if (values.report) console.log(csv(records));
else if (records.length) console.table(summary(records));
