import type { alongside } from "./alongside.js";
import type { Replay } from "./replay.js";

// Only export fixed identifiers, numeric observations and labels. In particular,
// never include the state, untrusted command output or generated code.
export function replayRows(data: Replay) {
  const trials = new Map(data.trials.map(trial => [trial.id, trial]));
  return data.rows.map(row => {
    const trial = trials.get(row.id);
    return {
      model: data.model, id: row.id, step: row.step, grade: trial?.grade, output: trial?.output,
      remaining: row.remaining, stalled: row.expected, score: row.score, reversed: row.reversed,
      input: row.tokens, ms: row.ms.toFixed(3),
    };
  });
}

export function throughputRows(data: Awaited<ReturnType<typeof alongside>>) {
  return data.rows.map(row => ({
    model: data.model, mode: row.mode, prompt: row.index, output: row.count, cached: row.cached,
    tokensPerSecond: row.rate.toFixed(4), firstMs: row.ttft.toFixed(3), wallMs: row.wall.toFixed(3),
    coResident: Boolean(data.together), cycleMs: (row.cycleMs ?? row.wall).toFixed(3),
    startedDuring: row.decisions.filter(d => d.startedDuring).length,
    finishedDuring: row.decisions.filter(d => d.finishedDuring).length,
    decision1Ms: row.decisions[0]?.ms.toFixed(3), decision2Ms: row.decisions[1]?.ms.toFixed(3),
    decision3Ms: row.decisions[2]?.ms.toFixed(3),
  }));
}

export function csv(rows: object[]) {
  if (!rows.length) throw new Error("No results");
  const header = Object.keys(rows[0]!).join(",");
  const lines = rows.map(row => Object.values(row).map(value => {
    const field = String(value ?? "");
    if (/[,\n\r"]/.test(field)) throw new Error("Unexpected field in benchmark export");
    return field;
  }).join(","));
  return [header, ...lines].join("\n");
}
