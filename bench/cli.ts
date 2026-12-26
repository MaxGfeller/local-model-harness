import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { AISDKError } from "ai";
import { defaultModel, parseProvider } from "../src/model.js";
import { projects } from "./projects/index.js";
import { compare, summary, type Report } from "./report.js";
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
      suite: { type: "string", default: "full" },
      task: { type: "string", multiple: true },
      repeat: { type: "string", default: "1" },
      timeout: { type: "string", default: "600" },
      compare: { type: "string" },
      list: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help)
    return console.log(`pnpm benchmark [--suite full|quick|long] [--task project/name ...]
  --list                    List tasks offline
  --provider openrouter|ollama  Defaults to OpenRouter (paid)
  --route SLUG              Pin OpenRouter endpoint (default inworld)
  --model NAME              Override Muse Glimmer 1.5
  --timeout SECONDS         Per task, default 600
  --repeat N                Repeat the selected suite
  --compare REPORT.json     Compare against a matching previous run`);
  const all = projects.flatMap(tasksFor);
  if (values.list)
    return console.table(
      all.map((t) => ({
        task: t.id,
        turns: t.turns.length,
        checks: t.turns.at(-1)!.checks.length,
      })),
    );
  const suites = {
    full: all,
    quick: projects.map((project) => tasksFor(project)[0]!),
    long: all.filter((t) => t.turns.length > 1),
  };
  const tasks =
    values.task?.map((id) => {
      const task = all.find((t) => t.id === id);
      if (!task) throw new Error("Unknown task " + id);
      return task;
    }) ?? suites[values.suite as keyof typeof suites];
  if (!Array.isArray(tasks) || !tasks.length) throw new Error("Unknown or empty suite.");
  const repeat = positive(values.repeat);
  const provider = parseProvider(values.provider);
  const config = {
    provider,
    model: values.model ?? defaultModel(provider),
    route:
      provider === "openrouter"
        ? (values.route ?? (values.model ? undefined : "inworld"))
        : undefined,
    timeoutSeconds: positive(values.timeout),
  };
  const fingerprint = createHash("sha256")
    .update(JSON.stringify({ tasks, config, repeat, grader: 1 }))
    .digest("hex");
  const previous: Report | undefined =
    values.compare && values.compare.length
      ? JSON.parse(await readFile(values.compare, "utf8"))
      : undefined;
  if (previous && previous.fingerprint !== fingerprint)
    throw new Error("Baseline settings or fixtures differ.");
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
  const revision = git("rev-parse", "HEAD") + (git("status", "--porcelain") ? "-dirty" : "");
  const report: Report = {
    config,
    fingerprint,
    revision,
    planned: tasks.length * repeat,
    results: [],
  };
  await mkdir("bench-results", { recursive: true });
  const path = "bench-results/" + new Date().toISOString().replaceAll(":", "-") + ".json";
  console.log(
    `${provider} / ${config.model} / ${config.route ?? "default route"} · ${report.planned} tasks · ${path}`,
  );
  for (let i = 0; i < report.planned; i++) {
    const task = tasks[i % tasks.length]!;
    const row = await runTask(task, config);
    report.results.push(row);
    const stats = summary(report.results);
    await writeFile(path, JSON.stringify({ ...report, summary: stats }, null, 2));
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
