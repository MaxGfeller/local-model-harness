import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { AISDKError } from "ai";
import { defaultProfile, fixtureProfile, profiles } from "../src/profile.js";
import { toolOutput } from "../src/tool-output.js";
import { stepLimit } from "../src/agent.js";
import { defaultModel, outputLimit, parseProvider } from "../src/model.js";
import { codingIds } from "./coding.js";
import { repositoryIds } from "./repos/export.js";
import { datasets, runHarbor } from "./harbor.js";
import { marathon } from "./marathon.js";
import { projects } from "./projects/index.js";
import { compare, completedPrefix, summary, type Report } from "./report.js";
import { runTask } from "./run.js";
import { tasksFor } from "./scenario.js";

function positive(value: string) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > 86400)
    throw new Error("Expected an integer between 1 and 86400.");
  return n;
}

async function main() {
  const { values } = parseArgs({
    options: {
      provider: { type: "string", default: "openrouter" },
      model: { type: "string" },
      route: { type: "string" },
      suite: { type: "string" },
      cohort: { type: "string" },
      workers: { type: "string" },
      task: { type: "string", multiple: true },
      repeat: { type: "string", default: "1" },
      "max-output-tokens": { type: "string" },
      "max-steps": { type: "string" },
      profile: { type: "string" },
      "tool-output": { type: "string" },
      timeout: { type: "string" },
      oracle: { type: "boolean" },
      resume: { type: "string" },
      compare: { type: "string" },
      list: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help)
    return console.log(`pnpm benchmark [--suite NAME] [--task NAME ...]
  --suite coding            All twenty local Harbor tasks, including upstream changes
  --suite projects          Six single-request Harbor tasks (default)
  --suite full|quick|long|marathon   Original file-only benchmarks
  --suite terminal          Local Docker tasks using Harbor
  --suite repos             Pinned upstream changes with real regression tests
  --cohort development|holdout  Restrict --suite repos to four tasks
  --workers N               Concurrent Harbor trials (default 1)
  --suite hard              Four longer, multi-file Harbor projects
  --suite terminal-bench    Terminal-Bench 2.0 via Harbor
  --suite swebench|aider    SWE-bench Verified or Aider Polyglot via Harbor
  --suite swebench-pro|swebench-multilingual   Additional Harbor repository tasks
  --oracle                  Run Harbor reference solutions without a model
  --list                    List local tasks or print a registry dataset ID offline
  --provider openrouter|ollama  Defaults to OpenRouter (paid)
  --route SLUG              Pin OpenRouter endpoint (default inworld)
  --model NAME              Override Muse Glimmer 1.5
  --profile ${profiles.join("|")}    Harbor (default ${defaultProfile})
                            File-only: baseline (default), split, adaptive
  --tool-output standard|compact   Set tool result size policy
  --max-output-tokens N      OpenRouter response limit (default 4096)
  --max-steps N             Per turn, default 500
  --timeout SECONDS         File-only task timeout, default 600
  --repeat N                Repeat the selected suite
  --resume REPORT.json      Continue a file-only run with the same flags
  --compare REPORT.json     Compare against a file-only run
Use pnpm benchmark:compare BEFORE_DIR AFTER_DIR for Harbor jobs.`);
  // Existing project/stage selections and JSON reports belong to the file-only suite.
  const legacy = values.task?.some((id) => id.includes("/")) || values.resume || values.compare;
  const suite = values.suite ?? (legacy ? "full" : "projects");
  const dataset = datasets.get(suite);
  if (values.cohort !== undefined && suite !== "repos") throw new Error("--cohort requires --suite repos.");
  if (values.workers !== undefined) {
    if (!dataset) throw new Error("--workers requires a Harbor suite.");
    positive(values.workers);
  }
  if (dataset === "coding") values.task = await codingIds(values.task);
  if (dataset === "repos") values.task = await repositoryIds(values.cohort, values.task);
  if (dataset) {
    if (values.list) {
      if (dataset === "repos" || dataset === "coding") return console.log(values.task!.join("\n"));
      if (dataset === "projects")
        return console.log([...projects.map((p) => p.name), "warehouse"].join("\n"));
      if (dataset === "bench/tasks" || dataset === "bench/hard") return console.log((await readdir(dataset)).join("\n"));
      return console.log(dataset);
    }
    return runHarbor(dataset, values, positive(values.repeat));
  }
  const variant = fixtureProfile(values.profile);
  if (values.oracle) throw new Error("--oracle requires a Harbor suite.");
  const full = projects.flatMap(tasksFor);
  const all = [...full, marathon()];
  const suites = {
    full,
    marathon: [marathon()],
    quick: projects.map((project) => tasksFor(project)[0]!),
    long: full.filter((t) => t.turns.length > 1),
  };
  const tasks =
    values.task?.map((id) => {
      const task = all.find((t) => t.id === id);
      if (!task) throw new Error("Unknown task " + id);
      return task;
    }) ?? suites[suite as keyof typeof suites];
  if (!Array.isArray(tasks) || !tasks.length) throw new Error("Unknown or empty suite.");
  if (values.list)
    return console.table(
      tasks.map((t) => ({
        task: t.id,
        turns: t.turns.length,
        checks: t.turns.at(-1)!.checks.length,
      })),
    );
  const repeat = positive(values.repeat);
  const provider = parseProvider(values.provider);
  if (provider !== "openrouter" && values["max-output-tokens"] !== undefined)
    throw new Error("--max-output-tokens applies to OpenRouter only.");
  const limit = provider === "openrouter" ? outputLimit(values["max-output-tokens"]) : undefined;
  const config = {
    provider,
    // Older fixture reports always used 4096. Preserve their fingerprint
    // while distinguishing every experiment with a custom generation budget.
    ...(limit && limit !== 4096 && { maxOutputTokens: limit }),
    model: values.model ?? defaultModel(provider),
    route:
      provider === "openrouter"
        ? (values.route ?? (values.model ? undefined : "inworld"))
        : undefined,
    maxSteps: stepLimit(values["max-steps"]),
    timeoutSeconds: positive(values.timeout ?? "600"),
  };
  // Output policy is the experimental variable. Match tasks across policies,
  // but never mix policies within a resumed run.
  const mode = toolOutput(values["tool-output"]);
  const fingerprint = createHash("sha256")
    .update(JSON.stringify({ tasks, config, repeat, grader: 1 }))
    .digest("hex");
  const ids = Array.from({ length: tasks.length * repeat }, (_, i) => tasks[i % tasks.length]!.id);
  async function load(path: string): Promise<Report> {
    return JSON.parse(await readFile(path, "utf8"));
  }
  const previous = values.compare ? await load(values.compare) : undefined;
  if (previous && completedPrefix(previous, fingerprint, ids).length !== ids.length) {
    throw new Error("Incomplete baseline. Resume it before comparing.");
  }
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
  const revision = git("rev-parse", "HEAD") + (git("status", "--porcelain") ? "-dirty" : "");
  const report: Report = {
    config: { ...config, toolOutput: mode, profile: variant },
    fingerprint,
    revision,
    planned: ids.length,
    results: [],
  };
  if (values.resume) {
    const partial = await load(values.resume);
    if ((partial.config.profile ?? "baseline") !== variant)
      throw new Error("Resume requires the same file profile.");
    if ((partial.config.toolOutput ?? "standard") !== mode)
      throw new Error("Resume requires the same tool output policy.");
    report.results = completedPrefix(partial, fingerprint, ids);
    if (report.results.length === ids.length) throw new Error("This run already finished.");
    if (
      !/^[a-f0-9]{40}$/.test(partial.revision) ||
      git("diff", "--name-only", partial.revision, "--", "src", "pnpm-lock.yaml") ||
      git("ls-files", "--others", "--exclude-standard", "--", "src")
    ) {
      throw new Error("Resume requires an unchanged harness and a clean original revision.");
    }
    report.resumedFrom = values.resume;
    if (report.results.some((row) => row.status !== "pass")) process.exitCode = 1;
    console.log("Reusing " + report.results.length + " completed tasks.");
  }
  await mkdir("bench-results", { recursive: true });
  // Parallel suites can start in the same millisecond. Keep both the final
  // report and its atomic temporary file private to this process.
  const path = "bench-results/" + new Date().toISOString().replaceAll(":", "-") + "-" + process.pid + ".json";
  console.log(
    `${provider} / ${config.model} / ${config.route ?? "default route"} · ${report.planned} tasks · ${path}`,
  );
  for (let i = report.results.length; i < report.planned; i++) {
    const task = tasks[i % tasks.length]!;
    const row = await runTask(task, report.config);
    report.results.push(row);
    const stats = summary(report.results);
    await writeFile(path + ".tmp", JSON.stringify({ ...report, summary: stats }, null, 2));
    await rename(path + ".tmp", path);
    const failures = row.turns.flatMap((t) => t.failures).join(", ");
    console.log(
      `[${i + 1}/${report.planned}] ${row.status.padEnd(7)} ${task.id.padEnd(24)} ${(row.elapsedMs / 1000).toFixed(1)}s · ${row.calls.length} calls · ${row.output ?? "?"} out · ${row.toolErrors} tool errors  ${row.error ?? failures}`,
    );
    // Avoid repeatedly billing a broken route. The partial trace is retained.
    if (row.status === "error") {
      process.exitCode = 2;
      break;
    }
    if (row.status !== "pass") process.exitCode = 1;
  }
  const current = summary(report.results);
  const baseline = previous && summary(previous.results);
  const metrics = Object.keys(current) as (keyof typeof current)[];
  console.table(
    Object.fromEntries(
      metrics.map((key) => [
        key,
        { ...(baseline && { baseline: baseline[key] }), current: current[key] },
      ]),
    ),
  );
  if (previous) console.log(compare(previous, report));
}

// The SDK also logs full request objects on errors. Print the short report instead.
const log = console.error;
console.error = (...args) => {
  if (!AISDKError.isInstance(args[0])) log(...args);
};
main().catch((error) => {
  log(error.message);
  process.exitCode = 2;
});
