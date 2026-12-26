import { totals } from "./metrics.js";
import type { Config, Result } from "./run.js";

export interface Report {
  config: Config;
  fingerprint: string;
  revision: string;
  resumedFrom?: string;
  planned: number;
  results: Result[];
}

function median(numbers: number[]) {
  const sorted = [...numbers].sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return (sorted[mid]! + sorted[sorted.length - 1 - mid]!) / 2;
}

export function summary(rows: Result[]) {
  const passed = rows.filter((row) => row.status === "pass");
  const calls = rows.flatMap((row) => row.calls);
  const turns = rows.flatMap((row) => row.turns);
  return {
    passed: passed.length,
    attempted: rows.length,
    errors: rows.filter((row) => row.status === "error").length,
    timeouts: rows.filter((row) => row.status === "timeout").length,
    failedChecks: turns.reduce((n, turn) => n + turn.failures.length, 0),
    medianVerifiedMs: median(passed.map((row) => row.elapsedMs)),
    medianFirstActionMs: median(rows.flatMap((row) => row.firstActionMs ?? [])),
    elapsedMs: rows.reduce((n, row) => n + row.elapsedMs, 0),
    calls: calls.length,
    missingUsage: calls.filter((call) => call.input == null || call.output == null).length,
    reportedUsd: Number(calls.reduce((n, call) => n + (call.usd ?? 0), 0).toFixed(8)),
    resultBytes: rows
      .flatMap((row) => row.actions)
      .reduce((n, action) => n + (action.resultBytes ?? 0), 0),
    tools: rows.reduce((n, row) => n + row.actions.length, 0),
    toolErrors: rows.reduce((n, row) => n + row.toolErrors, 0),
    ...totals(calls),
  };
}

/** Retain completed outcomes, including failures. Only retry an unfinished
 * task or a provider error. Retrying ordinary failures would bias the score. */
export function completedPrefix(report: Report, fingerprint: string, ids: string[]) {
  if (
    report.fingerprint !== fingerprint ||
    report.planned !== ids.length ||
    report.results.length > ids.length ||
    report.results.some((r, i) => r.task !== ids[i])
  ) {
    throw new Error("Task sequence or benchmark settings differ.");
  }
  const rows = [...report.results];
  if (rows.at(-1)?.status === "error") rows.pop();
  if (rows.some((r) => r.status === "error")) throw new Error("Invalid interrupted run.");
  return rows;
}

/** Compare the same tasks, including failures. Time deltas only use pairs
 * that both solved, so a fast failure can never masquerade as a speedup. */
export function compare(before: Report, after: Report) {
  if (
    before.fingerprint !== after.fingerprint ||
    [before, after].some(
      (run) => run.results.length !== run.planned || run.results.some((r) => r.status === "error"),
    )
  ) {
    throw new Error(
      "Comparison requires complete, error-free runs with matching tasks and settings.",
    );
  }
  const gains: string[] = [];
  const regressions: string[] = [];
  const timings: number[] = [];
  for (const [i, row] of after.results.entries()) {
    const old = before.results[i]!;
    if (old.task !== row.task) throw new Error("Task order changed.");
    if (old.status === "pass" && row.status === "pass") timings.push(row.elapsedMs - old.elapsedMs);
    else if (old.status === "pass") regressions.push(row.task);
    else if (row.status === "pass") gains.push(row.task);
  }
  return { gains, regressions, pairedPasses: timings.length, medianDeltaMs: median(timings) };
}
