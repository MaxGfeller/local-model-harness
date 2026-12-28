import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { model, maxCalls } from "./arena/gateway.js";
import { installImage } from "./arena/image.js";
import { launch } from "./arena/launch.js";
import { revision } from "./arena/tasks.js";
import { deadlines, graded, plan, readTrial, seconds, summarizeBudgets } from "./budget.js";

const { values } = parseArgs({ options: {
  task: { type: "string", multiple: true }, repeat: { type: "string" },
  jobs: { type: "string", default: "2" }, run: { type: "string" },
  report: { type: "boolean" }, list: { type: "boolean" }, help: { type: "boolean" },
}});
if (values.help) {
  console.log(`pnpm benchmark:budgets [--task NAME ...] [--repeat N] [--jobs N] [--run NAME]
  Uses paid OpenRouter inference. Defaults to four tasks, four budgets, one round and two workers.
  --list                 List available tasks offline
  --report --run NAME    Rebuild a local report without inference
  --jobs N               Run 1–4 trials concurrently
  --repeat N             Repeat the entire comparison 1–20 times`);
  process.exit(0);
}
if (values.list) {
  console.log(Object.keys(deadlines).join("\n"));
  process.exit(0);
}
if (values.report && (!values.run || values.task || values.repeat))
  throw new Error("Use --report --run NAME to read the saved plan.");
const name = values.run ?? new Date().toISOString().replace(/[:.]/g, "-");
if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw new Error("Invalid run name.");
const dir = join("bench-results/budgets", name);
const file = join(dir, "plan.json");
const jobs = Number(values.jobs);
if (!Number.isInteger(jobs) || jobs < 1 || jobs > 4) throw new Error("Use 1–4 workers.");
const config = values.report ? JSON.parse(readFileSync(file, "utf8")) : {
  tasks: values.task ?? Object.keys(deadlines), repeat: Number(values.repeat ?? 1),
  jobs, seconds, maxCalls, model, route: "inworld", revision,
  commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
};
const trials = plan(config.tasks, config.repeat);
console.log(dir, trials.length, "planned");

if (!values.report) {
  mkdirSync(dir, { recursive: true });
  // Never spend twice on an existing run or overwrite its measurements.
  writeFileSync(file, JSON.stringify(config, null, 2), { flag: "wx" });
  const releases = [];
  try {
    for (const task of new Set(trials.map(t => t.task))) releases.push(await installImage(task));
    const queue = trials.slice();
    async function worker() {
      while (queue.length) {
        const trial = queue.shift()!;
        const { task, job, budget } = trial;
        console.log("Start", job);
        await launch("local", task, dir, job, budget === "elastic" ? "elastic" : "careful", {
          budget, agentTimeMultiplier: seconds / deadlines[task],
        });
        const row = readTrial(dir, trial);
        console.log("Finish", job, row?.reason ?? "missing", row?.output, row?.loopKinds);
        if (!row || !row.calls || (row.score == null && row.requestErrors && !row.output)) {
          queue.length = 0;
          throw new Error("Check setup or inference for " + job + " before continuing.");
        }
      }
    }
    const results = await Promise.allSettled(Array.from({ length: jobs }, worker));
    for (const result of results) if (result.status === "rejected") throw result.reason;
  } finally {
    for (const release of releases) release();
  }
}

const rows = trials.flatMap(t => readTrial(dir, t) ?? []);
const summary = summarizeBudgets(rows);
console.table(summary.map(({ measured, output, reasoning, uncached, elapsedMs, usd, ...score }) => score));
console.table(summary.map(({ budget, measured, output, reasoning, uncached, elapsedMs, usd }) =>
  ({ budget, measured, output, reasoning, uncached, elapsedMs, usd })));
const unverified = rows.filter(r => r.score != null && !r.tests);
if (unverified.length) console.warn("Excluded rewards without test counts", unverified.map(r => r.job));
const missing = trials.length - rows.filter(graded).length;
console.log(rows.length, "finished,", missing, "missing grades, finished trials known USD",
  rows.reduce((n, r) => n + r.knownUsd, 0).toFixed(5));
if (missing) process.exitCode = 1;
writeFileSync(join(dir, "report.json"), JSON.stringify({ config, summary, rows }, null, 2));
