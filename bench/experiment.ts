import { basename } from "node:path";
import { parseArgs } from "node:util";
import { compareJobs, loadJob, poolRevisions, type Trial } from "./harbor-report.js";

// Only export a fixed set of counters. Harbor's full trial results can include
// absolute host paths, private command output and third-party logs.
function row(job: string, trial: Trial) {
  const model = trial.agent_info.model_info;
  const m = trial.agent_result.metadata;
  return {
    job, trial: trial.trial_name, task: trial.task_name, checksum: trial.task_checksum,
    revision: m.revision ?? m.profile ?? "baseline", policy: m.toolOutput ?? "standard",
    provider: model.provider, model: model.name, route: m.route,
    steps: m.maxSteps, maxOutput: m.maxOutputTokens ?? (model.provider === "openrouter" ? 4096 : null),
    reward: trial.verifier_result.rewards.reward, result: m.result, calls: m.calls,
    commands: m.commands, failedCommands: m.failedCommands,
    retrievalCommands: m.retrievalCommands, contextBytes: m.contextBytes,
    toolErrors: m.toolErrors, toolBytes: m.toolResultBytes,
    reads: m.toolCalls?.readFile, lists: m.toolCalls?.listFiles, searches: m.toolCalls?.search,
    edits: m.toolCalls?.editFile, writes: m.toolCalls?.writeFile,
    bash: m.toolCalls?.bash, checks: m.checks, checkStatus: m.checkStatus, reviewed: m.reviewed, reminded: m.reminded,
    lengthStops: m.lengthStops, input: m.input, uncached: m.uncached,
    output: m.output, usd: m.usd, elapsedMs: m.elapsedMs,
  };
}

function csvField(value: unknown) {
  if (value == null) return "";
  const text = String(value);
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { csv: { type: "boolean" }, pool: { type: "boolean" } },
  });
  const batches = await Promise.all(positionals.map(loadJob));
  const [control, ...others] = values.pool ? poolRevisions(batches) : batches;
  if (!control || !others.length)
    throw new Error("Usage: pnpm benchmark:report [--csv] [--pool] CONTROL_DIR CANDIDATE_DIR ...");

  // Validate every comparison before printing even the first row.
  const jobs = [control, ...others];
  const summaries = jobs.map((job) => compareJobs(control, job).averages.after);
  if (!values.csv) {
    console.table(summaries);
    return;
  }

  // Keep original job names in the CSV even when comparing pooled data.
  const rows = batches.flatMap((job, index) =>
    job.map((trial) => row(basename(positionals[index]!), trial)),
  );
  const lines = [Object.keys(rows[0]!).join(",")];
  for (const record of rows) lines.push(Object.values(record).map(csvField).join(","));
  console.log(lines.join("\n"));
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 2;
});
