import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { cap, maxCalls, model } from "../arena/gateway.js";
import { installImage } from "../arena/image.js";
import { launch } from "../arena/launch.js";
import { revision } from "../arena/tasks.js";
import { csv } from "./export.js";
import { decide, resident } from "./ollama.js";
import { analyze, deadlines, plan, readTrial, seconds, thresholds } from "./study.js";

const { values } = parseArgs({ options: {
  task: { type: "string", multiple: true }, repeat: { type: "string" },
  jobs: { type: "string", default: "3" }, run: { type: "string" },
  report: { type: "boolean" }, list: { type: "boolean" },
}});
if (values.list) {
  console.log(Object.keys(deadlines).join("\n"));
  process.exit(0);
}
if (values.report && (!values.run || values.task || values.repeat))
  throw new Error("Use --report --run NAME to read the saved plan.");
const name = values.run ?? new Date().toISOString().replace(/[:.]/g, "-");
if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw new Error("Invalid run name.");
const dir = join("bench-results/strands", name);
const file = join(dir, "plan.json");
const jobs = Number(values.jobs);
if (!Number.isInteger(jobs) || jobs < 1 || jobs > 6) throw new Error("Use 1–6 workers.");
const config = values.report ? JSON.parse(readFileSync(file, "utf8")) : {
  tasks: values.task ?? Object.keys(deadlines), repeat: Number(values.repeat ?? 1),
  jobs, seconds, maxCalls, cap, model, route: "inworld", revision, thresholds, profile: "recover",
  commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
};
const trials = plan(config.tasks, config.repeat);
console.log(dir, trials.length, "planned");

if (!values.report) {
  mkdirSync(dir, { recursive: true });
  await decide("strands-decider", "Starting a new coding task.");
  config.judge = (await resident("strands-decider")).digest;
  writeFileSync(file, JSON.stringify(config, null, 2), { flag: "wx" });
  const releases = [];
  try {
    for (const task of new Set(trials.map(t => t.task))) releases.push(await installImage(task));
    const queue = trials.slice();
    async function worker() {
      while (queue.length) {
        const trial = queue.shift()!;
        const { task, job, arm } = trial;
        console.log(new Date().toISOString(), "Start", job);
        await launch("local", task, dir, job, "recover", {
          budget: "fixed", strands: thresholds[arm], agentTimeMultiplier: seconds / deadlines[task],
        });
        const row = readTrial(dir, trial);
        console.log(new Date().toISOString(), "Finish", job, row?.reason, row?.tests,
          "tests, reminder on call", row?.deliveredCall, "judge errors", row?.judgeErrors);
        if (!row || !row.calls || (row.requestErrors && !row.output && row.score == null)) {
          queue.length = 0;
          throw new Error("Check infrastructure for " + job);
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
const report = analyze(rows);
console.table(report.summary);
console.log("Finished", rows.length, "known USD", rows.reduce((n, r) => n + r.knownUsd, 0).toFixed(5));
writeFileSync(join(dir, "report.json"), JSON.stringify({ config, ...report }, null, 2));
if (rows.length) writeFileSync(join(dir, "trials.csv"), csv(report.trials) + "\n");
if (report.trials.filter(t => t.included).length < trials.length) process.exitCode = 1;
